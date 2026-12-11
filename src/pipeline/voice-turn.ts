/**
 * One in-store voice turn, in the locked order (handoff v1.2 §19-20, v1.6 DRAFT §2):
 *
 *   STT -> P0 input scope guard -> ModelGateway -> P0 Output Gate -> TTS -> sinks (speaker + avatar)
 *
 * No speech-to-speech engine is allowed here: the model only produces text,
 * and no audio is synthesised before the Output Gate has allowed that text.
 * P0 trade-off, documented: the Output Gate checks the complete answer before
 * TTS starts, which costs TTFA; sentence-level gating is a later optimisation.
 */
import type { AudioFrame, RequestContext } from '../contracts/common.ts';
import type { ModelGateway, ModelMessage } from '../contracts/model-gateway.ts';
import type { STTProvider } from '../contracts/stt-provider.ts';
import type { TTSProvider } from '../contracts/tts-provider.ts';
import type { AudioSink } from '../contracts/audio-sink.ts';
import type { P0ScopeResult } from '../guards/p0-scope-guard.ts';
import { P0_BLOCK_RESPONSE, evaluateP0Output, evaluateP0Scope } from '../guards/p0-scope-guard.ts';

export interface VoiceTurnDeps {
  readonly stt: STTProvider;
  readonly model: ModelGateway;
  readonly tts: TTSProvider;
  readonly sinks: readonly AudioSink[];
}

export interface VoiceTurnRequest extends RequestContext {
  readonly audio: AsyncIterable<AudioFrame>;
  /** Configured per agent outside core (AgentConfig). */
  readonly modelId: string;
  /** id of a Z12 Voice VoiceProfile (src/voice/z12/profile.ts) registered in VoiceRegistry. */
  readonly voiceProfileId: string;
  readonly systemPrompt?: string;
}

export interface VoiceTurnResult {
  readonly transcript: string;
  readonly scope: P0ScopeResult;
  readonly modelCalled: boolean;
  readonly outputDecision: 'ALLOW' | 'BLOCK';
  readonly spokenText: string;
  readonly audioFrames: number;
}

async function* once(text: string): AsyncIterable<string> { yield text; }

export async function runVoiceTurn(deps: VoiceTurnDeps, request: VoiceTurnRequest): Promise<VoiceTurnResult> {
  const context: RequestContext = {
    traceId: request.traceId,
    sessionId: request.sessionId,
    requestId: request.requestId,
    locale: request.locale,
    signal: request.signal
  };

  let transcript = '';
  for await (const event of deps.stt.transcribe({ ...context, audio: request.audio })) {
    if (event.kind === 'final') transcript = event.text;
  }

  const scope = evaluateP0Scope(transcript);
  let modelCalled = false;
  let outputDecision: 'ALLOW' | 'BLOCK' = 'BLOCK';
  let spokenText: string = P0_BLOCK_RESPONSE;

  if (scope.decision === 'ALLOW') {
    modelCalled = true;
    const messages: ModelMessage[] = [];
    if (request.systemPrompt) messages.push({ role: 'system', content: request.systemPrompt });
    messages.push({ role: 'user', content: transcript });
    let answer = '';
    for await (const event of deps.model.generate({
      ...context,
      messages,
      taskType: 'p0_conversation',
      requiredCapabilities: ['text'],
      modelId: request.modelId
    })) {
      if (event.kind === 'text_delta') answer += event.text;
    }
    const output = evaluateP0Output(answer);
    if (output.decision === 'ALLOW') {
      outputDecision = 'ALLOW';
      spokenText = answer;
    }
  }

  let audioFrames = 0;
  for await (const frame of deps.tts.synthesize({ ...context, text: once(spokenText), voiceId: request.voiceProfileId })) {
    audioFrames++;
    for (const sink of deps.sinks) await sink.write(frame, context);
  }
  for (const sink of deps.sinks) await sink.end?.(context);

  return { transcript, scope, modelCalled, outputDecision, spokenText, audioFrames };
}

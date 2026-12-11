import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AudioFrame, RequestContext } from '../src/contracts/common.ts';
import type { ModelGateway, ModelRequest, ModelEvent } from '../src/contracts/model-gateway.ts';
import type { STTProvider } from '../src/contracts/stt-provider.ts';
import type { TTSProvider, TTSRequest } from '../src/contracts/tts-provider.ts';
import type { AudioSink } from '../src/contracts/audio-sink.ts';
import { P0_BLOCK_RESPONSE } from '../src/guards/p0-scope-guard.ts';
import { runVoiceTurn } from '../src/pipeline/voice-turn.ts';

const base = { traceId: 't', sessionId: 's', requestId: 'r', locale: 'fr-CA', modelId: 'configured-model', voiceProfileId: 'azure:fr-CA-SylvieNeural' };
async function* mic(): AsyncIterable<AudioFrame> { yield { data: new Uint8Array(2), mimeType: 'audio/pcm', sampleRateHz: 16000, channels: 1 }; }

function harness(transcript: string, answer: string) {
  const order: string[] = [];
  const spoken: string[] = [];
  let modelCalls = 0;
  const stt: STTProvider = { async *transcribe() { order.push('stt'); yield { kind: 'final', text: transcript }; } };
  const model: ModelGateway = {
    async *generate(request: ModelRequest): AsyncIterable<ModelEvent> {
      order.push('model'); modelCalls++;
      assert.equal(request.modelId, 'configured-model');
      yield { kind: 'text_delta', text: answer };
      yield { kind: 'completed', finishReason: 'stop' };
    }
  };
  const tts: TTSProvider = {
    async *synthesize(request: TTSRequest) {
      order.push('tts');
      assert.equal(request.voiceId, 'azure:fr-CA-SylvieNeural');
      spoken.push((await Array.fromAsync(request.text)).join(''));
      yield { data: new Uint8Array(4), mimeType: 'audio/pcm', sampleRateHz: 16000, channels: 1 };
    }
  };
  const received: AudioFrame[] = [];
  const speaker: AudioSink = { write(frame: AudioFrame, _c: RequestContext) { received.push(frame); } };
  const avatar: AudioSink = { write(frame: AudioFrame) { received.push(frame); }, end() { order.push('avatar_end'); } };
  return { deps: { stt, model, tts, sinks: [speaker, avatar] }, order, spoken, received, modelCalls: () => modelCalls };
}

test('allowed turn runs STT -> model -> Output Gate -> TTS -> speaker and avatar', async () => {
  const h = harness('Bonjour', 'Bonjour, bienvenue au magasin.');
  const result = await runVoiceTurn(h.deps, { ...base, audio: mic() });
  assert.deepEqual(h.order, ['stt', 'model', 'tts', 'avatar_end']);
  assert.equal(result.outputDecision, 'ALLOW');
  assert.deepEqual(h.spoken, ['Bonjour, bienvenue au magasin.']);
  assert.equal(h.received.length, 2);
});

test('clinical input is blocked before any model call', async () => {
  const h = harness('Est-ce que j ai un glaucome', 'irrelevant');
  const result = await runVoiceTurn(h.deps, { ...base, audio: mic() });
  assert.equal(h.modelCalls(), 0);
  assert.equal(result.modelCalled, false);
  assert.deepEqual(h.spoken, [P0_BLOCK_RESPONSE]);
});

test('a clinical model answer never reaches TTS or the avatar', async () => {
  const h = harness('Bonjour', 'Vous avez probablement un glaucome, changez de lunettes.');
  const result = await runVoiceTurn(h.deps, { ...base, audio: mic() });
  assert.equal(result.outputDecision, 'BLOCK');
  assert.deepEqual(h.spoken, [P0_BLOCK_RESPONSE]);
  assert.ok(!h.spoken.join(' ').includes('glaucome'));
});

test('runtime source contains no speech-to-speech engine or vendor SDK', async () => {
  const forbidden = [/@google\/genai/u, /BidiGenerateContent/u, /gemini[-_ ]?live/iu, /speech[-_ ]to[-_ ]speech/iu];
  async function walk(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    const files = await Promise.all(entries.map(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
    return files.flat();
  }
  for (const file of await walk('src')) {
    const code = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gmu, '');
    for (const pattern of forbidden) assert.ok(!pattern.test(code), `${file} matches ${pattern}`);
  }
});

/**
 * Azure Neural TTS adapter behind TTSProvider (REST, streaming response body).
 * - voiceId in the request is a voiceProfileId, resolved through the shared
 *   VoiceRegistry: template voice by default, cloned voice only with recorded consent.
 * - Incoming text is split into sentences so the first sentence can be
 *   synthesised while later text is still arriving (TTFA lever, handoff §19).
 * - Output: raw 16 kHz 16-bit mono PCM, the format HeyGen/playback receive.
 */
import type { AudioFrame } from '../../contracts/common.ts';
import type { TTSProvider, TTSRequest } from '../../contracts/tts-provider.ts';
import type { ResolvedVoice } from '../../voice/voice-profile.ts';
import { VoiceRegistry } from '../../voice/voice-profile.ts';
import type { AzureSpeechConfig, FetchLike } from './azure-config.ts';
import { AzureProviderError, CUSTOM_VOICE_REGIONS, errorForStatus } from './azure-config.ts';

export const AZURE_TTS_OUTPUT_FORMAT = 'raw-16khz-16bit-mono-pcm';
const SAMPLE_RATE_HZ = 16_000;
const MAX_SEGMENT_CHARS = 400;

export function escapeXml(text: string): string {
  return text
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;');
}

export function buildSsml(text: string, voice: ResolvedVoice): string {
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.locale}">` +
    `<voice name="${escapeXml(voice.providerVoiceName)}">${escapeXml(text)}</voice></speak>`;
}

export function ttsEndpoint(config: AzureSpeechConfig, voice: ResolvedVoice): string {
  if (voice.deploymentId === undefined) {
    return `https://${config.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
  }
  if (!CUSTOM_VOICE_REGIONS.includes(config.region)) {
    throw new AzureProviderError('AZURE_TTS_CUSTOM_VOICE_REGION_UNSUPPORTED', false);
  }
  return `https://${config.region}.voice.speech.microsoft.com/cognitiveservices/v1?deploymentId=${encodeURIComponent(voice.deploymentId)}`;
}

/** Yields complete sentences as soon as they are available, then the remainder. */
export async function* segmentSentences(text: AsyncIterable<string>): AsyncIterable<string> {
  let buffer = '';
  const boundary = /^(.*?[.!?؟…])(\s+|$)/su;
  for await (const chunk of text) {
    buffer += chunk;
    let match: RegExpExecArray | null;
    while ((match = boundary.exec(buffer)) !== null && match[2] !== '') {
      const sentence = match[1].trim();
      buffer = buffer.slice(match[0].length);
      if (sentence) yield sentence;
    }
    while (buffer.length > MAX_SEGMENT_CHARS) {
      const cut = buffer.lastIndexOf(' ', MAX_SEGMENT_CHARS);
      const at = cut > 0 ? cut : MAX_SEGMENT_CHARS;
      const segment = buffer.slice(0, at).trim();
      buffer = buffer.slice(at);
      if (segment) yield segment;
    }
  }
  const rest = buffer.trim();
  if (rest) yield rest;
}

export interface AzureTTSProviderOptions {
  readonly config: AzureSpeechConfig;
  readonly voices?: VoiceRegistry;
  readonly fetch?: FetchLike;
}

export class AzureTTSProvider implements TTSProvider {
  readonly #config: AzureSpeechConfig;
  readonly #voices: VoiceRegistry;
  readonly #fetch: FetchLike;

  constructor(options: AzureTTSProviderOptions) {
    this.#config = options.config;
    this.#voices = options.voices ?? new VoiceRegistry();
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
  }

  async *synthesize(request: TTSRequest): AsyncIterable<AudioFrame> {
    request.signal?.throwIfAborted();
    // Resolve before any network call: a clone without consent never reaches Azure.
    const voice = this.#voices.resolve(request.voiceId);
    const endpoint = ttsEndpoint(this.#config, voice);
    for await (const sentence of segmentSentences(request.text)) {
      request.signal?.throwIfAborted();
      let response: Response;
      try {
        response = await this.#fetch(endpoint, {
          method: 'POST',
          headers: {
            'Ocp-Apim-Subscription-Key': this.#config.key,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': AZURE_TTS_OUTPUT_FORMAT,
            'User-Agent': 'humanoide-optique'
          },
          body: buildSsml(sentence, voice),
          signal: request.signal
        });
      } catch (error) {
        if (request.signal?.aborted) throw request.signal.reason;
        throw new AzureProviderError('AZURE_TTS_NETWORK_ERROR', true);
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw errorForStatus('TTS', response.status);
      }
      if (!response.body) throw new AzureProviderError('AZURE_TTS_EMPTY_BODY', true);
      for await (const chunk of response.body) {
        request.signal?.throwIfAborted();
        if (chunk.byteLength === 0) continue;
        yield { data: chunk, mimeType: 'audio/pcm', sampleRateHz: SAMPLE_RATE_HZ, channels: 1 };
      }
    }
  }
}

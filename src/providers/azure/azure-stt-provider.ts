/**
 * Azure Speech-to-text adapter behind STTProvider (REST, short audio).
 * Limitation, documented: the REST short-audio API is not real-time streaming.
 * The adapter consumes the progressive frames, sends one utterance (max 60 s)
 * and yields a single final transcript (fr-CA, en-CA, en-US, ar-MA, ar-SA, ar-AE). True streaming (partials over
 * WebSocket) belongs to M5 and can replace this adapter without touching core.
 */
import type { AudioFrame } from '../../contracts/common.ts';
import type { STTProvider, STTRequest, TranscriptEvent } from '../../contracts/stt-provider.ts';
import type { AzureSpeechConfig, FetchLike } from './azure-config.ts';
import { AzureProviderError, errorForStatus } from './azure-config.ts';

/** Market locales plus every locale of the Z12 Voice template catalog. */
export const STT_LOCALES = ['fr-CA', 'en-CA', 'en-US', 'ar-MA', 'ar-SA', 'ar-AE'] as const;
const SAMPLE_RATE_HZ = 16_000;
const MAX_UTTERANCE_MS = 60_000;
const MAX_PCM_BYTES = (SAMPLE_RATE_HZ * 2 * MAX_UTTERANCE_MS) / 1000;
const MAX_RESPONSE_BYTES = 256 * 1024;

/** Wraps 16 kHz 16-bit mono PCM in a RIFF/WAV header. */
export function pcmToWav(pcm: Uint8Array, sampleRateHz = SAMPLE_RATE_HZ): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRateHz, true);
  view.setUint32(28, sampleRateHz * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  const wav = new Uint8Array(44 + pcm.byteLength);
  wav.set(new Uint8Array(header), 0);
  wav.set(pcm, 44);
  return wav;
}

function assertPcmFrame(frame: AudioFrame): void {
  if (frame.mimeType !== 'audio/pcm' || frame.sampleRateHz !== SAMPLE_RATE_HZ || frame.channels !== 1) {
    throw new AzureProviderError('AZURE_STT_AUDIO_FORMAT_UNSUPPORTED', false);
  }
}

export interface AzureSTTProviderOptions {
  readonly config: AzureSpeechConfig;
  readonly fetch?: FetchLike;
}

export class AzureSTTProvider implements STTProvider {
  readonly #config: AzureSpeechConfig;
  readonly #fetch: FetchLike;

  constructor(options: AzureSTTProviderOptions) {
    this.#config = options.config;
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
  }

  async *transcribe(request: STTRequest): AsyncIterable<TranscriptEvent> {
    request.signal?.throwIfAborted();
    if (!(STT_LOCALES as readonly string[]).includes(request.locale)) {
      throw new AzureProviderError('AZURE_STT_LOCALE_UNSUPPORTED', false);
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const frame of request.audio) {
      request.signal?.throwIfAborted();
      assertPcmFrame(frame);
      total += frame.data.byteLength;
      if (total > MAX_PCM_BYTES) throw new AzureProviderError('AZURE_STT_UTTERANCE_TOO_LONG', false);
      chunks.push(frame.data);
    }
    if (total === 0) {
      yield { kind: 'final', text: '' };
      return;
    }
    const pcm = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.byteLength; }

    const url = `https://${this.#config.region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1` +
      `?language=${encodeURIComponent(request.locale)}&format=simple`;
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': this.#config.key,
          'Content-Type': `audio/wav; codecs=audio/pcm; samplerate=${SAMPLE_RATE_HZ}`,
          Accept: 'application/json'
        },
        body: pcmToWav(pcm),
        signal: request.signal
      });
    } catch {
      if (request.signal?.aborted) throw request.signal.reason;
      throw new AzureProviderError('AZURE_STT_NETWORK_ERROR', true);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw errorForStatus('STT', response.status);
    }
    const raw = await response.arrayBuffer();
    if (raw.byteLength > MAX_RESPONSE_BYTES) throw new AzureProviderError('AZURE_STT_RESPONSE_TOO_LARGE', false);
    let body: { RecognitionStatus?: unknown; DisplayText?: unknown };
    try { body = JSON.parse(new TextDecoder().decode(raw)); }
    catch { throw new AzureProviderError('AZURE_STT_RESPONSE_INVALID', false); }
    if (body.RecognitionStatus === 'Success' && typeof body.DisplayText === 'string') {
      yield { kind: 'final', text: body.DisplayText };
      return;
    }
    if (body.RecognitionStatus === 'NoMatch' || body.RecognitionStatus === 'InitialSilenceTimeout') {
      yield { kind: 'final', text: '' };
      return;
    }
    throw new AzureProviderError('AZURE_STT_RECOGNITION_FAILED', false);
  }
}

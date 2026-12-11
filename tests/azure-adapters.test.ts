import test from 'node:test';
import assert from 'node:assert/strict';
import type { AudioFrame, RequestContext } from '../src/contracts/common.ts';
import type { FetchLike } from '../src/providers/azure/azure-config.ts';
import { loadAzureSpeechConfig } from '../src/providers/azure/azure-config.ts';
import { AzureTTSProvider, buildSsml, segmentSentences } from '../src/providers/azure/azure-tts-provider.ts';
import { AzureSTTProvider, pcmToWav } from '../src/providers/azure/azure-stt-provider.ts';
import type { ClonedVoiceProfile } from '../src/voice/voice-profile.ts';
import { VoiceRegistry } from '../src/voice/voice-profile.ts';

const voices = () => new VoiceRegistry({ assistantName: 'Léa' });
const clone: ClonedVoiceProfile = {
  id: 'clone-1', assistantName: 'Léa', locale: 'fr-CA', kind: 'cloned', provider: 'azure', providerVoiceId: 'StoreVoiceNeural',
  deploymentId: 'dep-1',
  consent: { subjectName: 'Employée A', recordedAt: '2026-12-10T00:00:00Z', evidenceRef: 'consents/a.json', collectedBy: 'Zaki', scope: 'voice-clone' }
};

const KEY = 'test-key-never-printed';
const env = { AZURE_SPEECH_KEY: KEY, AZURE_SPEECH_REGION: 'canadacentral' };
const context: RequestContext = { traceId: 't', sessionId: 's', requestId: 'r', locale: 'fr-CA' };

type Call = { url: string; headers: Record<string, string>; body: string | Uint8Array };
function fakeFetch(respond: (call: Call) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      const call = { url, headers: init.headers, body: init.body };
      calls.push(call);
      return respond(call);
    }
  };
}
async function* textChunks(...chunks: string[]): AsyncIterable<string> { for (const c of chunks) yield c; }
async function* pcmFrames(...sizes: number[]): AsyncIterable<AudioFrame> {
  for (const size of sizes) yield { data: new Uint8Array(size), mimeType: 'audio/pcm', sampleRateHz: 16000, channels: 1 };
}

test('config comes from env only, requires a Canadian region and never serialises the key', () => {
  const config = loadAzureSpeechConfig(env);
  assert.equal(config.region, 'canadacentral');
  assert.equal(config.key, KEY);
  assert.ok(!JSON.stringify(config).includes(KEY));
  assert.throws(() => loadAzureSpeechConfig({ AZURE_SPEECH_REGION: 'canadacentral' }), /AZURE_SPEECH_KEY_MISSING/);
  assert.throws(() => loadAzureSpeechConfig({ ...env, AZURE_SPEECH_REGION: 'eastus' }), /AZURE_SPEECH_REGION_NOT_CANADIAN/);
});

test('sentences are released as soon as they are complete', async () => {
  const out = await Array.fromAsync(segmentSentences(textChunks('Bonjour. Je suis', ' Léa! Prix: 3.5 $', ' environ')));
  assert.deepEqual(out, ['Bonjour.', 'Je suis Léa!', 'Prix: 3.5 $ environ']);
});

test('SSML escapes text so it cannot inject markup', () => {
  const ssml = buildSsml('<break/> & "x"', 'fr-CA', 'fr-CA-SylvieNeural');
  assert.ok(ssml.includes('&lt;break/&gt; &amp; &quot;x&quot;'));
  assert.ok(ssml.includes('xml:lang="fr-CA"'));
  assert.ok(buildSsml('a', 'fr-CA', 'fr-CA-SylvieNeural', { rate: 0.94, pitch: 0.96 }).includes('<prosody rate="-6%" pitch="-4%">a</prosody>'));
});

test('TTS uses the template voice endpoint and streams PCM frames per sentence', async () => {
  const { fetch, calls } = fakeFetch(() => new Response(new Uint8Array([1, 2, 3, 4])));
  const tts = new AzureTTSProvider({ config: loadAzureSpeechConfig(env), fetch, voices: voices() });
  const frames = await Array.fromAsync(tts.synthesize({ ...context, text: textChunks('Bonjour. ', 'Bienvenue.'), voiceId: 'azure:fr-CA-SylvieNeural' }));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://canadacentral.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(calls[0].headers['X-Microsoft-OutputFormat'], 'raw-16khz-16bit-mono-pcm');
  assert.equal(calls[0].headers['Ocp-Apim-Subscription-Key'], KEY);
  assert.ok(String(calls[0].body).includes('fr-CA-SylvieNeural'));
  assert.ok(frames.length >= 2);
  assert.ok(frames.every(f => f.mimeType === 'audio/pcm' && f.sampleRateHz === 16000 && f.channels === 1));
});

test('TTS refuses a clone without consent, or with cloning off, before any network call', async () => {
  const { fetch, calls } = fakeFetch(() => new Response(new Uint8Array([1])));
  const noConsent = { ...clone, consent: { ...clone.consent, evidenceRef: '' } };
  const on = new AzureTTSProvider({ config: loadAzureSpeechConfig(env), fetch, voices: new VoiceRegistry({ assistantName: 'Léa', profiles: [noConsent], cloningEnabled: true }) });
  await assert.rejects(Array.fromAsync(on.synthesize({ ...context, text: textChunks('Bonjour.'), voiceId: 'clone-1' })), /VOICE_CLONE_REFUSED/);
  const off = new AzureTTSProvider({ config: loadAzureSpeechConfig(env), fetch, voices: new VoiceRegistry({ assistantName: 'Léa', profiles: [clone] }) });
  await assert.rejects(Array.fromAsync(off.synthesize({ ...context, text: textChunks('Bonjour.'), voiceId: 'clone-1' })), /VOICE_CLONE_REFUSED/);
  assert.equal(calls.length, 0);
});

test('TTS sends a consented clone to the custom voice endpoint, Canada Central only', async () => {
  const registry = () => new VoiceRegistry({ assistantName: 'Léa', profiles: [clone], cloningEnabled: true });
  const { fetch, calls } = fakeFetch(() => new Response(new Uint8Array([9])));
  const tts = new AzureTTSProvider({ config: loadAzureSpeechConfig(env), fetch, voices: registry() });
  await Array.fromAsync(tts.synthesize({ ...context, text: textChunks('Bonjour.'), voiceId: 'clone-1' }));
  assert.equal(calls[0].url, 'https://canadacentral.voice.speech.microsoft.com/cognitiveservices/v1?deploymentId=dep-1');
  const east = new AzureTTSProvider({ config: loadAzureSpeechConfig({ ...env, AZURE_SPEECH_REGION: 'canadaeast' }), fetch, voices: registry() });
  await assert.rejects(Array.fromAsync(east.synthesize({ ...context, text: textChunks('Bonjour.'), voiceId: 'clone-1' })), /CUSTOM_VOICE_REGION_UNSUPPORTED/);
});

test('TTS errors carry a code and never the key or the response body', async () => {
  const { fetch } = fakeFetch(() => new Response(`secret-body ${KEY}`, { status: 401 }));
  const tts = new AzureTTSProvider({ config: loadAzureSpeechConfig(env), fetch, voices: voices() });
  await assert.rejects(Array.fromAsync(tts.synthesize({ ...context, text: textChunks('Bonjour.'), voiceId: 'azure:fr-CA-SylvieNeural' })), (error: Error) => {
    assert.match(error.message, /AZURE_TTS_UNAUTHORIZED/);
    assert.ok(!error.message.includes(KEY) && !error.message.includes('secret-body'));
    return true;
  });
});

test('STT wraps PCM in WAV, calls the Canadian endpoint for the locale and yields a final', async () => {
  const { fetch, calls } = fakeFetch(() => Response.json({ RecognitionStatus: 'Success', DisplayText: 'Bonjour.' }));
  const stt = new AzureSTTProvider({ config: loadAzureSpeechConfig(env), fetch });
  const events = await Array.fromAsync(stt.transcribe({ ...context, locale: 'ar-MA', audio: pcmFrames(320, 320) }));
  assert.deepEqual(events, [{ kind: 'final', text: 'Bonjour.' }]);
  assert.equal(calls[0].url, 'https://canadacentral.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=ar-MA&format=simple');
  const body = calls[0].body as Uint8Array;
  assert.equal(new TextDecoder().decode(body.slice(0, 4)), 'RIFF');
  assert.equal(body.byteLength, 44 + 640);
});

test('STT rejects unsupported audio and locales, and maps no-match to an empty final', async () => {
  const { fetch } = fakeFetch(() => Response.json({ RecognitionStatus: 'NoMatch' }));
  const stt = new AzureSTTProvider({ config: loadAzureSpeechConfig(env), fetch });
  assert.deepEqual(await Array.fromAsync(stt.transcribe({ ...context, audio: pcmFrames(320) })), [{ kind: 'final', text: '' }]);
  await assert.rejects(Array.fromAsync(stt.transcribe({ ...context, locale: 'de-DE', audio: pcmFrames(320) })), /LOCALE_UNSUPPORTED/);
  async function* mp3(): AsyncIterable<AudioFrame> { yield { data: new Uint8Array(4), mimeType: 'audio/mpeg', sampleRateHz: 44100, channels: 2 }; }
  await assert.rejects(Array.fromAsync(stt.transcribe({ ...context, audio: mp3() })), /AUDIO_FORMAT_UNSUPPORTED/);
});

test('WAV header describes 16 kHz mono 16-bit PCM', () => {
  const wav = pcmToWav(new Uint8Array(4));
  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
});

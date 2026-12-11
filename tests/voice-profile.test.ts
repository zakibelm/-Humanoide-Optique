import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ClonedVoiceProfile, VoiceProfile } from '../src/voice/voice-profile.ts';
import {
  AZURE_TEMPLATE_VOICES, VoiceRegistry, catalogTemplateProfiles, cloningEnabledFromEnv, resolveVoiceProfile
} from '../src/voice/voice-profile.ts';

const NOW = new Date('2026-12-11T12:00:00Z');
const clone: ClonedVoiceProfile = {
  id: 'store-1-clone', assistantName: 'Léa', locale: 'fr-CA', kind: 'cloned', provider: 'azure',
  providerVoiceId: 'StoreOneVoiceNeural', deploymentId: 'dep-123',
  consent: { subjectName: 'Employée A', recordedAt: '2026-12-10T10:00:00Z', evidenceRef: 'consents/store-1/a.json', collectedBy: 'Zaki', scope: 'voice-clone' }
};

// Hashes of zakibelm/Z12-Voice-v1 src/voice/{profile,catalog}.ts at bed1087 (source of truth).
const UPSTREAM = {
  'src/voice/z12/profile.ts': 'a0b565fa18b34ef61fa769d5a13a7f9a96293f69174897140d8dc4d57575c536',
  'src/voice/z12/catalog.ts': '0d8ef1b44beb2dbea2297c1552ded26512ee0ad1c6637bceb1ff9713e4b71539'
};

test('the voice schema and catalog are unmodified copies of Z12 Voice', async () => {
  for (const [file, hash] of Object.entries(UPSTREAM)) {
    const actual = createHash('sha256').update(await readFile(file)).digest('hex');
    assert.equal(actual, hash, `${file} differs from Z12 Voice bed1087: change Z12 Voice first, then re-sync`);
  }
});

test('catalog has a female and a male Azure template for each Z12 locale', () => {
  for (const locale of ['ar-MA', 'ar-SA', 'ar-AE', 'fr-CA', 'en-US']) {
    const voices = AZURE_TEMPLATE_VOICES.filter(v => v.locale === locale);
    assert.deepEqual(voices.map(v => v.gender).sort(), ['female', 'male']);
  }
});

test('every locale defaults to a template profile that keeps the assistant name', () => {
  const registry = new VoiceRegistry({ assistantName: 'Léa', profiles: [clone, ...catalogTemplateProfiles('Léa')], cloningEnabled: true });
  for (const locale of ['ar-MA', 'ar-SA', 'ar-AE', 'fr-CA', 'en-US']) {
    const profile = registry.resolve(registry.defaultFor(locale), NOW);
    assert.equal(profile.kind, 'template');
    assert.equal(profile.locale, locale);
    assert.equal(profile.assistantName, 'Léa');
  }
});

test('cloning is off by default and needs ENABLE_VOICE_CLONING=true', () => {
  assert.equal(cloningEnabledFromEnv({}), false);
  assert.equal(cloningEnabledFromEnv({ ENABLE_VOICE_CLONING: 'true' }), true);
  assert.throws(() => resolveVoiceProfile(clone, { now: NOW }), /VOICE_CLONE_REFUSED/);
  assert.equal(resolveVoiceProfile(clone, { cloningEnabled: true, now: NOW }).kind, 'cloned');
});

test('a clone is refused without a complete, unrevoked consent or under the cloned person name', () => {
  const opts = { cloningEnabled: true, now: NOW };
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: { ...clone.consent, evidenceRef: '' } }, opts), /VOICE_CLONE_REFUSED/);
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: { ...clone.consent, revokedAt: '2026-12-11T00:00:00Z' } }, opts), /VOICE_CLONE_REFUSED/);
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: undefined as never }, opts), /VOICE_CLONE_REFUSED/);
  assert.throws(() => resolveVoiceProfile({ ...clone, assistantName: 'Employée A' }, opts), /VOICE_PROFILE_INVALID/);
});

test('the in-store runtime refuses Gemini voices; simulated Azure profiles are allowed', () => {
  const gemini: VoiceProfile = { id: 'g', assistantName: 'Léa', locale: 'fr-CA', kind: 'simulated', provider: 'gemini', providerVoiceId: 'Kore' };
  assert.throws(() => resolveVoiceProfile(gemini), /VOICE_PROVIDER_NOT_ALLOWED/);
  const simulated: VoiceProfile = { ...gemini, provider: 'azure', providerVoiceId: 'fr-CA-SylvieNeural', prosody: { pitch: 0.96, rate: 0.94 } };
  assert.equal(resolveVoiceProfile(simulated).kind, 'simulated');
});

test('unknown, duplicate or malformed profiles are rejected', () => {
  const registry = new VoiceRegistry({ assistantName: 'Léa' });
  assert.throws(() => registry.resolve('missing'), /VOICE_PROFILE_UNKNOWN/);
  assert.throws(() => registry.register(catalogTemplateProfiles('Léa')[0]), /VOICE_PROFILE_DUPLICATE/);
  assert.throws(() => resolveVoiceProfile({ ...catalogTemplateProfiles('Léa')[0], locale: 'fr_ca' }), /VOICE_PROFILE_INVALID/);
});

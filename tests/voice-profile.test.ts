import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClonedVoiceProfile } from '../src/voice/voice-profile.ts';
import { DEFAULT_TEMPLATE_VOICES, VoiceRegistry, resolveVoiceProfile } from '../src/voice/voice-profile.ts';

const consent = { recorded: true, consentRecordId: 'consent-001', recordedAt: '2026-12-11T10:00:00Z' };
const clone: ClonedVoiceProfile = {
  kind: 'cloned', voiceProfileId: 'store-1-employee-clone', locale: 'fr-CA',
  providerVoiceName: 'StoreOneVoiceNeural', deploymentId: 'dep-123', consent
};

test('every market locale has a template voice by default', () => {
  const registry = new VoiceRegistry();
  for (const locale of ['fr-CA', 'en-CA', 'ar-MA'] as const) {
    const id = registry.defaultFor(locale);
    const voice = registry.resolve(id);
    assert.equal(voice.locale, locale);
    assert.equal(voice.deploymentId, undefined);
  }
  assert.ok(DEFAULT_TEMPLATE_VOICES.every(v => v.kind === 'template'));
});

test('a cloned voice resolves only with a recorded, unrevoked consent', () => {
  assert.equal(resolveVoiceProfile(clone).deploymentId, 'dep-123');
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: { ...consent, recorded: false } }), /VOICE_CLONE_CONSENT_MISSING/);
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: { ...consent, consentRecordId: '' } }), /VOICE_CLONE_CONSENT_MISSING/);
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: { ...consent, revokedAt: '2026-12-12T00:00:00Z' } }), /VOICE_CLONE_CONSENT_REVOKED/);
  assert.throws(() => resolveVoiceProfile({ ...clone, consent: undefined as never }), /VOICE_CLONE_CONSENT_MISSING/);
});

test('the default voice for a locale is never a clone, even when a clone is registered first', () => {
  const registry = new VoiceRegistry([clone, ...DEFAULT_TEMPLATE_VOICES]);
  assert.equal(registry.resolve(registry.defaultFor('fr-CA')).deploymentId, undefined);
});

test('unknown, duplicate or malformed profiles are rejected', () => {
  const registry = new VoiceRegistry();
  assert.throws(() => registry.resolve('missing'), /VOICE_PROFILE_UNKNOWN/);
  assert.throws(() => registry.register(DEFAULT_TEMPLATE_VOICES[0]), /VOICE_PROFILE_DUPLICATE/);
  assert.throws(() => resolveVoiceProfile({ ...DEFAULT_TEMPLATE_VOICES[0], providerVoiceName: '"><x' }), /VOICE_NAME_INVALID/);
});

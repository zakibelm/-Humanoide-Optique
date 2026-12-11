/**
 * Shared persona / locale / voice configuration, aligned with the Z12 Voice
 * v1.4 direction (handoff v1.6 DRAFT, section 3):
 *   - template neural voices by default;
 *   - a cloned voice is an optional premium profile, usable only with a
 *     recorded consent of the cloned person;
 *   - the assistant keeps its own name and never presents itself as the person.
 *
 * Provider-neutral: profiles name a provider voice, they never call a provider.
 */

export type SupportedLocale = 'fr-CA' | 'en-CA' | 'ar-MA';

export interface TemplateVoiceProfile {
  readonly kind: 'template';
  readonly voiceProfileId: string;
  readonly locale: SupportedLocale;
  /** Provider voice name, e.g. an Azure neural voice. Configuration data, not core logic. */
  readonly providerVoiceName: string;
}

export interface VoiceCloneConsent {
  /** True only when the consent was actually recorded and archived. */
  readonly recorded: boolean;
  /** Reference to the archived consent record (no biometric data here). */
  readonly consentRecordId: string;
  readonly recordedAt: string;
  readonly revokedAt?: string;
}

export interface ClonedVoiceProfile {
  readonly kind: 'cloned';
  readonly voiceProfileId: string;
  readonly locale: SupportedLocale;
  /** Custom voice model name, as deployed on the provider. */
  readonly providerVoiceName: string;
  /** Custom voice deployment identifier on the provider. */
  readonly deploymentId: string;
  readonly consent: VoiceCloneConsent;
}

export type VoiceProfile = TemplateVoiceProfile | ClonedVoiceProfile;

export interface PersonaConfig {
  readonly personaId: string;
  /** The assistant's own name; a cloned voice never replaces it. */
  readonly assistantName: string;
  readonly locale: SupportedLocale;
  readonly voiceProfileId: string;
}

/** What a TTS adapter needs to synthesize with a profile. */
export interface ResolvedVoice {
  readonly voiceProfileId: string;
  readonly locale: SupportedLocale;
  readonly providerVoiceName: string;
  readonly deploymentId?: string;
}

export class VoiceProfileError extends Error {
  readonly code: string;
  readonly retryable = false;
  constructor(code: string) {
    super(code);
    this.name = 'VoiceProfileError';
    this.code = code;
  }
}

/**
 * Default template voices. Names come from the Azure neural voice catalogue
 * (fr-CA Sylvie/Antoine, en-CA Clara/Liam, ar-MA Mouna/Jamal). Darija quality
 * of the ar-MA voices is NOT VERIFIED and must be judged by native speakers.
 */
export const DEFAULT_TEMPLATE_VOICES: readonly TemplateVoiceProfile[] = [
  { kind: 'template', voiceProfileId: 'fr-ca-female-1', locale: 'fr-CA', providerVoiceName: 'fr-CA-SylvieNeural' },
  { kind: 'template', voiceProfileId: 'fr-ca-male-1', locale: 'fr-CA', providerVoiceName: 'fr-CA-AntoineNeural' },
  { kind: 'template', voiceProfileId: 'en-ca-female-1', locale: 'en-CA', providerVoiceName: 'en-CA-ClaraNeural' },
  { kind: 'template', voiceProfileId: 'en-ca-male-1', locale: 'en-CA', providerVoiceName: 'en-CA-LiamNeural' },
  { kind: 'template', voiceProfileId: 'ar-ma-female-1', locale: 'ar-MA', providerVoiceName: 'ar-MA-MounaNeural' },
  { kind: 'template', voiceProfileId: 'ar-ma-male-1', locale: 'ar-MA', providerVoiceName: 'ar-MA-JamalNeural' }
];

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;

/** Throws unless the profile is usable now. A cloned voice needs a recorded, unrevoked consent. */
export function resolveVoiceProfile(profile: VoiceProfile): ResolvedVoice {
  if (!SAFE_ID.test(profile.voiceProfileId)) throw new VoiceProfileError('VOICE_PROFILE_ID_INVALID');
  if (!SAFE_ID.test(profile.providerVoiceName)) throw new VoiceProfileError('VOICE_NAME_INVALID');
  if (profile.kind === 'template') {
    return { voiceProfileId: profile.voiceProfileId, locale: profile.locale, providerVoiceName: profile.providerVoiceName };
  }
  const { consent } = profile;
  if (consent?.recorded !== true || !consent.consentRecordId || !consent.recordedAt) {
    throw new VoiceProfileError('VOICE_CLONE_CONSENT_MISSING');
  }
  if (consent.revokedAt) throw new VoiceProfileError('VOICE_CLONE_CONSENT_REVOKED');
  if (!SAFE_ID.test(profile.deploymentId)) throw new VoiceProfileError('VOICE_DEPLOYMENT_ID_INVALID');
  return {
    voiceProfileId: profile.voiceProfileId,
    locale: profile.locale,
    providerVoiceName: profile.providerVoiceName,
    deploymentId: profile.deploymentId
  };
}

/** In-memory registry keyed by voiceProfileId; the TTS request's voiceId is a profile id. */
export class VoiceRegistry {
  readonly #profiles = new Map<string, VoiceProfile>();

  constructor(profiles: readonly VoiceProfile[] = DEFAULT_TEMPLATE_VOICES) {
    for (const profile of profiles) this.register(profile);
  }

  register(profile: VoiceProfile): void {
    if (this.#profiles.has(profile.voiceProfileId)) throw new VoiceProfileError('VOICE_PROFILE_DUPLICATE');
    this.#profiles.set(profile.voiceProfileId, profile);
  }

  /** Switching voice is a configuration change: replace the persona's voiceProfileId. */
  resolve(voiceProfileId: string): ResolvedVoice {
    const profile = this.#profiles.get(voiceProfileId);
    if (!profile) throw new VoiceProfileError('VOICE_PROFILE_UNKNOWN');
    return resolveVoiceProfile(profile);
  }

  /** Default voice for a locale: always a template, never a clone. */
  defaultFor(locale: SupportedLocale): string {
    const profile = [...this.#profiles.values()].find(p => p.kind === 'template' && p.locale === locale);
    if (!profile) throw new VoiceProfileError('VOICE_DEFAULT_MISSING');
    return profile.voiceProfileId;
  }
}

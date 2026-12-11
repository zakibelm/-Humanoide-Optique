/**
 * Humanoid side of the shared voice schema.
 *
 * Source of truth: zakibelm/Z12-Voice-v1 (src/voice/profile.ts and
 * src/voice/catalog.ts), copied byte for byte into ./z12/ and pinned by hash
 * (see docs/p3/voice-schema-sync.md). Never edit the copies here: change
 * Z12 Voice first, then re-sync.
 *
 * This file only adds the humanoid runtime rules on top of that schema:
 *   - the in-store TTS runs on Azure only (provider "gemini" is refused);
 *   - a "cloned" profile needs ENABLE_VOICE_CLONING and a valid recorded consent
 *     (checked by Z12's validateVoiceProfile);
 *   - the default voice of a locale is always a "template" profile.
 */
import type { VoiceProfile, TemplateVoiceProfile, ClonedVoiceProfile } from './z12/profile.ts';
import { validateVoiceProfile } from './z12/profile.ts';
import { AZURE_TEMPLATE_VOICES, defaultTemplateProfile } from './z12/catalog.ts';

export type {
  VoiceProfile,
  VoiceProfileKind,
  VoiceProviderId,
  VoiceConsentRecord,
  TemplateVoiceProfile,
  SimulatedVoiceProfile,
  ClonedVoiceProfile,
  Prosody
} from './z12/profile.ts';
export type { CatalogVoice } from './z12/catalog.ts';
export { validateVoiceProfile } from './z12/profile.ts';
export { AZURE_TEMPLATE_VOICES, defaultTemplateProfile, findCatalogVoice } from './z12/catalog.ts';

export class VoiceProfileError extends Error {
  readonly code: string;
  readonly retryable = false;
  readonly details: readonly string[];
  constructor(code: string, details: readonly string[] = []) {
    super(code);
    this.name = 'VoiceProfileError';
    this.code = code;
    this.details = details;
  }
}

/** Same switch name as Z12 Voice. Off unless explicitly "true". */
export function cloningEnabledFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.ENABLE_VOICE_CLONING?.trim().toLowerCase() === 'true';
}

export interface ResolveOptions {
  readonly cloningEnabled?: boolean;
  readonly now?: Date;
}

/** Throws unless the profile is valid in Z12 terms and usable by the humanoid runtime. */
export function resolveVoiceProfile(profile: VoiceProfile, options: ResolveOptions = {}): VoiceProfile {
  const result = validateVoiceProfile(profile, { cloningEnabled: options.cloningEnabled ?? false, now: options.now });
  if (!result.ok) {
    const cloneRefusal = profile?.kind === 'cloned' && result.errors.some(e => /consent|cloning is disabled/u.test(e));
    throw new VoiceProfileError(cloneRefusal ? 'VOICE_CLONE_REFUSED' : 'VOICE_PROFILE_INVALID', result.errors);
  }
  if (profile.provider !== 'azure') throw new VoiceProfileError('VOICE_PROVIDER_NOT_ALLOWED');
  return profile;
}

/** Template profiles built from the Z12 catalog; profile id = catalog voice id. */
export function catalogTemplateProfiles(assistantName: string): TemplateVoiceProfile[] {
  return AZURE_TEMPLATE_VOICES.map(voice => ({
    id: voice.id,
    assistantName,
    locale: voice.locale,
    kind: 'template',
    provider: voice.provider,
    providerVoiceId: voice.providerVoiceId
  }));
}

export interface VoiceRegistryOptions {
  readonly assistantName: string;
  readonly profiles?: readonly VoiceProfile[];
  readonly cloningEnabled?: boolean;
}

/** Profiles keyed by id; a TTS request's voiceId is a profile id. Changing voice = changing the persona's profile id. */
export class VoiceRegistry {
  readonly #profiles = new Map<string, VoiceProfile>();
  readonly #assistantName: string;
  readonly #cloningEnabled: boolean;

  constructor(options: VoiceRegistryOptions) {
    this.#assistantName = options.assistantName;
    this.#cloningEnabled = options.cloningEnabled ?? false;
    for (const profile of options.profiles ?? catalogTemplateProfiles(options.assistantName)) this.register(profile);
  }

  register(profile: VoiceProfile): void {
    if (this.#profiles.has(profile.id)) throw new VoiceProfileError('VOICE_PROFILE_DUPLICATE');
    this.#profiles.set(profile.id, profile);
  }

  resolve(id: string, now?: Date): VoiceProfile {
    const profile = this.#profiles.get(id);
    if (!profile) throw new VoiceProfileError('VOICE_PROFILE_UNKNOWN');
    return resolveVoiceProfile(profile, { cloningEnabled: this.#cloningEnabled, now });
  }

  /** Default voice for a locale: always a template from the Z12 catalog, never a clone. */
  defaultFor(locale: string): string {
    const template = defaultTemplateProfile('default', this.#assistantName, locale);
    if (!template) throw new VoiceProfileError('VOICE_DEFAULT_MISSING');
    const registered = [...this.#profiles.values()].find(
      p => p.kind === 'template' && p.provider === template.provider && p.providerVoiceId === template.providerVoiceId
    );
    if (!registered) throw new VoiceProfileError('VOICE_DEFAULT_MISSING');
    return registered.id;
  }
}

export function isCloned(profile: VoiceProfile): profile is ClonedVoiceProfile {
  return profile.kind === 'cloned';
}

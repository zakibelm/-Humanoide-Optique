/**
 * Azure Speech configuration for the STT/TTS adapters.
 * The key is read from the environment only. It is never hardcoded, logged,
 * returned in an error message or exposed outside the adapters.
 * Locked data policy (provider-reference-decision.md): processing in Canada.
 */

export const CANADIAN_REGIONS = ['canadacentral', 'canadaeast'] as const;
export type CanadianRegion = (typeof CANADIAN_REGIONS)[number];

/** Custom (cloned) voice deployment is documented for Canada Central only. */
export const CUSTOM_VOICE_REGIONS: readonly CanadianRegion[] = ['canadacentral'];

export interface AzureSpeechConfig {
  readonly region: CanadianRegion;
  /** Kept non-enumerable so that serialising the config never leaks it. */
  readonly key: string;
}

export class AzureConfigError extends Error {
  readonly code: string;
  readonly retryable = false;
  constructor(code: string) {
    super(code);
    this.name = 'AzureConfigError';
    this.code = code;
  }
}

export function loadAzureSpeechConfig(
  env: Readonly<Record<string, string | undefined>> = process.env
): AzureSpeechConfig {
  const key = env.AZURE_SPEECH_KEY?.trim();
  const region = env.AZURE_SPEECH_REGION?.trim().toLowerCase();
  if (!key) throw new AzureConfigError('AZURE_SPEECH_KEY_MISSING');
  if (!region) throw new AzureConfigError('AZURE_SPEECH_REGION_MISSING');
  if (!(CANADIAN_REGIONS as readonly string[]).includes(region)) {
    throw new AzureConfigError('AZURE_SPEECH_REGION_NOT_CANADIAN');
  }
  const config = { region: region as CanadianRegion } as AzureSpeechConfig;
  Object.defineProperty(config, 'key', { value: key, enumerable: false, writable: false });
  return Object.freeze(config);
}

export class AzureProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly status?: number;
  constructor(code: string, retryable: boolean, status?: number) {
    super(code);
    this.name = 'AzureProviderError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

/** Maps an HTTP status to a provider error without ever echoing the response body. */
export function errorForStatus(service: 'TTS' | 'STT', status: number): AzureProviderError {
  const retryable = status === 429 || status >= 500;
  if (status === 401 || status === 403) return new AzureProviderError(`AZURE_${service}_UNAUTHORIZED`, false, status);
  if (status === 429) return new AzureProviderError(`AZURE_${service}_THROTTLED`, true, status);
  return new AzureProviderError(`AZURE_${service}_HTTP_${status}`, retryable, status);
}

export type FetchLike = (input: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string | Uint8Array;
  signal?: AbortSignal;
}) => Promise<Response>;

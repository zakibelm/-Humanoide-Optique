import type { AudioFrame, RequestContext } from './common.ts';

/**
 * Destination of approved audio: the store speaker and the avatar renderer
 * (HeyGen LiveAvatar, lip-sync only) both implement this contract.
 * A sink receives audio only after the Output Gate allowed the text.
 * The HeyGen adapter itself belongs to P5; this contract keeps it swappable.
 */
export interface AudioSink {
  write(frame: AudioFrame, context: RequestContext): void | Promise<void>;
  end?(context: RequestContext): void | Promise<void>;
}

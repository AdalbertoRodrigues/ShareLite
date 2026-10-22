import {
  Track,
  type LocalAudioTrack,
  type LocalParticipant,
  type LocalTrackPublication,
  type LocalVideoTrack,
  type TrackPublishOptions,
} from 'livekit-client';

/**
 * The ONLY sources ShareLite may publish. Everything that publishes goes
 * through publishGuarded(); the server token enforces the same list.
 */
export const ALLOWED_SOURCES: ReadonlySet<Track.Source> = new Set([
  Track.Source.ScreenShare,
  Track.Source.ScreenShareAudio,
]);

export class ForbiddenSourceError extends Error {}

/** Minimal surface used here, so tests can pass a fake participant. */
export type Publisher = Pick<LocalParticipant, 'publishTrack'>;

export async function publishGuarded(
  participant: Publisher,
  track: LocalVideoTrack | LocalAudioTrack,
  options: TrackPublishOptions & { source: Track.Source },
): Promise<LocalTrackPublication> {
  if (!ALLOWED_SOURCES.has(options.source)) {
    throw new ForbiddenSourceError(`refusing to publish source "${options.source}"`);
  }
  const mediaTrack = track.mediaStreamTrack;
  if (options.source === Track.Source.ScreenShare && mediaTrack.kind !== 'video') {
    throw new ForbiddenSourceError('screen share must be a video track');
  }
  if (options.source === Track.Source.ScreenShareAudio && mediaTrack.kind !== 'audio') {
    throw new ForbiddenSourceError('screen share audio must be an audio track');
  }
  return participant.publishTrack(track, options);
}

import { LocalVideoTrack, Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { installHardwareCodecPreference } from './codecPreferences';
import { publishGuarded } from './publisher';
import {
  degradationFor,
  displayMediaConstraints,
  encodingFor,
  pickVideoCodec,
  type ShareOptions,
} from './shareConfig';

export interface ActiveShare {
  options: ShareOptions;
  video: LocalVideoTrack;
  publication: LocalTrackPublication;
  codec: 'h264' | 'vp8';
  stop(): Promise<void>;
}

/**
 * Captures the chosen source (video only) and publishes it as a screen share.
 * `onEnded` fires when capture stops by itself (window closed, screen gone).
 */
export async function startScreenShare(
  room: Room,
  options: ShareOptions,
  onEnded: () => void,
): Promise<ActiveShare> {
  await window.sharelite.selectSource(options.sourceId);
  const stream = await navigator.mediaDevices.getDisplayMedia(
    displayMediaConstraints(options.resolution, options.fps),
  );
  // Defensive: getDisplayMedia is asked for video only; drop anything else.
  for (const t of stream.getAudioTracks()) {
    t.stop();
    stream.removeTrack(t);
  }
  const mediaTrack = stream.getVideoTracks()[0];
  if (!mediaTrack) throw new Error('no video track captured');
  mediaTrack.contentHint = options.content;

  const video = new LocalVideoTrack(mediaTrack, undefined, true);
  const codec = pickVideoCodec(RTCRtpSender.getCapabilities('video')?.codecs);

  let publication: LocalTrackPublication;
  const removePreference = installHardwareCodecPreference(room.localParticipant);
  try {
    publication = await publishGuarded(room.localParticipant, video, {
      source: Track.Source.ScreenShare,
      name: options.sourceName.slice(0, 64),
      simulcast: false,
      videoCodec: codec,
      backupCodec: false,
      screenShareEncoding: encodingFor(options.resolution, options.fps),
      degradationPreference: degradationFor(options.content),
    });
  } catch (err) {
    video.stop();
    throw err;
  } finally {
    removePreference();
  }

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await room.localParticipant.unpublishTrack(video, true);
    } finally {
      video.stop();
    }
  };

  mediaTrack.addEventListener('ended', () => {
    if (stopped) return;
    void stop().finally(onEnded);
  });

  return { options, video, publication, codec, stop };
}

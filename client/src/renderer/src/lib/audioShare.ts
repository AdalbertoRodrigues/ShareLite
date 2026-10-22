import { LocalAudioTrack, Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { AUDIO_PORT_MESSAGE } from '../../../shared/ipc';
import { publishGuarded } from './publisher';

export interface ActiveAudio {
  track: LocalAudioTrack;
  publication: LocalTrackPublication;
  stop(): Promise<void>;
}

/** Publish options for game/music audio: stereo Opus 128 kbps, no DTX, no RED. */
export const SCREEN_AUDIO_PUBLISH = {
  source: Track.Source.ScreenShareAudio,
  name: 'screen-audio',
  dtx: false,
  red: false,
  forceStereo: true,
  audioPreset: { maxBitrate: 128_000 },
  stopMicTrackOnMute: false,
} as const;

function waitForPort(timeoutMs: number): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.data !== AUDIO_PORT_MESSAGE || !event.ports[0]) return;
      cleanup();
      resolve(event.ports[0]);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('audio port not received'));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };
    window.addEventListener('message', onMessage);
  });
}

/**
 * Starts the per-process WASAPI capture (in the audio worker) and publishes it
 * as the screen share's audio. PCM arrives as 10 ms blocks of 48 kHz stereo
 * float and is turned into a MediaStreamTrack with MediaStreamTrackGenerator.
 * The track never goes through getUserMedia, so no voice processing
 * (AGC/NS/EC) is applied, and it is never a microphone.
 */
export async function startShareAudio(room: Room, mode: 'window' | 'screen', sourceId: string): Promise<ActiveAudio> {
  if (typeof MediaStreamTrackGenerator === 'undefined') throw new Error('MediaStreamTrackGenerator unavailable');

  const portPromise = waitForPort(10_000);
  const result = await window.sharelite.audioStart({ mode, sourceId });
  if (!result.ok) {
    portPromise.catch(() => undefined);
    throw new Error(result.error);
  }
  const port = await portPromise;

  const generator = new MediaStreamTrackGenerator({ kind: 'audio' });
  const writer = generator.writable.getWriter();
  let timestampUs = 0;
  let inFlight = 0;
  port.onmessage = (event: MessageEvent<Float32Array>) => {
    const pcm = event.data;
    const frames = pcm.length / 2;
    // If the pipeline backs up (tab frozen), drop instead of piling up latency.
    if (inFlight > 10) return;
    const data = new AudioData({
      format: 'f32',
      sampleRate: 48_000,
      numberOfFrames: frames,
      numberOfChannels: 2,
      timestamp: timestampUs,
      data: pcm as Float32Array<ArrayBuffer>,
    });
    timestampUs += (frames * 1_000_000) / 48_000;
    inFlight++;
    writer
      .write(data)
      .catch(() => data.close())
      .finally(() => inFlight--);
  };
  port.start();

  const track = new LocalAudioTrack(generator, undefined, true);
  let publication: LocalTrackPublication;
  try {
    publication = await publishGuarded(room.localParticipant, track, { ...SCREEN_AUDIO_PUBLISH });
  } catch (err) {
    port.close();
    track.stop();
    await window.sharelite.audioStop();
    throw err;
  }

  let stopped = false;
  return {
    track,
    publication,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      port.onmessage = null;
      port.close();
      try {
        await room.localParticipant.unpublishTrack(track, true);
      } finally {
        track.stop();
        void writer.close().catch(() => undefined);
        await window.sharelite.audioStop();
      }
    },
  };
}

/// <reference types="vite/client" />

/** Chromium "breakout box" (not yet in TypeScript's DOM lib). */
declare class MediaStreamTrackGenerator extends MediaStreamTrack {
  constructor(init: { kind: 'audio' | 'video' });
  readonly writable: WritableStream<AudioData>;
}

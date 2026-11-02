// Types shared by the main process, the preload bridge and the renderer.

export interface SavedLogin {
  serverUrl: string;
  username: string;
  /** True when an encrypted key is stored (the key itself never leaves main). */
  hasKey: boolean;
  remember: boolean;
  /** False when the OS cannot encrypt (the key will not be stored). */
  canStoreKey: boolean;
}

export interface LoginRequest {
  serverUrl: string;
  username: string;
  /** Omit to use the stored key. */
  key?: string;
  remember: boolean;
}

export type LoginError =
  | 'invalid_url'
  | 'invalid_invite'
  | 'certificate_mismatch'
  | 'missing_key'
  | 'invalid_key'
  | 'invalid_username'
  | 'rate_limited'
  | 'unreachable'
  | 'server_error';

export type LoginResult =
  | {
      ok: true;
      token: string;
      identity: string;
      room: string;
      livekitUrl: string;
    }
  | {
      ok: false;
      error: LoginError;
      retryAfterSec?: number;
      detail?: string;
    };

export interface CaptureSource {
  /** desktopCapturer id: "screen:<id>:0" or "window:<hwnd>:0". */
  id: string;
  name: string;
  kind: 'screen' | 'window';
  /** JPEG data URL (may be empty for minimized windows). */
  thumbnail: string;
  icon: string | null;
}

export const IPC = {
  getSavedLogin: 'login:get-saved',
  login: 'login:request-token',
  forgetLogin: 'login:forget',
  listSources: 'capture:list-sources',
  selectSource: 'capture:select-source',
  audioSupport: 'audio:support',
  audioStart: 'audio:start',
  audioStop: 'audio:stop',
  audioGetExcluded: 'audio:get-excluded',
  audioSetExcluded: 'audio:set-excluded',
  hostStatus: 'host:status',
  hostStatusEvent: 'host:status-changed',
  hostStart: 'host:start',
  hostStop: 'host:stop',
  hostJoin: 'host:join',
  hostRotateKey: 'host:rotate-key',
} as const;

/** window.postMessage marker used by the preload to hand the PCM port to the page. */
export const AUDIO_PORT_MESSAGE = 'sharelite-audio-port';

export interface ExcludedConfig {
  /** Names the user configured (or the defaults). */
  names: string[];
  defaults: string[];
}

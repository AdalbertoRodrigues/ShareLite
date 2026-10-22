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

export const IPC = {
  getSavedLogin: 'login:get-saved',
  login: 'login:request-token',
  forgetLogin: 'login:forget',
} as const;

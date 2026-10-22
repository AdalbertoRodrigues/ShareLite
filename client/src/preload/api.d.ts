import type { LoginRequest, LoginResult, SavedLogin } from '../shared/ipc';

/** API exposed to the renderer as `window.sharelite`. */
export interface ShareLiteApi {
  getSavedLogin(): Promise<SavedLogin>;
  login(req: LoginRequest): Promise<LoginResult>;
  forgetLogin(): Promise<void>;
}

declare global {
  interface Window {
    sharelite: ShareLiteApi;
  }
}

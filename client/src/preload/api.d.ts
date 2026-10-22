import type { AudioStartRequest, AudioStartResult, AudioStatus, AudioSupport } from '../shared/audio';
import type { CaptureSource, ExcludedConfig, LoginRequest, LoginResult, SavedLogin } from '../shared/ipc';

/** API exposed to the renderer as `window.sharelite`. */
export interface ShareLiteApi {
  getSavedLogin(): Promise<SavedLogin>;
  login(req: LoginRequest): Promise<LoginResult>;
  forgetLogin(): Promise<void>;
  listSources(): Promise<CaptureSource[]>;
  /** Must be called right before getDisplayMedia(). */
  selectSource(id: string): Promise<void>;
  audioSupport(): Promise<AudioSupport>;
  /**
   * Starts per-process audio capture. The PCM MessagePort is delivered to the
   * page with window.postMessage(AUDIO_PORT_MESSAGE) before this resolves.
   */
  audioStart(req: AudioStartRequest): Promise<AudioStartResult>;
  audioStop(): Promise<void>;
  onAudioStatus(listener: (status: AudioStatus) => void): () => void;
  getExcludedProcesses(): Promise<ExcludedConfig>;
  setExcludedProcesses(names: string[]): Promise<ExcludedConfig>;
}

declare global {
  interface Window {
    sharelite: ShareLiteApi;
  }
}

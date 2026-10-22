export interface ProcessRef {
  pid: number;
  name: string;
}

export interface CaptureStatus {
  /** Process trees being captured. */
  included: ProcessRef[];
  /** Running processes matched by the exclusion list (whole tree excluded). */
  excluded: ProcessRef[];
  /** Audio sessions skipped because capturing them would include an excluded process. */
  blocked: ProcessRef[];
  warning?: string;
  /** 'window_closed' | 'excluded' in window mode. */
  error?: string;
}

export type CaptureOptions =
  | { mode: 'window'; hwnd: string; excludeNames: string[]; excludePids: number[] }
  | { mode: 'screen'; excludeNames: string[]; excludePids: number[] };

export interface AudioCaptureInstance {
  stop(): void;
}

export interface NativeAudio {
  isSupported(): { supported: boolean; build: number; minBuild: number };
  windowProcess(hwnd: string): { pid: number; name: string; rootPid: number; rootName: string } | null;
  audioSessions(): ProcessRef[];
  AudioCapture: new (
    options: CaptureOptions,
    /** 48 kHz stereo interleaved float32, 480 frames (10 ms) per call. */
    onData: (pcm: Float32Array) => void,
    onStatus: (status: CaptureStatus) => void,
  ) => AudioCaptureInstance;
}

export function load(binaryPath?: string): NativeAudio;

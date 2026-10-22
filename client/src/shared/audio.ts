// Audio capture types shared by main, preload, renderer and the audio worker.

export const DEFAULT_EXCLUDED_PROCESSES = ['Discord.exe', 'DiscordPTB.exe', 'DiscordCanary.exe'];

export interface AudioSupport {
  supported: boolean;
  build: number;
  minBuild: number;
  /** Human-readable reason when not supported (pt-BR, shown in the UI). */
  reason?: string;
}

export interface AudioProcess {
  pid: number;
  name: string;
}

export interface AudioStatus {
  included: AudioProcess[];
  excluded: AudioProcess[];
  blocked: AudioProcess[];
  warning?: string;
  /** 'window_closed' | 'excluded' | 'worker_crashed' | ... */
  error?: string;
}

export interface AudioStartRequest {
  mode: 'window' | 'screen';
  /** desktopCapturer source id ("window:<hwnd>:0" or "screen:..."). */
  sourceId: string;
}

export type AudioStartResult = { ok: true } | { ok: false; error: string };

/** Messages main -> worker. */
export type WorkerRequest =
  | { type: 'support' }
  | {
      type: 'start';
      options:
        | { mode: 'window'; hwnd: string; excludeNames: string[]; excludePids: number[] }
        | { mode: 'screen'; excludeNames: string[]; excludePids: number[] };
    }
  | { type: 'stop' };

/** Messages worker -> main. */
export type WorkerEvent =
  | { type: 'support'; support: AudioSupport }
  | { type: 'started' }
  | { type: 'error'; message: string }
  | { type: 'status'; status: AudioStatus }
  | { type: 'stopped' };

/** Parses "window:<hwnd>:<n>" into the HWND as a decimal string. */
export function hwndFromSourceId(sourceId: string): string | null {
  const m = /^window:(\d+):/.exec(sourceId);
  return m ? m[1]! : null;
}

/** Normalizes the user-edited exclusion list (names only, deduplicated). */
export function normalizeExcludedNames(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    let name = raw.trim().replace(/^.*[\\/]/, '');
    if (!name) continue;
    if (!/\.exe$/i.test(name)) name += '.exe';
    if (!/^[\w .()+-]+\.exe$/i.test(name)) continue;
    if (!out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

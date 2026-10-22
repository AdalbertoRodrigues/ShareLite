import { basename, join } from 'node:path';
import { app, MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import {
  DEFAULT_EXCLUDED_PROCESSES,
  hwndFromSourceId,
  normalizeExcludedNames,
  type AudioStartRequest,
  type AudioStartResult,
  type AudioStatus,
  type AudioSupport,
  type WorkerEvent,
  type WorkerRequest,
} from '../shared/audio';
import type { Settings } from './settings';

export const AUDIO_EVENTS = { port: 'audio:port', status: 'audio:status' } as const;

export function nativeAddonPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'native', 'sharelite_audio.node')
    : // Development: client/out/main -> <repo>/native/build/Release
      join(__dirname, '..', '..', '..', 'native', 'build', 'Release', 'sharelite_audio.node');
}

/**
 * Owns the audio worker (utilityProcess with the native addon). Audio is
 * captured per process with WASAPI; this app's own process tree (which plays
 * the other people's streams) is always excluded, plus the configured names.
 */
export class AudioService {
  private worker: UtilityProcess | null = null;
  private support: AudioSupport | null = null;
  private waiting: ((e: WorkerEvent) => boolean)[] = [];
  private target: WebContents | null = null;
  private readonly settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  excludedNames(): string[] {
    const configured = normalizeExcludedNames(this.settings.excludedProcesses ?? DEFAULT_EXCLUDED_PROCESSES);
    // Other copies of the installed app (another ShareLite window) are excluded
    // by name; in development the binary is electron.exe, so only by PID.
    return app.isPackaged ? normalizeExcludedNames([...configured, basename(process.execPath)]) : configured;
  }

  async getSupport(): Promise<AudioSupport> {
    if (this.support) return this.support;
    this.request({ type: 'support' });
    const event = await this.next((e) => e.type === 'support', 10_000);
    this.support = event?.type === 'support' ? event.support : { supported: false, build: 0, minBuild: 20348, reason: 'O módulo de áudio não respondeu.' };
    return this.support;
  }

  async start(req: AudioStartRequest, target: WebContents): Promise<AudioStartResult> {
    const support = await this.getSupport();
    if (!support.supported) return { ok: false, error: support.reason ?? 'unsupported' };

    const excludeNames = this.excludedNames();
    const excludePids = [process.pid]; // this app: renderer, GPU, audio service, the worker itself
    let options: Extract<WorkerRequest, { type: 'start' }>['options'];
    if (req.mode === 'window') {
      const hwnd = hwndFromSourceId(req.sourceId);
      if (!hwnd) return { ok: false, error: 'invalid window source' };
      options = { mode: 'window', hwnd, excludeNames, excludePids };
    } else {
      options = { mode: 'screen', excludeNames, excludePids };
    }

    const { port1, port2 } = new MessageChannelMain();
    this.target = target;
    target.postMessage(AUDIO_EVENTS.port, null, [port2]);
    this.request({ type: 'start', options }, [port1]);
    const event = await this.next((e) => e.type === 'started' || e.type === 'error', 10_000);
    if (event?.type === 'started') return { ok: true };
    return { ok: false, error: event?.type === 'error' ? event.message : 'timeout' };
  }

  stop(): void {
    this.worker?.postMessage({ type: 'stop' } satisfies WorkerRequest);
    this.target = null;
  }

  dispose(): void {
    this.worker?.kill();
    this.worker = null;
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker;
    const worker = utilityProcess.fork(join(__dirname, 'audioWorker.js'), [], {
      serviceName: 'ShareLite Audio',
      env: { ...process.env, SHARELITE_NATIVE_PATH: nativeAddonPath() },
      stdio: 'inherit',
    });
    worker.on('message', (event: WorkerEvent) => this.onEvent(event));
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null;
      this.emitStatus({ included: [], excluded: [], blocked: [], error: 'worker_crashed' });
      this.onEvent({ type: 'error', message: 'audio worker exited' });
    });
    this.worker = worker;
    return worker;
  }

  private request(msg: WorkerRequest, transfer: Electron.MessagePortMain[] = []): void {
    this.ensureWorker().postMessage(msg, transfer);
  }

  private onEvent(event: WorkerEvent): void {
    if (event.type === 'status') this.emitStatus(event.status);
    this.waiting = this.waiting.filter((handler) => !handler(event));
  }

  private emitStatus(status: AudioStatus): void {
    // This app is excluded by PID; show it by product name, not "electron.exe".
    const named = {
      ...status,
      excluded: status.excluded.map((p) => (p.pid === process.pid ? { ...p, name: 'ShareLite' } : p)),
    };
    if (this.target && !this.target.isDestroyed()) this.target.send(AUDIO_EVENTS.status, named);
  }

  private next(match: (e: WorkerEvent) => boolean, timeoutMs: number): Promise<WorkerEvent | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((h) => h !== handler);
        resolve(null);
      }, timeoutMs);
      const handler = (e: WorkerEvent) => {
        if (!match(e)) return false;
        clearTimeout(timer);
        resolve(e);
        return true;
      };
      this.waiting.push(handler);
    });
  }
}

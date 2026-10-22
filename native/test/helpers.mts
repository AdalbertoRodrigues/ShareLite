import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CaptureOptions, CaptureStatus, NativeAudio } from '../index.js';

const require = createRequire(import.meta.url);
export const native: NativeAudio = require('../index.js').load();

const electronExe: string = require('electron');
const fixture = join(import.meta.dirname, 'fixtures', 'tone-app.cts');
const workDir = mkdtempSync(join(tmpdir(), 'sharelite-native-'));

export interface Player {
  pid: number;
  hwnd?: string;
  proc: ChildProcess;
}

const running: Player[] = [];

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // set by VS Code; would turn Electron into Node
  return env;
}

/** 16-bit stereo 48 kHz WAV with a sine tone (2 s, loops seamlessly at integer Hz). */
function writeToneWav(freq: number, amplitude = 0.05): string {
  const rate = 48000;
  const frames = rate * 2;
  const data = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * amplitude * 32767);
    data.writeInt16LE(v, i * 4);
    data.writeInt16LE(v, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  const file = join(workDir, `tone-${freq}.wav`);
  writeFileSync(file, Buffer.concat([header, data]));
  return file;
}

/** powershell.exe playing a looping tone (audio session in the PowerShell process itself). */
export async function startPowerShellTone(freq: number, childExe?: { exe: string; args: string[] }): Promise<Player> {
  const wav = writeToneWav(freq);
  const child = childExe
    ? `Start-Process -FilePath '${childExe.exe}' -ArgumentList ${childExe.args.map((a) => `'${a}'`).join(',')};`
    : '';
  const proc = spawn(
    'powershell.exe',
    ['-NoProfile', '-Command', `$p=New-Object System.Media.SoundPlayer '${wav}'; $p.PlayLooping(); ${child} Start-Sleep 600`],
    { env: cleanEnv(), stdio: 'ignore' },
  );
  const player = { pid: proc.pid!, proc };
  running.push(player);
  await waitForSession([player.pid]);
  return player;
}

/** Electron (or a renamed copy, e.g. "Discord.exe") playing a tone from its audio child process. */
export async function startElectronTone(freq: number, exeName = 'electron.exe'): Promise<Player> {
  let exe = electronExe;
  if (exeName !== 'electron.exe') {
    // A copy next to electron.exe so it finds its resources: same app, another process name.
    exe = join(dirname(electronExe), exeName);
    if (!existsSync(exe)) copyFileSync(electronExe, exe);
  }
  const proc = spawn(exe, [fixture, String(freq)], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
  const info = await new Promise<{ pid: number; hwnd: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${exeName} tone app did not start`)), 20_000);
    let buffer = '';
    proc.stdout!.on('data', (d: Buffer) => {
      buffer += d.toString();
      const line = buffer.split('\n').find((l) => l.includes('"ready"'));
      if (line) {
        clearTimeout(timer);
        resolve(JSON.parse(line));
      }
    });
  });
  const player = { pid: info.pid, hwnd: info.hwnd, proc };
  running.push(player);
  await waitForSession(descendants(info.pid));
  return player;
}

/** PIDs of `pid` and its descendants (via WMI, good enough for tests). */
export function descendants(pid: number): number[] {
  const out = execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
  ]).toString();
  const children = new Map<number, number[]>();
  for (const line of out.trim().split(/\r?\n/)) {
    const [p, pp] = line.trim().split(' ').map(Number);
    if (!children.has(pp!)) children.set(pp!, []);
    children.get(pp!)!.push(p!);
  }
  const result: number[] = [];
  const stack = [pid];
  while (stack.length) {
    const cur = stack.pop()!;
    result.push(cur);
    stack.push(...(children.get(cur) ?? []));
  }
  return result;
}

async function waitForSession(pids: number[], timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const all = new Set([...pids, ...pids.flatMap((p) => descendants(p))]);
    if (native.audioSessions().some((s) => all.has(s.pid))) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`no audio session appeared for ${pids.join(',')}`);
}

export function kill(player: Player): void {
  try {
    execFileSync('taskkill', ['/PID', String(player.pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // already gone
  }
  const i = running.indexOf(player);
  if (i >= 0) running.splice(i, 1);
}

export function killAll(): void {
  for (const p of [...running]) kill(p);
}

export function cleanup(): void {
  killAll();
  try {
    execFileSync('taskkill', ['/IM', 'Discord.exe', '/F'], { stdio: 'ignore' });
  } catch {
    // none
  }
  const fake = join(dirname(electronExe), 'Discord.exe');
  for (let i = 0; i < 10 && existsSync(fake); i++) {
    try {
      rmSync(fake);
    } catch {
      execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 300']);
    }
  }
  rmSync(workDir, { recursive: true, force: true });
}

/** Audio sessions that existed before the test (the developer's own apps), to exclude them. */
export function foreignSessionPids(ours: number[] = []): number[] {
  const mine = new Set(ours.flatMap((p) => descendants(p)));
  // This test process gets a session from earlier loopback clients; excluding
  // it would exclude its whole tree, i.e. the test players it spawned.
  mine.add(process.pid);
  return native.audioSessions()
    .map((s) => s.pid)
    .filter((p) => !mine.has(p));
}

export interface CaptureResult {
  pcm: Float32Array;
  statuses: CaptureStatus[];
}

/** Captures for `ms` and returns the PCM after `warmupMs` (session detection + priming). */
export async function capture(options: CaptureOptions, ms = 2500, warmupMs = 1200): Promise<CaptureResult> {
  const chunks: Float32Array[] = [];
  const statuses: CaptureStatus[] = [];
  const started = Date.now();
  const cap = new native.AudioCapture(
    options,
    (pcm) => {
      if (Date.now() - started >= warmupMs) chunks.push(pcm);
    },
    (s) => statuses.push(s),
  );
  await new Promise((r) => setTimeout(r, warmupMs + ms));
  cap.stop();
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const pcm = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    pcm.set(c, offset);
    offset += c.length;
  }
  return { pcm, statuses };
}

/** Amplitude of `freq` in interleaved stereo PCM at 48 kHz (Goertzel on the mono mix). */
export function toneLevel(pcm: Float32Array, freq: number): number {
  const n = Math.floor(pcm.length / 2);
  if (n === 0) return 0;
  const k = (2 * Math.PI * freq) / 48000;
  const coeff = 2 * Math.cos(k);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const x = (pcm[2 * i]! + pcm[2 * i + 1]!) / 2;
    const s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return (2 * Math.sqrt(Math.max(power, 0))) / n;
}

// Tones are played at amplitude 0.05; the captured level also depends on the
// app/system volume (~0.02 measured). An absent tone is digital silence.
export const PRESENT = 0.004;
export const ABSENT = 0.001;

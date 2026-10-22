// Tone-playing helper apps for audio end-to-end tests (same fixture as the
// native addon tests). A renamed copy of electron.exe ("Discord.exe")
// simulates the Discord desktop app: an Electron app whose audio is rendered
// by a child process with the same executable name.
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import type { DebugWindow } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electronExe: string = require('electron');
const fixture = join(__dirname, '..', '..', 'native', 'test', 'fixtures', 'tone-app.cts');

export interface ToneApp {
  pid: number;
  hwnd: string;
  title: string;
  kill(): void;
}

export async function startToneApp(freq: number, exeName = 'electron.exe'): Promise<ToneApp> {
  let exe = electronExe;
  if (exeName !== 'electron.exe') {
    exe = join(dirname(electronExe), exeName);
    if (!existsSync(exe)) copyFileSync(electronExe, exe);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const proc = spawn(exe, [fixture, String(freq)], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  const info = await new Promise<{ pid: number; hwnd: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${exeName} did not start`)), 20_000);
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
  return {
    ...info,
    title: `sl-tone-${freq}`,
    kill: () => {
      try {
        execFileSync('taskkill', ['/PID', String(info.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // already gone
      }
    },
  };
}

export function removeFakeDiscord(): void {
  const fake = join(dirname(electronExe), 'Discord.exe');
  try {
    execFileSync('taskkill', ['/IM', 'Discord.exe', '/F'], { stdio: 'ignore' });
  } catch {
    // not running
  }
  for (let i = 0; i < 20 && existsSync(fake); i++) {
    try {
      rmSync(fake);
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

/**
 * Levels of the given frequencies in the screen-share audio received from
 * `identity` (WebAudio on the remote track, Goertzel over ~0.7 s windows).
 */
export function receivedToneLevels(page: Page, identity: string, freqs: number[]): Promise<Record<number, number>> {
  return page.evaluate(
    async ({ identity, freqs }) => {
      const room = (window as unknown as DebugWindow).__sharelite.room;
      const pub = room.remoteParticipants.get(identity)?.getTrackPublication('screen_share_audio' as never);
      const track = pub?.audioTrack?.mediaStreamTrack;
      if (!track) throw new Error('no screen share audio track');
      const ctx = new AudioContext({ sampleRate: 48_000 });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 32_768;
      ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await sleep(1200);
      const buf = new Float32Array(analyser.fftSize);
      const levels: Record<number, number> = {};
      for (const f of freqs) levels[f] = 0;
      const rounds = 4;
      for (let round = 0; round < rounds; round++) {
        analyser.getFloatTimeDomainData(buf);
        for (const f of freqs) {
          const coeff = 2 * Math.cos((2 * Math.PI * f) / ctx.sampleRate);
          let s1 = 0;
          let s2 = 0;
          for (const x of buf) {
            const s0 = x + coeff * s1 - s2;
            s2 = s1;
            s1 = s0;
          }
          const power = Math.max(s1 * s1 + s2 * s2 - coeff * s1 * s2, 0);
          levels[f]! += (2 * Math.sqrt(power)) / buf.length / rounds;
        }
        await sleep(700);
      }
      await ctx.close();
      return levels;
    },
    { identity, freqs },
  );
}

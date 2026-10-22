// Real WASAPI process-loopback captures. Plays quiet test tones (amplitude
// 0.05) through the default output device while running.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ABSENT,
  PRESENT,
  capture,
  cleanup,
  foreignSessionPids,
  killAll,
  native,
  startElectronTone,
  startPowerShellTone,
  toneLevel,
  kill,
} from './helpers.mts';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import type { CaptureStatus } from '../index.js';

const supported = native.isSupported().supported;
const require = createRequire(import.meta.url);

// Frequencies that are unlikely to dominate whatever else the machine plays.
const F_PS = 437; // powershell.exe
const F_APP = 883; // electron.exe (audio in a child process, like browsers)
const F_DISCORD = 661; // fake Discord.exe (renamed Electron, audio in a child process)

describe.skipIf(!supported)('process loopback capture', () => {
  beforeAll(() => {
    expect(native.isSupported().build).toBeGreaterThanOrEqual(20348);
  });
  afterEach(() => killAll());
  afterAll(() => cleanup());

  it('window mode captures only the audio of the window\'s application (child processes included)', async () => {
    const ps = await startPowerShellTone(F_PS);
    const app = await startElectronTone(F_APP);
    const proc = native.windowProcess(app.hwnd!);
    expect(proc?.rootPid).toBe(app.pid);

    const { pcm, statuses } = await capture({ mode: 'window', hwnd: app.hwnd!, excludeNames: [], excludePids: [] });
    console.log('window mode', { app: toneLevel(pcm, F_APP), ps: toneLevel(pcm, F_PS), status: statuses.at(-1) });
    expect(toneLevel(pcm, F_APP)).toBeGreaterThan(PRESENT);
    expect(toneLevel(pcm, F_PS)).toBeLessThan(ABSENT);
    expect(statuses.at(-1)?.included.map((p) => p.pid)).toEqual([app.pid]);
    kill(ps);
  });

  it('screen mode captures every app except excluded PIDs', async () => {
    const app = await startElectronTone(F_APP);
    const ps = await startPowerShellTone(F_PS);
    const foreign = foreignSessionPids([app.pid, ps.pid]);

    const { pcm } = await capture({ mode: 'screen', excludeNames: [], excludePids: [...foreign, app.pid] });
    console.log('exclude pid', { app: toneLevel(pcm, F_APP), ps: toneLevel(pcm, F_PS) });
    expect(toneLevel(pcm, F_PS)).toBeGreaterThan(PRESENT);
    expect(toneLevel(pcm, F_APP)).toBeLessThan(ABSENT);
  });

  it('screen mode never captures a process named Discord.exe, even after it restarts', async () => {
    const ps = await startPowerShellTone(F_PS);
    let discord = await startElectronTone(F_DISCORD, 'Discord.exe');
    const foreign = foreignSessionPids([ps.pid, discord.pid]);
    const options = {
      mode: 'screen' as const,
      excludeNames: ['Discord.exe', 'DiscordPTB.exe', 'DiscordCanary.exe'],
      excludePids: foreign,
    };

    const first = await capture(options);
    console.log('discord excluded', { ps: toneLevel(first.pcm, F_PS), discord: toneLevel(first.pcm, F_DISCORD) });
    expect(toneLevel(first.pcm, F_PS)).toBeGreaterThan(PRESENT);
    expect(toneLevel(first.pcm, F_DISCORD)).toBeLessThan(ABSENT);
    const status = first.statuses.at(-1)!;
    expect(status.excluded.some((p) => p.name === 'Discord.exe' && p.pid === discord.pid)).toBe(true);
    expect(status.included.some((p) => p.name === 'Discord.exe')).toBe(false);

    // Discord restarts while we capture: the new process is excluded too.
    const chunks: Float32Array[] = [];
    const statuses: CaptureStatus[] = [];
    const cap = new native.AudioCapture(options, (c) => chunks.push(c), (s) => statuses.push(s));
    await new Promise((r) => setTimeout(r, 1000));
    kill(discord);
    discord = await startElectronTone(F_DISCORD, 'Discord.exe');
    const mark = chunks.length;
    await new Promise((r) => setTimeout(r, 2500));
    cap.stop();
    const after = Float32Array.from(chunks.slice(mark).flatMap((c) => [...c]));
    console.log('after restart', { ps: toneLevel(after, F_PS), discord: toneLevel(after, F_DISCORD) });
    expect(toneLevel(after, F_PS)).toBeGreaterThan(PRESENT);
    expect(toneLevel(after, F_DISCORD)).toBeLessThan(ABSENT);
    expect(statuses.at(-1)?.excluded.some((p) => p.pid === discord.pid)).toBe(true);
  });

  it('fails closed: an app whose process tree contains Discord is not captured', async () => {
    const fakeDiscord = join(dirname(require('electron') as string), 'Discord.exe');
    // A Discord.exe copy may not exist yet if this test runs alone.
    await startElectronTone(F_DISCORD, 'Discord.exe').then(kill);
    const fixture = join(import.meta.dirname, 'fixtures', 'tone-app.cts');
    // PowerShell plays F_PS and launches "Discord" as its child.
    const ps = await startPowerShellTone(F_PS, { exe: fakeDiscord, args: [fixture, String(F_DISCORD)] });
    await new Promise((r) => setTimeout(r, 4000));
    const foreign = foreignSessionPids([ps.pid]);

    const { pcm, statuses } = await capture({ mode: 'screen', excludeNames: ['Discord.exe'], excludePids: foreign });
    const status = statuses.at(-1)!;
    console.log('fail closed', { ps: toneLevel(pcm, F_PS), discord: toneLevel(pcm, F_DISCORD), status });
    expect(toneLevel(pcm, F_DISCORD)).toBeLessThan(ABSENT);
    expect(toneLevel(pcm, F_PS)).toBeLessThan(ABSENT);
    expect(status.blocked.some((p) => p.pid === ps.pid)).toBe(true);
  });

  it('window mode refuses to capture an excluded application', async () => {
    const discord = await startElectronTone(F_DISCORD, 'Discord.exe');
    const { pcm, statuses } = await capture({
      mode: 'window',
      hwnd: discord.hwnd!,
      excludeNames: ['Discord.exe'],
      excludePids: [],
    });
    expect(statuses.at(-1)?.error).toBe('excluded');
    expect(statuses.at(-1)?.included).toEqual([]);
    expect(toneLevel(pcm, F_DISCORD)).toBeLessThan(ABSENT);
  });

  it('delivers 10 ms chunks of 48 kHz stereo at real-time rate', async () => {
    const chunks: number[] = [];
    const cap = new native.AudioCapture(
      { mode: 'screen', excludeNames: [], excludePids: foreignSessionPids() },
      (pcm) => chunks.push(pcm.length),
      () => {},
    );
    await new Promise((r) => setTimeout(r, 2000));
    cap.stop();
    expect(new Set(chunks)).toEqual(new Set([960]));
    expect(chunks.length).toBeGreaterThan(170);
    expect(chunks.length).toBeLessThan(230);
  });
});

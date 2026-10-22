// Fails if any client code reaches for the microphone or the system-wide
// loopback. Complements the ESLint rules, the permission handler, the
// publishGuarded() check and the server token (which only allows screen share
// sources), and the e2e test that asks the server which tracks exist.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = join(__dirname, '..', 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const FORBIDDEN: [RegExp, string][] = [
  [/getUserMedia\s*\(/, 'getUserMedia (microphone/camera capture)'],
  [/setMicrophoneEnabled/, 'LiveKit setMicrophoneEnabled'],
  [/createLocalAudioTrack|createLocalTracks/, 'LiveKit device capture helpers'],
  [/Source\.Microphone|['"]microphone['"]/, 'microphone track source'],
  [/['"]loopback['"]/, "system-wide loopback audio ('loopback')"],
  [/audio\s*:\s*true/, 'audio: true in capture constraints'],
];

describe('client source never touches the microphone', () => {
  const sources = files(srcDir);

  it('finds the sources', () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  // Code only: comments are allowed to talk about what is forbidden.
  const code = (file: string) =>
    readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  for (const [pattern, what] of FORBIDDEN) {
    it(`does not use ${what}`, () => {
      const offenders = sources.filter((f) => pattern.test(code(f))).map((f) => relative(srcDir, f));
      expect(offenders).toEqual([]);
    });
  }

  it('detects a violation (self-check)', () => {
    expect(FORBIDDEN.some(([p]) => p.test("await room.localParticipant.setMicrophoneEnabled(true)"))).toBe(true);
    expect(FORBIDDEN.some(([p]) => p.test("navigator.mediaDevices.getUserMedia({ audio: true })"))).toBe(true);
    expect(FORBIDDEN.some(([p]) => p.test("callback({ video: source, audio: 'loopback' })"))).toBe(true);
  });
});

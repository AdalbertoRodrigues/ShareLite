// The Android app only watches. Layers: the server gives it a token that
// cannot publish (role "viewer"), the manifest has no microphone/camera
// permission, and this scan keeps capture/publish code out of the sources.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const code = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const FORBIDDEN: [RegExp, string][] = [
  [/getUserMedia|getDisplayMedia|mediaDevices/, 'device capture'],
  [/setMicrophoneEnabled|setCameraEnabled|setScreenShareEnabled/, 'LiveKit publish helpers'],
  [/createLocal\w*Tracks?/, 'local track creation'],
  [/publishTrack|publishData/, 'publishing'],
  [/Source\.Microphone|Source\.Camera/, 'microphone/camera sources'],
];

const MIC_PERMISSIONS = ['android.permission.RECORD_AUDIO', 'android.permission.CAMERA'];

describe('Android app is watch-only', () => {
  const sources = [...files(join(root, 'src')), join(root, 'index.ts')];

  it('finds the sources', () => {
    expect(sources.length).toBeGreaterThan(5);
  });

  for (const [pattern, what] of FORBIDDEN) {
    it(`does not use ${what}`, () => {
      expect(sources.filter((f) => pattern.test(code(f))).map((f) => relative(root, f))).toEqual(
        [],
      );
    });
  }

  it('asks the server for a viewer token', () => {
    expect(code(join(root, 'src', 'session.ts'))).toMatch(/role:\s*'viewer'/);
  });

  it('removes microphone and camera permissions that libraries declare', () => {
    const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as {
      expo: { android: { blockedPermissions: string[] } };
    };
    for (const p of MIC_PERMISSIONS) expect(app.expo.android.blockedPermissions).toContain(p);
  });

  // Runs after an Android build (npm run build:android).
  const merged = join(
    root,
    'android',
    'app',
    'build',
    'intermediates',
    'merged_manifest',
    'release',
    'processReleaseMainManifest',
    'AndroidManifest.xml',
  );
  it.skipIf(!existsSync(merged))(
    'built APK manifest has no microphone or camera permission',
    () => {
      const xml = readFileSync(merged, 'utf8');
      for (const p of MIC_PERMISSIONS) expect(xml).not.toContain(`"${p}"`);
      expect(xml).toContain('"android.permission.INTERNET"');
    },
  );

  it('detects a violation (self-check)', () => {
    expect(
      FORBIDDEN.some(([p]) => p.test('await room.localParticipant.setMicrophoneEnabled(true)')),
    ).toBe(true);
    expect(
      FORBIDDEN.some(([p]) => p.test('const tracks = await createLocalTracks({ audio: true })')),
    ).toBe(true);
  });
});

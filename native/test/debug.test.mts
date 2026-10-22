// Diagnostic only: SL_NATIVE_DEBUG=1 npx vitest run test/debug.test.ts
import { afterAll, it } from 'vitest';
import { cleanup, foreignSessionPids, native, startPowerShellTone, toneLevel } from './helpers.mts';

it.skipIf(!process.env.SL_NATIVE_DEBUG)('screen capture diagnostics', async () => {
  const ps = await startPowerShellTone(437);
  const t0 = Date.now();
  const foreign = foreignSessionPids([ps.pid]);
  console.log('foreign', foreign, 'took', Date.now() - t0, 'ms', 'sessions', native.audioSessions());
  const chunks: Float32Array[] = [];
  const cap = new native.AudioCapture(
    { mode: 'screen', excludeNames: [], excludePids: foreign },
    (c) => chunks.push(c),
    (s) => console.log('status', JSON.stringify(s)),
  );
  await new Promise((r) => setTimeout(r, 3000));
  cap.stop();
  const all = Float32Array.from(chunks.flatMap((c) => [...c]));
  console.log('chunks', chunks.length, 'level', toneLevel(all.slice(all.length / 2), 437));
});

afterAll(() => cleanup());

// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-capture
import { test } from '@playwright/test';
import { launchApp } from './helpers';

test('getDisplayMedia diagnostics', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  const a = await launchApp(undefined, { SHARELITE_DEBUG: '1' });
  a.app.process().stdout?.on('data', (d) => process.stdout.write(`[main] ${d}`));
  try {
    const result = await a.page.evaluate(async () => {
      const sources = await window.sharelite.listSources();
      const screen = sources.find((s) => s.kind === 'screen');
      await window.sharelite.selectSource(screen!.id);
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        return `ok ${stream.getVideoTracks()[0]?.getSettings().width}`;
      } catch (e) {
        return `error ${(e as Error).name}: ${(e as Error).message}`;
      }
    });
    console.log('RESULT', result);
  } finally {
    await a.app.close();
  }
});

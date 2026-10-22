// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-audio
import { test } from '@playwright/test';
import { launchApp } from './helpers';

test('audio support diagnostics', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  const a = await launchApp();
  a.app.process().stdout?.on('data', (d) => process.stdout.write(`[main] ${d}`));
  a.app.process().stderr?.on('data', (d) => process.stdout.write(`[main:err] ${d}`));
  try {
    console.log('SUPPORT', JSON.stringify(await a.page.evaluate(() => window.sharelite.audioSupport())));
  } finally {
    await a.app.close();
  }
});

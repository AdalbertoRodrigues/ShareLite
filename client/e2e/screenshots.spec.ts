// Manual helper: SCREENSHOT_DIR=... npx playwright test screenshots
import { join } from 'node:path';
import { test } from '@playwright/test';
import { expectConnected, launchApp, login, stackIsUp } from './helpers';

const dir = process.env.SCREENSHOT_DIR;

test('capture screenshots', async () => {
  test.skip(!dir || !(await stackIsUp()), 'set SCREENSHOT_DIR and start the dev stack');
  const a = await launchApp();
  const b = await launchApp();
  try {
    await a.page.screenshot({ path: join(dir!, 'login.png') });
    await login(a.page, 'Alice');
    await expectConnected(a.page);
    await login(b.page, 'Bob');
    await expectConnected(b.page);
    await a.page.locator('.participant[data-identity^="Bob"]').waitFor();
    await a.page.screenshot({ path: join(dir!, 'room.png') });
  } finally {
    await a.app.close();
    await b.app.close();
  }
});

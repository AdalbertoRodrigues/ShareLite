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

    await a.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
    await a.page.getByRole('dialog').locator('.source').first().waitFor();
    await a.page.waitForTimeout(500);
    await a.page.screenshot({ path: join(dir!, 'picker.png') });
    await a.page.getByRole('dialog').getByRole('tab', { name: 'Telas' }).click();
    await a.page.getByRole('dialog').locator('.source').first().click();
    await a.page.getByRole('dialog').getByRole('button', { name: 'Compartilhar', exact: true }).click();
    await a.page.getByTestId('audio-included').waitFor({ timeout: 15_000 });
    await b.page.locator('.badge.watch').first().click();
    await b.page.locator('.viewer video').first().waitFor();
    await b.page.getByRole('button', { name: 'Estatísticas' }).click();
    await b.page.waitForTimeout(3000);
    await a.page.screenshot({ path: join(dir!, 'sharing.png') });
    await b.page.locator('.viewer').first().hover();
    await b.page.screenshot({ path: join(dir!, 'viewer.png') });
  } finally {
    await a.app.close();
    await b.app.close();
  }
});

// Manual helper: SCREENSHOT_DIR=... npx playwright test host-screenshot
// Uses the real public IP and tries UPnP for real (discovery only maps ports
// if the router answers). The firewall step is skipped.
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers';

test('host screen screenshots', async () => {
  const dir = process.env.SCREENSHOT_DIR;
  test.skip(!dir, 'set SCREENSHOT_DIR');
  const host = await launchApp(undefined, { SHARELITE_HOST_PORTS: '17880,17881,17882', SHARELITE_HOST_NO_FIREWALL: '1' });
  try {
    await host.page.getByTestId('open-host').click();
    await host.page.screenshot({ path: join(dir!, 'host-off.png') });
    await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
    await expect(host.page.getByTestId('invite')).toHaveValue(/^sharelite:/, { timeout: 30_000 });
    await expect(host.page.getByText('Abrindo as portas no roteador')).toHaveCount(0, { timeout: 15_000 });
    await host.page.screenshot({ path: join(dir!, 'host-on.png') });
    await host.page.getByRole('button', { name: 'Desligar servidor' }).click();
    await expect(host.page.getByRole('button', { name: 'Ligar servidor' })).toBeVisible({ timeout: 15_000 });
  } finally {
    await host.app.close();
  }
});

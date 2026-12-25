// Browser link: the desktop app hosts and shares, and an ordinary Chrome (the
// installed one) watches through /assistir. TUNNEL_E2E=1 also runs it through
// a real Cloudflare Quick Tunnel (needs internet).
// WEB_BROWSER=msedge uses Edge instead.
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import type { Room } from 'livekit-client';
import { expectConnected, launchApp, uniqueName, type AppHandle, type DebugWindow } from './helpers';

const HOST_ENV = {
  SHARELITE_HOST_PUBLIC_IP: '127.0.0.1',
  SHARELITE_HOST_PORTS: '17880,17881,17882',
  SHARELITE_HOST_NO_UPNP: '1',
  SHARELITE_HOST_NO_FIREWALL: '1',
};

let host: AppHandle | undefined;
let browser: Browser | undefined;
test.afterEach(async () => {
  await browser?.close();
  await host?.app.close();
  browser = host = undefined;
});

async function startHost(env: Record<string, string>): Promise<Page> {
  host = await launchApp(undefined, { ...HOST_ENV, ...env });
  await host.page.getByTestId('open-host').click();
  await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
  await expect(host.page.getByTestId('invite')).toHaveValue(/^sharelite:/, { timeout: 30_000 });
  return host.page;
}

async function watchInBrowser(hostPage: Page, link: string, audio: boolean): Promise<void> {
  const hostName = uniqueName('Anfitrião');
  await hostPage.fill('input[name=host-username]', hostName);
  await hostPage.getByRole('button', { name: 'Entrar na sala' }).click();
  await expectConnected(hostPage);

  browser = await chromium.launch({ channel: process.env.WEB_BROWSER || 'chrome' });
  // The direct link has a self-signed certificate: same as "Avançado > Continuar".
  const context = await browser.newContext({ ignoreHTTPSErrors: !link.includes('trycloudflare.com') });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));

  await page.goto(link);
  const name = uniqueName('Navegador');
  await page.fill('input[name=username]', name);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expectConnected(page);
  await expect(hostPage.locator(`.participant[data-identity="${name}"]`)).toBeVisible({ timeout: 15_000 });

  await hostPage.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = hostPage.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Telas' }).click();
  await dialog.locator('.source').first().click();
  await dialog.locator('input[name=audio]').setChecked(audio);
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();

  // The only share opens by itself, and frames keep being decoded.
  const video = page.locator(`.viewer[data-identity="${hostName}"] video`);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 30_000 }).toBeGreaterThan(0);
  const frames = () => video.evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  const before = await frames();
  await expect.poll(frames, { timeout: 15_000 }).toBeGreaterThan(before);

  if (audio) {
    // Clicking "Entrar" counts as the gesture browsers require for sound.
    const time = () => page.locator('audio[data-sharelite]').evaluate((a: HTMLAudioElement) => (a.paused || a.muted ? -1 : a.currentTime));
    await expect.poll(time, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Ativar o som' })).toHaveCount(0);
  }

  // The server gave the browser a watch-only token.
  const permissions = await page.evaluate(() => {
    const room: Room = (window as unknown as DebugWindow).__sharelite.room;
    return { canPublish: room.localParticipant.permissions?.canPublish, tracks: room.localParticipant.trackPublications.size };
  });
  expect(permissions).toEqual({ canPublish: false, tracks: 0 });

  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/web-room.png` });

  // Closing it sticks, and it can be opened again from the list.
  await page.locator('.viewer').hover();
  await page.getByRole('button', { name: 'Fechar' }).click();
  await expect(page.locator('.viewer')).toHaveCount(0);
  await page.locator(`.participant[data-identity="${hostName}"] .badge.watch`).click();
  await expect(page.locator('.viewer')).toHaveCount(1);
  expect(problems).toEqual([]);
}

test('a browser watches through the direct link', async () => {
  test.setTimeout(120_000);
  const page = await startHost({ SHARELITE_HOST_NO_TUNNEL: '1' });
  const link = page.getByTestId('web-link');
  await expect(link).toHaveValue(/^https:\/\/127\.0\.0\.1:17880\/assistir#.{43}$/);
  await expect(page.getByTestId('web-direct')).toBeVisible();
  await watchInBrowser(page, await link.inputValue(), true);
});

test('a browser watches through the Cloudflare tunnel', async () => {
  test.skip(!process.env.TUNNEL_E2E, 'set TUNNEL_E2E=1');
  test.setTimeout(180_000);
  const page = await startHost({});
  const link = page.getByTestId('web-link');
  await expect(link).toHaveValue(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/assistir#.{43}$/, { timeout: 90_000 });
  await expect(page.getByTestId('web-direct')).toHaveCount(0);
  if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/host-web-link.png` });
  await watchInBrowser(page, await link.inputValue(), false);
});

// "Hospedar": one app hosts (LiveKit + gateway inside the app), a friend joins
// with the invite code, both see each other and media flows through the
// single-UDP-port LiveKit. Router/firewall steps are disabled here (they need
// a real router and administrator rights); the public IP is 127.0.0.1.
import { expect, test } from '@playwright/test';
import { decodeInvite, encodeInvite } from '../src/shared/invite';
import { expectConnected, launchApp, uniqueName, type AppHandle } from './helpers';

const HOST_ENV = {
  SHARELITE_HOST_PUBLIC_IP: '127.0.0.1',
  SHARELITE_HOST_PORTS: '17880,17881,17882',
  SHARELITE_HOST_NO_UPNP: '1',
  SHARELITE_HOST_NO_FIREWALL: '1',
  SHARELITE_HOST_NO_TUNNEL: '1',
};

const apps: AppHandle[] = [];
test.afterEach(async () => {
  while (apps.length) await apps.pop()?.app.close();
});

async function joinWithInvite(app: AppHandle, invite: string, name: string): Promise<void> {
  await app.page.fill('input[name=server]', invite);
  await expect(app.page.locator('input[name=key]')).toHaveCount(0);
  await app.page.fill('input[name=username]', name);
  await app.page.click('button[type=submit]');
}

test('host on this PC, a friend joins with the invite, and screen sharing works', async () => {
  test.setTimeout(120_000);
  const host = await launchApp(undefined, HOST_ENV);
  const friend = await launchApp();
  apps.push(host, friend);

  await host.page.getByTestId('open-host').click();
  await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
  const inviteBox = host.page.getByTestId('invite');
  await expect(inviteBox).toHaveValue(/^sharelite:/, { timeout: 30_000 });
  const invite = await inviteBox.inputValue();
  const decoded = decodeInvite(invite)!;
  expect(decoded.host).toBe('127.0.0.1');
  expect(decoded.port).toBe(17880);

  const hostName = uniqueName('Anfitrião');
  await host.page.fill('input[name=host-username]', hostName);
  await host.page.getByRole('button', { name: 'Entrar na sala' }).click();
  await expectConnected(host.page);
  await expect(host.page.getByTestId('hosting')).toBeVisible();

  const friendName = uniqueName('Amigo');
  await joinWithInvite(friend, invite, friendName);
  await expectConnected(friend.page);
  await expect(friend.page.locator(`.participant[data-identity="${hostName}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(host.page.locator(`.participant[data-identity="${friendName}"]`)).toBeVisible({ timeout: 15_000 });

  // The friend shares the screen; the host watches it.
  await friend.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = friend.page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Telas' }).click();
  await dialog.locator('.source').first().click();
  await dialog.getByLabel('720p').check();
  await dialog.getByLabel('30 fps').check();
  await dialog.locator('input[name=audio]').uncheck();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await host.page.locator(`.participant[data-identity="${friendName}"] .badge.watch`).click({ timeout: 15_000 });
  const video = host.page.locator(`.viewer[data-identity="${friendName}"] video`);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);

  // Leaving the room returns to the server screen; turning it off stops it.
  await host.page.getByRole('button', { name: 'Sair' }).click();
  await expect(host.page.getByTestId('host-view')).toBeVisible();
  await host.page.getByRole('button', { name: 'Desligar servidor' }).click();
  await expect(host.page.getByRole('button', { name: 'Ligar servidor' })).toBeVisible({ timeout: 15_000 });
});

test('a tampered invite (different certificate) is refused', async () => {
  test.setTimeout(90_000);
  const host = await launchApp(undefined, HOST_ENV);
  const friend = await launchApp(undefined, process.env.SHARELITE_DEBUG ? { SHARELITE_DEBUG: '1' } : {});
  apps.push(host, friend);
  friend.app.process().stdout?.on('data', (d) => process.env.SHARELITE_DEBUG && process.stdout.write(`[friend] ${d}`));

  await host.page.getByTestId('open-host').click();
  await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
  await expect(host.page.getByTestId('invite')).toHaveValue(/^sharelite:/, { timeout: 30_000 });
  const real = decodeInvite(await host.page.getByTestId('invite').inputValue())!;

  // Same address and key, but another certificate fingerprint: a man in the middle.
  const fake = encodeInvite({ ...real, fingerprint: real.fingerprint.replace(/^../, real.fingerprint.startsWith('AA') ? 'BB' : 'AA') });
  await joinWithInvite(friend, fake, uniqueName('Desconfiado'));
  await expect(friend.page.getByRole('alert')).toContainText('certificado não confere', { timeout: 15_000 });

  // The real invite works.
  await friend.page.fill('input[name=server]', encodeInvite(real));
  await friend.page.click('button[type=submit]');
  await expectConnected(friend.page);
});

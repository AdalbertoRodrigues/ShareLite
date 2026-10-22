import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { expectConnected, launchApp, login, SHARE_KEY, stackIsUp, uniqueName, type AppHandle } from './helpers';

const open: AppHandle[] = [];

test.beforeAll(async () => {
  test.skip(!(await stackIsUp()), 'dev stack is not running (docker compose -f server/docker-compose.dev.yml up -d)');
});

test.afterEach(async () => {
  while (open.length) await open.pop()?.app.close();
});

const byIdentity = (identity: string) => `.participant[data-identity="${identity}"]`;

test('wrong key is refused with a clear message', async () => {
  const a = await launchApp();
  open.push(a);
  await login(a.page, uniqueName('Mallory'), 'this-is-not-the-key-000000000000');
  await expect(a.page.getByRole('alert')).toHaveText('Chave incorreta.');
});

test('two friends connect and see each other online', async () => {
  const alice = await launchApp();
  const bob = await launchApp();
  open.push(alice, bob);
  const aliceName = uniqueName('Alice');
  const bobName = uniqueName('Bob');

  await login(alice.page, aliceName);
  await expectConnected(alice.page);
  await expect(alice.page.locator(byIdentity(aliceName))).toContainText('(você)');

  await login(bob.page, bobName);
  await expectConnected(bob.page);

  await expect(alice.page.locator(byIdentity(bobName))).toBeVisible({ timeout: 15_000 });
  await expect(bob.page.locator(byIdentity(aliceName))).toBeVisible();
  await expect(bob.page.getByText('Online (2)')).toBeVisible();

  // Bob leaves: Alice sees it.
  await bob.page.getByRole('button', { name: 'Sair' }).click();
  await expect(alice.page.locator(byIdentity(bobName))).toHaveCount(0, { timeout: 15_000 });
});

test('remembered key is encrypted on disk and reused on the next start', async () => {
  const first = await launchApp();
  open.push(first);
  const name = uniqueName('Carla');
  await login(first.page, name);
  await expectConnected(first.page);
  await first.app.close();
  open.pop();

  const raw = readFileSync(join(first.userData, 'settings.json'), 'utf8');
  expect(raw).not.toContain(SHARE_KEY);
  expect(JSON.parse(raw).encryptedKey).toBeTruthy();

  const second = await launchApp(first.userData);
  open.push(second);
  await expect(second.page.locator('input[name=key]')).toHaveAttribute('placeholder', /chave salva/);
  await expect(second.page.locator('input[name=server]')).not.toHaveValue('');
  await second.page.click('button[type=submit]');
  await expectConnected(second.page);
  // Same client id: the server gives the same name back.
  await expect(second.page.locator(byIdentity(name))).toBeVisible();
});

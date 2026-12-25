// Android viewer on a device or emulator (adb): the desktop app hosts
// ("Hospedar") and shares its screen; the phone opens the invite link, joins
// as a viewer and decodes the video. Skipped unless ANDROID_E2E=1, with the
// APK installed (mobile: npm run build:android, then adb install).
//
// The emulator reaches this PC at 10.0.2.2, so that is the invite's address.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { decodeInvite, encodeInvite } from '../src/shared/invite';
import type { DebugWindow } from './helpers';
import { expectConnected, launchApp, uniqueName, type AppHandle } from './helpers';

const PACKAGE = 'app.sharelite.viewer';
const adbPath = join(
  process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk'),
  'platform-tools',
  'adb.exe',
);

function adb(...args: string[]): string {
  return execFileSync(existsSync(adbPath) ? adbPath : 'adb', args, { encoding: 'utf8' });
}

interface PhoneStats {
  width: number;
  height: number;
  fps: number;
  codec: string;
  framesDecoded: number;
}

function phoneStats(): PhoneStats[] {
  return adb('logcat', '-d', '-s', 'ReactNativeJS:V')
    .split('\n')
    .map((line) => /\[sharelite-stats\] (\{.*\})/.exec(line)?.[1])
    .filter((json): json is string => Boolean(json))
    .map((json) => JSON.parse(json) as PhoneStats);
}

const apps: AppHandle[] = [];
test.afterEach(async () => {
  try {
    adb('shell', 'am', 'force-stop', PACKAGE);
  } catch {
    // no device
  }
  while (apps.length) await apps.pop()?.app.close();
});

test('the Android app joins with the invite link and watches a screen share', async () => {
  test.skip(
    !process.env.ANDROID_E2E,
    'set ANDROID_E2E=1 with an emulator/phone connected and the APK installed',
  );
  test.setTimeout(180_000);

  const host = await launchApp(undefined, {
    SHARELITE_HOST_PUBLIC_IP: '10.0.2.2',
    SHARELITE_HOST_PORTS: '17880,17881,17882',
    SHARELITE_HOST_NO_UPNP: '1',
    SHARELITE_HOST_NO_FIREWALL: '1',
    SHARELITE_HOST_NO_TUNNEL: '1',
  });
  apps.push(host);
  await host.page.getByTestId('open-host').click();
  await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
  const inviteBox = host.page.getByTestId('invite');
  await expect(inviteBox).toHaveValue(/^sharelite:/, { timeout: 30_000 });
  const invite = await inviteBox.inputValue();

  const hostName = uniqueName('PC');
  await host.page.fill('input[name=host-username]', hostName);
  await host.page.getByRole('button', { name: 'Entrar na sala' }).click();
  await expectConnected(host.page);

  // The host shares a screen at 720p30 without audio.
  await host.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = host.page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Telas' }).click();
  await dialog.locator('.source').first().click();
  await dialog.getByLabel('720p').check();
  await dialog.getByLabel('30 fps').check();
  await dialog.locator('input[name=audio]').uncheck();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();

  // The phone opens the invite link with a name: it joins and, with a
  // single share in the room, starts watching right away.
  const phoneName = uniqueName('Celular');
  openLink(invite, phoneName);

  await expect(host.page.locator(`.participant[data-identity="${phoneName}"]`)).toBeVisible({
    timeout: 45_000,
  });

  // Frames are being decoded on the phone.
  await expect
    .poll(
      () => {
        const s = phoneStats();
        const last = s.at(-1);
        return last &&
          s.length >= 2 &&
          last.width > 0 &&
          last.framesDecoded > (s.at(-2)?.framesDecoded ?? 0)
          ? last
          : null;
      },
      { timeout: 60_000, intervals: [2000] },
    )
    .not.toBeNull();
  const last = phoneStats().at(-1)!;
  console.log('phone stats', last);
  if (process.env.SCREENSHOT_DIR) {
    writeFileSync(
      join(process.env.SCREENSHOT_DIR, 'android-player.png'),
      execFileSync(existsSync(adbPath) ? adbPath : 'adb', ['exec-out', 'screencap', '-p']),
    );
  }
  expect(last.codec.toLowerCase()).toMatch(/h264|vp8/);

  // Watch-only: the server sees no tracks from the phone, and it may not publish.
  const phone = await host.page.evaluate((name) => {
    const p = (window as unknown as DebugWindow).__sharelite.room.remoteParticipants.get(name);
    return p ? { tracks: p.trackPublications.size, canPublish: p.permissions?.canPublish } : null;
  }, phoneName);
  expect(phone).toEqual({ tracks: 0, canPublish: false });

  // Turn the server off before closing (closing with it on waits for LiveKit).
  adb('shell', 'am', 'force-stop', PACKAGE);
  await host.page.getByRole('button', { name: 'Sair' }).click();
  await host.page.getByRole('button', { name: 'Desligar servidor' }).click();
  await expect(host.page.getByRole('button', { name: 'Ligar servidor' })).toBeVisible({
    timeout: 15_000,
  });
});

function loginOutcomes(): string[] {
  return adb('logcat', '-d', '-s', 'ReactNativeJS:V')
    .split('\n')
    .map((line) => /\[sharelite-login\] (\S+)/.exec(line)?.[1])
    .filter((x): x is string => Boolean(x));
}

function openLink(invite: string, name: string): void {
  adb('shell', 'am', 'force-stop', PACKAGE);
  adb('logcat', '-c');
  adb(
    'shell',
    `am start -W -a android.intent.action.VIEW -d '${invite}?name=${encodeURIComponent(name)}' ${PACKAGE}`,
  );
}

test('the Android app refuses an invite with another certificate (pinning)', async () => {
  test.skip(
    !process.env.ANDROID_E2E,
    'set ANDROID_E2E=1 with an emulator/phone connected and the APK installed',
  );
  test.setTimeout(120_000);

  const host = await launchApp(undefined, {
    SHARELITE_HOST_PUBLIC_IP: '10.0.2.2',
    SHARELITE_HOST_PORTS: '17880,17881,17882',
    SHARELITE_HOST_NO_UPNP: '1',
    SHARELITE_HOST_NO_FIREWALL: '1',
    SHARELITE_HOST_NO_TUNNEL: '1',
  });
  apps.push(host);
  await host.page.getByTestId('open-host').click();
  await host.page.getByRole('button', { name: 'Ligar servidor' }).click();
  await expect(host.page.getByTestId('invite')).toHaveValue(/^sharelite:/, { timeout: 30_000 });
  const real = decodeInvite(await host.page.getByTestId('invite').inputValue())!;

  // Same address and key, another certificate: a man in the middle.
  const flipped = real.fingerprint.replace(/^../, real.fingerprint.startsWith('AA') ? 'BB' : 'AA');
  openLink(encodeInvite({ ...real, fingerprint: flipped }), uniqueName('Desconfiado'));
  await expect.poll(loginOutcomes, { timeout: 30_000 }).toEqual(['certificate_mismatch']);

  // The real invite works.
  openLink(encodeInvite(real), uniqueName('Celular'));
  await expect.poll(loginOutcomes, { timeout: 30_000 }).toEqual(['ok']);

  adb('shell', 'am', 'force-stop', PACKAGE);
  await host.page.getByRole('button', { name: 'Desligar servidor' }).click();
  await expect(host.page.getByRole('button', { name: 'Ligar servidor' })).toBeVisible({
    timeout: 15_000,
  });
});

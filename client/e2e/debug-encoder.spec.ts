// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-encoder
import { test, type Page } from '@playwright/test';
import { openBeacon } from './beacon';
import { expectConnected, launchApp, login, uniqueName, type DebugWindow } from './helpers';

async function shareSource(page: Page, tab: string, name: string | null, res: string, fps: string) {
  await page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: tab }).click();
  await (name ? dialog.locator(`.source[data-source-name="${name}"]`) : dialog.locator('.source').first()).click();
  await dialog.getByLabel(res).check();
  await dialog.getByLabel(fps).check();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await page.getByTestId('own-share').waitFor();
}

test('encoder diagnostics', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  test.setTimeout(120_000);
  const alice = await launchApp(undefined, process.env.SL_EXTRA_SWITCHES ? { SHARELITE_CHROMIUM_FLAGS: process.env.SL_EXTRA_SWITCHES } : {});
  const bob = await launchApp();
  try {
    const name = uniqueName('Alice');
    await login(alice.page, name);
    await login(bob.page, uniqueName('Bob'));
    await expectConnected(alice.page);
    await expectConnected(bob.page);
    const which = process.env.SL_SOURCE ?? 'screen';
    if (which === 'beacon') {
      await openBeacon(alice.app, 'SL-Diag');
      await shareSource(alice.page, 'Janelas', 'SL-Diag', '1080p', '60 fps');
    } else {
      await shareSource(alice.page, 'Telas', null, '1080p', '60 fps');
    }
    await bob.page.locator(`.participant[data-identity="${name}"] .badge.watch`).click();
    for (let i = 0; i < 12; i++) {
      await alice.page.waitForTimeout(1000);
      const s = await alice.page.evaluate(async () => {
        const room = (window as unknown as DebugWindow).__sharelite.room;
        const track = room.localParticipant.getTrackPublication('screen_share' as never)?.videoTrack;
        const report = await track?.getRTCStatsReport();
        const out: Record<string, unknown>[] = [];
        let bwe: unknown;
        report?.forEach((x: Record<string, unknown>) => {
          if (x.type === 'outbound-rtp' && x.kind === 'video') out.push(x);
          if (x.type === 'candidate-pair' && x.nominated) bwe = x.availableOutgoingBitrate;
        });
        return out.map((o) => ({
          impl: o.encoderImplementation,
          hw: o.powerEfficientEncoder,
          w: o.frameWidth,
          h: o.frameHeight,
          fps: o.framesPerSecond,
          lim: o.qualityLimitationReason,
          kbps: Math.round(((o.targetBitrate as number) ?? 0) / 1000),
          bwe: Math.round(((bwe as number) ?? 0) / 1000),
        }));
      });
      console.log(`t=${i + 1}s`, JSON.stringify(s));
    }
  } finally {
    await alice.app.close();
    await bob.app.close();
  }
});

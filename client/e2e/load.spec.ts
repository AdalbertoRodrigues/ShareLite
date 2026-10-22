// Server load check: 1 sharer at 1080p60 + 4 viewers, sampling `docker stats`
// of the dev stack. Run with: SL_LOAD=1 npx playwright test load
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { openBeacon } from './beacon';
import { expectConnected, launchApp, login, stackIsUp, uniqueName, type AppHandle } from './helpers';

function dockerStats(): Record<string, { memMiB: number; cpu: number }> {
  const out = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}};{{.MemUsage}};{{.CPUPerc}}']).toString();
  const result: Record<string, { memMiB: number; cpu: number }> = {};
  for (const line of out.trim().split(/\r?\n/)) {
    const [name, mem, cpu] = line.split(';');
    if (!name?.startsWith('sharelite-dev')) continue;
    const m = /([\d.]+)\s*(KiB|MiB|GiB)/.exec(mem ?? '');
    const factor = m?.[2] === 'GiB' ? 1024 : m?.[2] === 'KiB' ? 1 / 1024 : 1;
    result[name.replace(/^sharelite-dev-|-1$/g, '')] = { memMiB: Number(m?.[1] ?? 0) * factor, cpu: Number.parseFloat(cpu ?? '0') };
  }
  return result;
}

test('one 1080p60 share with four viewers', async () => {
  test.skip(!process.env.SL_LOAD || !(await stackIsUp()), 'set SL_LOAD=1 and start the dev stack');
  test.setTimeout(180_000);
  const apps: AppHandle[] = [];
  try {
    for (let i = 0; i < 5; i++) apps.push(await launchApp());
    const [sharer, ...viewers] = apps as [AppHandle, ...AppHandle[]];
    const name = uniqueName('Host');
    await login(sharer.page, name);
    for (const [i, v] of viewers.entries()) await login(v.page, uniqueName(`V${i}`));
    for (const a of apps) await expectConnected(a.page);

    const beacon = `SL-Load-${name.slice(-4)}`;
    await openBeacon(sharer.app, beacon, { width: 1920, height: 1080 });
    await sharer.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
    const dialog = sharer.page.getByRole('dialog');
    await dialog.locator(`.source[data-source-name="${beacon}"]`).click();
    await dialog.getByLabel('1080p').check();
    await dialog.getByLabel('60 fps').check();
    await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();

    for (const v of viewers) {
      await v.page.locator(`.participant[data-identity="${name}"] .badge.watch`).click({ timeout: 15_000 });
      const video = v.page.locator(`.viewer[data-identity="${name}"] video`);
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
    }

    await sharer.page.waitForTimeout(5000);
    const samples: ReturnType<typeof dockerStats>[] = [];
    for (let i = 0; i < 10; i++) {
      samples.push(dockerStats());
      await sharer.page.waitForTimeout(2000);
    }
    const lk = samples.map((s) => s.livekit!);
    const total = samples.map((s) => Object.values(s).reduce((acc, x) => acc + x.memMiB, 0));
    const summary = {
      livekitCpuPctOfOneCore: { avg: lk.reduce((a, x) => a + x.cpu, 0) / lk.length, max: Math.max(...lk.map((x) => x.cpu)) },
      livekitMemMiB: Math.max(...lk.map((x) => x.memMiB)),
      totalStackMemMiB: Math.max(...total),
      last: samples.at(-1),
    };
    console.log('[load]', JSON.stringify(summary));
    expect(summary.totalStackMemMiB).toBeLessThan(500);
  } finally {
    for (const a of apps) await a.app.close();
  }
});

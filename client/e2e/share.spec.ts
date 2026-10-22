import { expect, test, type Page } from '@playwright/test';
import { measureLatency, median, openBeacon } from './beacon';
import { expectConnected, launchApp, login, stackIsUp, uniqueName, type AppHandle, type DebugWindow } from './helpers';

const open: AppHandle[] = [];

test.beforeAll(async () => {
  test.skip(!(await stackIsUp()), 'dev stack is not running (docker compose -f server/docker-compose.dev.yml up -d)');
});

test.afterEach(async () => {
  while (open.length) await open.pop()?.app.close();
});

interface PickOptions {
  tab: 'Janelas' | 'Telas';
  sourceName?: string;
  resolution: '720p' | '1080p';
  fps: 30 | 60;
  content?: 'Jogo/vídeo' | 'Texto/código';
}

async function share(page: Page, o: PickOptions): Promise<void> {
  await page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: o.tab }).click();
  const source = o.sourceName
    ? dialog.locator(`.source[data-source-name="${o.sourceName}"]`)
    : dialog.locator('.source').first();
  await source.click({ timeout: 15_000 });
  await dialog.getByLabel(o.resolution).check();
  await dialog.getByLabel(`${o.fps} fps`).check();
  await dialog.getByLabel(o.content ?? 'Jogo/vídeo').check();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(page.getByTestId('own-share')).toBeVisible({ timeout: 15_000 });
}

/** Publications of the local participant, as [source, kind] pairs. */
function localPublications(page: Page) {
  return page.evaluate(() => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    return [...room.localParticipant.trackPublications.values()].map((p) => [p.source, p.kind]);
  });
}

/** Inbound video stats for the share of `identity`, sampled over ~2 s. */
function inboundVideoStats(page: Page, identity: string) {
  return page.evaluate(async (identity) => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    const pub = room.remoteParticipants.get(identity)?.getTrackPublication('screen_share' as never);
    const track = pub?.videoTrack;
    if (!track) throw new Error('no subscribed track');
    const read = async () => {
      const report = await track.getRTCStatsReport();
      let rtp: Record<string, unknown> | undefined;
      const codecs = new Map<string, string>();
      report?.forEach((s: Record<string, unknown>) => {
        if (s.type === 'inbound-rtp' && s.kind === 'video') rtp = s;
        if (s.type === 'codec') codecs.set(s.id as string, s.mimeType as string);
      });
      return { rtp: rtp!, codec: codecs.get(rtp?.codecId as string) };
    };
    const a = await read();
    await new Promise((r) => setTimeout(r, 2000));
    const b = await read();
    const dt = ((b.rtp.timestamp as number) - (a.rtp.timestamp as number)) / 1000;
    return {
      codec: b.codec,
      width: b.rtp.frameWidth as number,
      height: b.rtp.frameHeight as number,
      fps: ((b.rtp.framesDecoded as number) - (a.rtp.framesDecoded as number)) / dt,
      mbps: (((b.rtp.bytesReceived as number) - (a.rtp.bytesReceived as number)) * 8) / 1e6 / dt,
      decoder: b.rtp.decoderImplementation as string | undefined,
    };
  }, identity);
}

function outboundVideoStats(page: Page) {
  return page.evaluate(async () => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    const track = room.localParticipant.getTrackPublication('screen_share' as never)?.videoTrack;
    const report = await track?.getRTCStatsReport();
    let out: Record<string, unknown> | undefined;
    report?.forEach((s: Record<string, unknown>) => {
      if (s.type === 'outbound-rtp' && s.kind === 'video') out = s;
    });
    return {
      encoder: out?.encoderImplementation as string | undefined,
      powerEfficient: out?.powerEfficientEncoder as boolean | undefined,
      limitation: out?.qualityLimitationReason as string | undefined,
    };
  });
}

test('a window is shared at 1080p60 over H.264 with low glass-to-glass latency', async () => {
  const alice = await launchApp();
  const bob = await launchApp();
  open.push(alice, bob);
  const aliceName = uniqueName('Alice');
  const beacon = `SL-Beacon-${aliceName.slice(-4)}`;

  await login(alice.page, aliceName);
  await login(bob.page, uniqueName('Bob'));
  await expectConnected(alice.page);
  await expectConnected(bob.page);

  // A 1080p window that changes every frame (needs a display of at least 1920x1080 at 100%).
  const display = await alice.app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { w: d.workAreaSize.width * d.scaleFactor, h: d.workAreaSize.height * d.scaleFactor, scale: d.scaleFactor };
  });
  const full = display.w >= 1920 && display.h >= 1080;
  const size = full ? { width: Math.round(1920 / display.scale), height: Math.round(1080 / display.scale) } : undefined;
  await openBeacon(alice.app, beacon, size);
  await share(alice.page, { tab: 'Janelas', sourceName: beacon, resolution: '1080p', fps: 60 });

  // Only a screen share video is published: no audio, no microphone, no camera.
  expect(await localPublications(alice.page)).toEqual([['screen_share', 'video']]);

  // Bob sees the share and opens it.
  const watch = bob.page.locator(`.participant[data-identity="${aliceName}"] .badge.watch`);
  await expect(watch).toBeVisible({ timeout: 15_000 });
  await watch.click();
  const video = bob.page.locator(`.viewer[data-identity="${aliceName}"] video`);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
  await bob.page.waitForTimeout(3000); // let the encoder ramp up

  const stats = await inboundVideoStats(bob.page, aliceName);
  const sender = await outboundVideoStats(alice.page);
  const latencies = await measureLatency(bob.page, aliceName);
  const latency = median(latencies);
  console.log('[share e2e]', JSON.stringify({ stats, sender, latencyMedianMs: latency, latencies }));

  expect(stats.codec?.toLowerCase()).toBe('video/h264');
  expect(stats.fps).toBeGreaterThan(50);
  if (full) {
    expect(stats.width).toBe(1920);
    expect(stats.height).toBe(1080);
  }
  expect(latency).toBeLessThan(300);
  if (process.env.SL_EXPECT_HW) expect(sender.powerEfficient).toBe(true);

  // Stats overlay renders numbers.
  await bob.page.getByRole('button', { name: 'Estatísticas' }).click();
  await expect(bob.page.locator('[data-stat="fps"]').first()).not.toHaveText('–', { timeout: 5000 });

  // Alice stops: Bob's viewer closes by itself.
  await alice.page.getByRole('button', { name: 'Parar de compartilhar' }).click();
  await expect(bob.page.locator(`.viewer[data-identity="${aliceName}"]`)).toHaveCount(0, { timeout: 15_000 });
  expect(await localPublications(alice.page)).toEqual([]);
});

test('a full screen is shared at 1080p with the right bitrate cap', async () => {
  const alice = await launchApp();
  const bob = await launchApp();
  open.push(alice, bob);
  const aliceName = uniqueName('Alice');
  await login(alice.page, aliceName);
  await login(bob.page, uniqueName('Bob'));
  await expectConnected(alice.page);
  await expectConnected(bob.page);

  await share(alice.page, { tab: 'Telas', resolution: '1080p', fps: 30, content: 'Texto/código' });

  const encodings = await alice.page.evaluate(async () => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    const track = room.localParticipant.getTrackPublication('screen_share' as never)?.videoTrack;
    const params = track?.sender?.getParameters();
    return {
      encodings: params?.encodings.map((e) => ({ maxBitrate: e.maxBitrate, maxFramerate: e.maxFramerate })),
      degradation: (params as { degradationPreference?: string } | undefined)?.degradationPreference,
      contentHint: track?.mediaStreamTrack.contentHint,
      settings: track?.mediaStreamTrack.getSettings(),
    };
  });
  console.log('[screen e2e]', JSON.stringify(encodings));
  expect(encodings.encodings).toEqual([{ maxBitrate: 4_500_000, maxFramerate: 30 }]);
  expect(encodings.contentHint).toBe('detail');
  expect(encodings.settings?.width).toBeLessThanOrEqual(1920);
  expect(encodings.settings?.height).toBeLessThanOrEqual(1080);

  const watch = bob.page.locator(`.participant[data-identity="${aliceName}"] .badge.watch`);
  await watch.click({ timeout: 15_000 });
  const video = bob.page.locator(`.viewer[data-identity="${aliceName}"] video`);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
  const size = await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight]);
  console.log('[screen e2e] received', size);
  expect(Math.max(...size)).toBeGreaterThanOrEqual(1280);
});

test('two people share at the same time and a third watches both', async () => {
  const [a, b, c] = [await launchApp(), await launchApp(), await launchApp()];
  open.push(a, b, c);
  const [aName, bName] = [uniqueName('Ana'), uniqueName('Beto')];
  await login(a.page, aName);
  await login(b.page, bName);
  await login(c.page, uniqueName('Caio'));
  for (const h of [a, b, c]) await expectConnected(h.page);

  await openBeacon(a.app, `SL-A-${aName.slice(-4)}`);
  await openBeacon(b.app, `SL-B-${bName.slice(-4)}`);
  await share(a.page, { tab: 'Janelas', sourceName: `SL-A-${aName.slice(-4)}`, resolution: '720p', fps: 30 });
  await share(b.page, { tab: 'Janelas', sourceName: `SL-B-${bName.slice(-4)}`, resolution: '720p', fps: 60 });

  for (const name of [aName, bName]) {
    await c.page.locator(`.participant[data-identity="${name}"] .badge.watch`).click({ timeout: 15_000 });
  }
  for (const name of [aName, bName]) {
    const video = c.page.locator(`.viewer[data-identity="${name}"] video`);
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 20_000 }).toBeGreaterThan(0);
  }
  await expect(c.page.locator('.viewer')).toHaveCount(2);
});

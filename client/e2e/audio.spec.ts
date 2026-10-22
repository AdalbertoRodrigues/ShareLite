// End-to-end audio: real per-process capture (native addon in the app's audio
// worker) -> LiveKit -> another app instance, plus "never a microphone".
import { expect, test, type Page } from '@playwright/test';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { expectConnected, launchApp, login, stackIsUp, uniqueName, type AppHandle, type DebugWindow } from './helpers';
import { receivedToneLevels, removeFakeDiscord, startToneApp, type ToneApp } from './tones';

const F_APP = 883; // the "game/YouTube" app
const F_DISCORD = 661; // fake Discord.exe: friends talking in a call
const PRESENT = 0.004;
const ABSENT = 0.0015;

// Dev stack credentials (not secret, see server/docker-compose.dev.yml).
const roomService = new RoomServiceClient('http://127.0.0.1:7880', 'devkey', 'dev-secret-not-secret-0123456789abcdef');

const apps: AppHandle[] = [];
const tones: ToneApp[] = [];

test.beforeAll(async () => {
  test.skip(!(await stackIsUp()), 'dev stack is not running (docker compose -f server/docker-compose.dev.yml up -d)');
});

test.afterEach(async () => {
  while (apps.length) await apps.pop()?.app.close();
  while (tones.length) tones.pop()?.kill();
});

test.afterAll(() => removeFakeDiscord());

async function shareWithAudio(page: Page, tab: 'Janelas' | 'Telas', sourceName?: string): Promise<void> {
  await page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: tab }).click();
  await (sourceName ? dialog.locator(`.source[data-source-name="${sourceName}"]`) : dialog.locator('.source').first()).click({
    timeout: 15_000,
  });
  const audio = dialog.locator('input[name=audio]');
  await expect(audio).toBeEnabled();
  await audio.check();
  await dialog.getByLabel('720p').check();
  await dialog.getByLabel('30 fps').check();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(page.getByTestId('own-share')).toBeVisible({ timeout: 15_000 });
}

async function watchMuted(viewer: Page, identity: string): Promise<void> {
  const badge = viewer.locator(`.participant[data-identity="${identity}"] .badge.watch`);
  await expect(badge).toHaveText(/🔊/, { timeout: 20_000 });
  await badge.click();
  const viewerEl = viewer.locator(`.viewer[data-identity="${identity}"]`);
  // Mute local playback so this (same machine) instance does not feed audio back.
  await viewerEl.hover();
  await viewerEl.getByRole('button', { name: 'Silenciar' }).click();
}

/** Track sources as the SERVER sees them, for every participant in the room. */
async function serverSources(): Promise<string[]> {
  const participants = await roomService.listParticipants('main');
  return participants.flatMap((p) => p.tracks.map((t) => TrackSource[t.source]!));
}

test('window share sends only that application\'s audio (not Discord)', async () => {
  tones.push(await startToneApp(F_APP), await startToneApp(F_DISCORD, 'Discord.exe'));
  const alice = await launchApp();
  const bob = await launchApp();
  apps.push(alice, bob);
  const aliceName = uniqueName('Alice');
  await login(alice.page, aliceName);
  await login(bob.page, uniqueName('Bob'));
  await expectConnected(alice.page);
  await expectConnected(bob.page);

  await shareWithAudio(alice.page, 'Janelas', `sl-tone-${F_APP}`);
  await expect(alice.page.getByTestId('audio-included')).toContainText('electron', { timeout: 10_000 });

  const published = () =>
    alice.page.evaluate(() =>
      [...(window as unknown as DebugWindow).__sharelite.room.localParticipant.trackPublications.values()]
        .map((p) => `${p.source}/${p.kind}`)
        .sort(),
    );
  await expect.poll(published, { timeout: 10_000 }).toEqual(['screen_share/video', 'screen_share_audio/audio']);

  // Opus for music: stereo, 128 kbps cap, no DTX.
  const opus = await alice.page.evaluate(() => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    const sender = room.localParticipant.getTrackPublication('screen_share_audio' as never)?.track?.sender;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sdp: string = (room as any).engine.pcManager.publisher.pc.localDescription.sdp;
    const pt = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp)?.[1];
    return {
      maxBitrate: sender?.getParameters().encodings[0]?.maxBitrate,
      fmtp: new RegExp(`a=fmtp:${pt} (.*)`).exec(sdp)?.[1] ?? '',
    };
  });
  console.log('[audio e2e] opus', opus);
  expect(opus.maxBitrate).toBe(128_000);
  expect(opus.fmtp).toContain('stereo=1');
  expect(opus.fmtp).not.toContain('usedtx=1');

  await watchMuted(bob.page, aliceName);
  const levels = await receivedToneLevels(bob.page, aliceName, [F_APP, F_DISCORD]);
  console.log('[audio e2e] window', levels);
  expect(levels[F_APP]).toBeGreaterThan(PRESENT);
  expect(levels[F_DISCORD]).toBeLessThan(ABSENT);

  const sources = await serverSources();
  expect(sources).not.toContain('MICROPHONE');
  expect(sources).toContain('SCREEN_SHARE_AUDIO');
});

test('full screen share sends the app audio but never Discord\'s, and shows what is excluded', async () => {
  tones.push(await startToneApp(F_APP), await startToneApp(F_DISCORD, 'Discord.exe'));
  const alice = await launchApp();
  const bob = await launchApp();
  apps.push(alice, bob);
  const aliceName = uniqueName('Alice');
  await login(alice.page, aliceName);
  await login(bob.page, uniqueName('Bob'));
  await expectConnected(alice.page);
  await expectConnected(bob.page);

  await shareWithAudio(alice.page, 'Telas');
  await expect(alice.page.getByTestId('audio-excluded')).toContainText('Discord', { timeout: 10_000 });
  await expect(alice.page.getByTestId('audio-included')).toContainText('electron', { timeout: 10_000 });
  await expect(alice.page.getByTestId('audio-included')).not.toContainText('Discord');

  await watchMuted(bob.page, aliceName);
  const levels = await receivedToneLevels(bob.page, aliceName, [F_APP, F_DISCORD]);
  console.log('[audio e2e] screen', levels);
  expect(levels[F_APP]).toBeGreaterThan(PRESENT);
  expect(levels[F_DISCORD]).toBeLessThan(ABSENT);

  // Discord restarts during the share: still excluded.
  tones.find((t) => t.title === `sl-tone-${F_DISCORD}`)?.kill();
  tones.push(await startToneApp(F_DISCORD, 'Discord.exe'));
  await bob.page.waitForTimeout(1500);
  const after = await receivedToneLevels(bob.page, aliceName, [F_APP, F_DISCORD]);
  console.log('[audio e2e] screen after Discord restart', after);
  expect(after[F_APP]).toBeGreaterThan(PRESENT);
  expect(after[F_DISCORD]).toBeLessThan(ABSENT);

  expect(await serverSources()).not.toContain('MICROPHONE');
});

test('on Windows without process loopback, sharing works without audio and the UI says why', async () => {
  const alice = await launchApp(undefined, { SHARELITE_SIMULATE_OLD_WINDOWS: '1' });
  apps.push(alice);
  await login(alice.page, uniqueName('Old'));
  await expectConnected(alice.page);
  await alice.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  const dialog = alice.page.getByRole('dialog');
  await expect(dialog.locator('input[name=audio]')).toBeDisabled();
  await expect(dialog.getByText('não suporta captura de áudio')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Telas' }).click();
  await dialog.locator('.source').first().click();
  await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
  await expect(alice.page.getByTestId('audio-status')).toHaveText('Sem áudio');
  const published = await alice.page.evaluate(() =>
    [...(window as unknown as DebugWindow).__sharelite.room.localParticipant.trackPublications.values()].map((p) => p.source),
  );
  expect(published).toEqual(['screen_share']);
});

test('no microphone: getUserMedia is denied and the server rejects a microphone track', async () => {
  const alice = await launchApp();
  apps.push(alice);
  await login(alice.page, uniqueName('Mic'));
  await expectConnected(alice.page);

  const gum = await alice.page.evaluate(async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      return 'granted';
    } catch (e) {
      return (e as Error).name;
    }
  });
  expect(gum).toBe('NotAllowedError');

  // Bypass the client-side guard on purpose: the token must stop it.
  const attempt = await alice.page.evaluate(async () => {
    const room = (window as unknown as DebugWindow).__sharelite.room;
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    ctx.createOscillator().connect(dest);
    const track = dest.stream.getAudioTracks()[0]!;
    try {
      await room.localParticipant.publishTrack(track, { source: 'microphone' as never });
      return 'published';
    } catch (e) {
      return `rejected: ${(e as Error).message}`;
    } finally {
      track.stop();
      await ctx.close();
    }
  });
  console.log('[audio e2e] microphone attempt', attempt);
  expect(attempt).toMatch(/^rejected/);
  expect(await serverSources()).not.toContain('MICROPHONE');
});

// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-sdp
import { test } from '@playwright/test';
import { expectConnected, launchApp, login, uniqueName } from './helpers';

test('publisher SDP diagnostics', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  const a = await launchApp();
  try {
    await login(a.page, uniqueName('Diag'));
    await expectConnected(a.page);
    await a.page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
    const dialog = a.page.getByRole('dialog');
    await dialog.getByRole('tab', { name: 'Telas' }).click();
    await dialog.locator('.source').first().click();
    await dialog.getByRole('button', { name: 'Compartilhar', exact: true }).click();
    await a.page.getByTestId('own-share').waitFor();
    await a.page.waitForTimeout(1500);
    const info = await a.page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const room = (window as any).__sharelite.room;
      const pc: RTCPeerConnection | undefined = room.engine?.pcManager?.publisher?.pc;
      const lines = (sdp?: string) => (sdp ?? '').split('\r\n').filter((l) => /^m=video|a=rtpmap:\d+ (H264|VP8)|a=fmtp/.test(l));
      return {
        answer: lines(pc?.remoteDescription?.sdp),
        senders: pc?.getSenders().map((s) => s.track?.kind + ' ' + JSON.stringify(s.getParameters().codecs?.[0])),
      };
    });
    console.log('SDP', JSON.stringify(info, null, 1));
  } finally {
    await a.app.close();
  }
});

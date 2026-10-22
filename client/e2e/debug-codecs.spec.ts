// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-codecs
// Loops a captured screen through two local RTCPeerConnections once per codec
// profile and reports which encoder implementation Chromium picks.
import { test } from '@playwright/test';
import { launchApp } from './helpers';

test('encoder implementation per codec profile', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  test.setTimeout(180_000);
  const extra = process.env.SL_ELECTRON_ARGS ? process.env.SL_ELECTRON_ARGS.split(' ') : [];
  const a = await launchApp(undefined, {}, extra);
  try {
    const results = await a.page.evaluate(async () => {
      const sources = await window.sharelite.listSources();
      await window.sharelite.selectSource(sources.find((s) => s.kind === 'screen')!.id);
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 60 } },
        audio: false,
      });
      const track = stream.getVideoTracks()[0]!;
      const all = RTCRtpSender.getCapabilities('video')!.codecs;
      const candidates = all.filter((c) => !/rtx|red|ulpfec/i.test(c.mimeType) && !/packetization-mode=0/.test(c.sdpFmtpLine ?? ''));
      const out: string[] = [];
      for (const codec of candidates) {
        const pc1 = new RTCPeerConnection();
        const pc2 = new RTCPeerConnection();
        pc1.onicecandidate = (e) => e.candidate && void pc2.addIceCandidate(e.candidate);
        pc2.onicecandidate = (e) => e.candidate && void pc1.addIceCandidate(e.candidate);
        const tr = pc1.addTransceiver(track, { direction: 'sendonly', sendEncodings: [{ maxBitrate: 7_000_000 }] });
        const rtx = all.filter((c) => /rtx/i.test(c.mimeType));
        tr.setCodecPreferences([codec, ...rtx]);
        await pc1.setLocalDescription();
        await pc2.setRemoteDescription(pc1.localDescription!);
        await pc2.setLocalDescription();
        await pc1.setRemoteDescription(pc2.localDescription!);
        await new Promise((r) => setTimeout(r, 4000));
        let impl = '?';
        let size = '';
        (await pc1.getStats()).forEach((s) => {
          if (s.type === 'outbound-rtp') {
            impl = `${s.encoderImplementation} hw=${s.powerEfficientEncoder}`;
            size = `${s.frameWidth}x${s.frameHeight}@${s.framesPerSecond}`;
          }
        });
        out.push(`${codec.mimeType} ${codec.sdpFmtpLine ?? ''} => ${impl} ${size}`);
        pc1.close();
        pc2.close();
      }
      track.stop();
      return out;
    });
    for (const r of results) console.log('CODEC', r);
  } finally {
    await a.app.close();
  }
});

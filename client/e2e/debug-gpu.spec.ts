// Diagnostic: SHARELITE_DEBUG_E2E=1 npx playwright test debug-gpu
import { test } from '@playwright/test';
import { launchApp } from './helpers';

test('GPU video encode diagnostics', async () => {
  test.skip(!process.env.SHARELITE_DEBUG_E2E, 'diagnostic only');
  const a = await launchApp();
  try {
    const info = await a.app.evaluate(async ({ app }) => {
      const gpu = (await app.getGPUInfo('complete')) as Record<string, unknown>;
      const aux = gpu.auxAttributes as Record<string, unknown> | undefined;
      return {
        keys: Object.keys(gpu),
        auxKeys: aux ? Object.keys(aux) : null,
        encode: gpu.videoEncodeAcceleratorSupportedProfile ?? aux?.videoEncodeAcceleratorSupportedProfile ?? null,
        workarounds: gpu.driverBugWorkarounds ?? aux?.driverBugWorkarounds ?? null,
        switches: process.argv,
      };
    });
    console.log('GPU', JSON.stringify(info, null, 1));
    const caps = await a.page.evaluate(() => RTCRtpSender.getCapabilities('video')?.codecs.map((c) => `${c.mimeType} ${c.sdpFmtpLine ?? ''}`));
    console.log('CAPS', JSON.stringify(caps, null, 1));
  } finally {
    await a.app.close();
  }
});

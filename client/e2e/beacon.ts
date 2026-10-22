import type { ElectronApplication, Page } from '@playwright/test';

/**
 * A "latency beacon": a frameless window that paints Date.now() & 0xffff as
 * a 4x4 grid of black/white blocks on every animation frame. A viewer decodes
 * the blocks from the received video and compares with its own clock (both
 * apps run on the same machine), which gives the glass-to-glass latency.
 */
const BEACON_HTML = (title: string) => `<!doctype html><html><head><title>${title}</title></head>
<body style="margin:0;background:#000;overflow:hidden">
<canvas id="c" width="640" height="360" style="display:block;width:100vw;height:100vh"></canvas>
<script>
const ctx = document.getElementById('c').getContext('2d');
function frame() {
  const t = Date.now() & 0xffff;
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = (t >> i) & 1 ? '#fff' : '#000';
    ctx.fillRect((i % 4) * 160, Math.floor(i / 4) * 90, 160, 90);
  }
  requestAnimationFrame(frame);
}
frame();
</script></body></html>`;

export async function openBeacon(
  app: ElectronApplication,
  title: string,
  size: { width: number; height: number } = { width: 640, height: 360 },
): Promise<void> {
  await app.evaluate(
    async ({ BrowserWindow }, { title, html, size }) => {
      const win = new BrowserWindow({
        width: size.width,
        height: size.height,
        useContentSize: true,
        frame: false,
        resizable: false,
        title,
        webPreferences: { backgroundThrottling: false },
      });
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      win.setTitle(title);
    },
    { title, html: BEACON_HTML(title), size },
  );
}

/** Decodes the beacon from the viewer's <video> a number of times; returns latencies in ms. */
export async function measureLatency(page: Page, identity: string, samples = 40): Promise<number[]> {
  return page.evaluate(
    async ({ identity, samples }) => {
      const video = document.querySelector<HTMLVideoElement>(`.viewer[data-identity="${identity}"] video`);
      if (!video) throw new Error('viewer not found');
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const out: number[] = [];
      for (let n = 0; n < samples; n++) {
        await new Promise<void>((resolve) =>
          (video as HTMLVideoElement & { requestVideoFrameCallback(cb: () => void): void }).requestVideoFrameCallback(() =>
            resolve(),
          ),
        );
        const now = Date.now() & 0xffff;
        const w = video.videoWidth;
        const h = video.videoHeight;
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        let value = 0;
        for (let i = 0; i < 16; i++) {
          const x = Math.floor((((i % 4) + 0.5) / 4) * w);
          const y = Math.floor(((Math.floor(i / 4) + 0.5) / 4) * h);
          const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
          if ((r! + g! + b!) / 3 > 128) value |= 1 << i;
        }
        out.push((now - value + 0x10000) & 0xffff);
        await new Promise((r) => setTimeout(r, 50));
      }
      return out;
    },
    { identity, samples },
  );
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? NaN;
}

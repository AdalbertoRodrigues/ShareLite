// Electron app that plays a quiet sine tone (WebAudio, rendered by Chromium's
// audio service in a CHILD process, like Discord or a browser) and prints
// {pid, hwnd} once ready. Usage: electron tone-app.cts <frequency>
const { app, BrowserWindow } = require('electron');

const freq = Number(process.argv[process.argv.length - 1]) || 883;
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 320,
    height: 120,
    title: `sl-tone-${freq}`,
    webPreferences: { backgroundThrottling: false },
  });
  const html =
    `<title>sl-tone-${freq}</title><body style="background:#123">tone ${freq} Hz<script>` +
    `const c=new AudioContext();const o=c.createOscillator();const g=c.createGain();` +
    `g.gain.value=0.05;o.frequency.value=${freq};o.connect(g).connect(c.destination);o.start();` +
    `</script></body>`;
  await win.loadURL(`data:text/html,${encodeURIComponent(html)}`);
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
  process.stdout.write(`${JSON.stringify({ ready: true, pid: process.pid, hwnd })}\n`);
});

app.on('window-all-closed', () => app.quit());

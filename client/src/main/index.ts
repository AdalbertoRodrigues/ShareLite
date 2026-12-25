import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, net, safeStorage, session, shell } from 'electron';
import { DEFAULT_EXCLUDED_PROCESSES, normalizeExcludedNames, type AudioStartRequest } from '../shared/audio';
import type { HostStatus } from '../shared/host';
import { decodeInvite, inviteServerUrl, looksLikeInvite } from '../shared/invite';
import { IPC, type ExcludedConfig, type LoginError, type LoginRequest, type LoginResult, type SavedLogin } from '../shared/ipc';
import { AudioService } from './audio';
import { requestToken } from '../shared/login';
import { CaptureBroker } from './capture';
import { HostService } from './host/hostService';
import { checkPin } from './host/pinning';
import { isPermissionAllowed, isPermissionCheckAllowed, type PermissionDetails } from './permissions';
import { Settings } from './settings';

// End-to-end tests run several isolated instances, each with its own profile.
if (process.env.SHARELITE_USER_DATA) {
  app.setPath('userData', process.env.SHARELITE_USER_DATA);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let settings: Settings;
let audio: AudioService;
let host: HostService;
const capture = new CaptureBroker(() => mainWindow);

function livekitBinary(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'livekit', 'livekit-server.exe')
    : join(__dirname, '..', '..', 'vendor', 'livekit', 'livekit-server.exe');
}

function cloudflaredBinary(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'cloudflared', 'cloudflared.exe')
    : join(__dirname, '..', '..', 'vendor', 'cloudflared', 'cloudflared.exe');
}

function hardenSession(): void {
  const ses = session.defaultSession;
  const debug = Boolean(process.env.SHARELITE_DEBUG);
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const allowed = isPermissionAllowed(permission, details as PermissionDetails);
    if (debug) console.log('[permission request]', permission, JSON.stringify(details), allowed);
    callback(allowed);
  });
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) => {
    const allowed = isPermissionCheckAllowed(permission);
    if (debug) console.log('[permission check]', permission, JSON.stringify(details), allowed);
    return allowed;
  });
  ses.setDevicePermissionHandler(() => false);
  installCertificatePinning();
  capture.install(ses);
}

/**
 * Servers joined with an invite code (self-hosted with "Hospedar") use a
 * self-signed certificate: accept exactly the pinned one for that host and
 * reject any other. Everything else keeps Chromium's normal verification.
 * Chromium caches these decisions (re-installing the proc does not clear
 * them), so logins first check the pin outside Chromium: see
 * verifyPinnedServer().
 */
function installCertificatePinning(): void {
  session.defaultSession.setCertificateVerifyProc((request, callback) => {
    const pinned = settings.pinnedCertificate(request.hostname);
    if (!pinned) {
      callback(-3);
      return;
    }
    let seen = '';
    try {
      seen = new X509Certificate(request.certificate.data).fingerprint256;
    } catch {
      // unparsable: reject below
    }
    if (process.env.SHARELITE_DEBUG) console.log('[cert]', request.hostname, { pinned, seen });
    callback(seen === pinned ? 0 : -2);
  });
}

/**
 * Before talking to a self-hosted server, checks (outside Chromium) that it
 * presents the pinned certificate, and only then pins it. Returns an error
 * code for the login result, or null when the server can be used.
 */
async function verifyPinnedServer(serverUrl: string, fingerprint: string | undefined): Promise<LoginError | null> {
  if (!fingerprint) return null;
  const url = new URL(serverUrl);
  const result = await checkPin(url.hostname, Number(url.port) || 443, fingerprint);
  if (result === 'unreachable') return 'unreachable';
  if (result === 'mismatch') return 'certificate_mismatch';
  settings.pinCertificate(url.hostname, fingerprint);
  return null;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#14161a',
    title: 'ShareLite',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      // Keep rendering/decoding at full speed when the window is in the background.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // No in-app navigation or popups; external links open in the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

const fetchToken = (url: string, init: RequestInit) => net.fetch(url, init);

function registerIpc(): void {
  ipcMain.handle(IPC.getSavedLogin, (): SavedLogin => ({
    serverUrl: settings.serverUrl,
    username: settings.username,
    hasKey: settings.hasKey,
    remember: settings.remember,
    canStoreKey: settings.canStoreKey,
  }));

  ipcMain.handle(IPC.login, async (_event, req: LoginRequest): Promise<LoginResult> => {
    let serverUrl = String(req.serverUrl ?? '').trim();
    let typedKey = typeof req.key === 'string' ? req.key.trim() : '';
    let fingerprint: string | undefined;

    // An invite code carries the address, the key and the certificate to pin.
    if (looksLikeInvite(serverUrl)) {
      const invite = decodeInvite(serverUrl);
      if (!invite) return { ok: false, error: 'invalid_invite' };
      serverUrl = inviteServerUrl(invite);
      typedKey = invite.key;
      fingerprint = invite.fingerprint;
    } else if (/^https:\/\//i.test(serverUrl)) {
      // Saved self-hosted server (pinned earlier with an invite).
      try {
        fingerprint = settings.pinnedCertificate(new URL(serverUrl).hostname);
      } catch {
        // invalid URL: requestToken reports it
      }
    }
    const pinError = await verifyPinnedServer(serverUrl, fingerprint);
    if (pinError) return { ok: false, error: pinError };

    const key = typedKey || settings.readKey();
    if (!key) return { ok: false, error: 'missing_key' };

    const result = await requestToken(fetchToken, {
      serverUrl,
      username: String(req.username ?? ''),
      key,
      clientId: settings.clientId,
    });

    if (process.env.SHARELITE_DEBUG) console.log('[login]', serverUrl, result.ok ? 'ok' : `${result.error} ${result.detail ?? ''}`);
    if (result.ok) {
      settings.saveLogin(serverUrl, String(req.username).trim(), key, Boolean(req.remember));
    } else if (result.error === 'invalid_key' && !typedKey) {
      // The stored key was rotated on the server: drop it.
      settings.forgetKey();
    }
    return result;
  });

  ipcMain.handle(IPC.forgetLogin, () => settings.forgetKey());
  ipcMain.handle(IPC.listSources, () => capture.listSources());
  ipcMain.handle(IPC.selectSource, (_event, id: string) => capture.selectSource(id));

  ipcMain.handle(IPC.audioSupport, () => audio.getSupport());
  ipcMain.handle(IPC.audioStart, (event, req: AudioStartRequest) => {
    if (req?.mode !== 'window' && req?.mode !== 'screen') return { ok: false, error: 'invalid mode' };
    return audio.start({ mode: req.mode, sourceId: String(req.sourceId) }, event.sender);
  });
  ipcMain.handle(IPC.audioStop, () => audio.stop());
  const excludedConfig = (): ExcludedConfig => ({
    names: normalizeExcludedNames(settings.excludedProcesses ?? DEFAULT_EXCLUDED_PROCESSES),
    defaults: DEFAULT_EXCLUDED_PROCESSES,
  });
  ipcMain.handle(IPC.audioGetExcluded, excludedConfig);
  ipcMain.handle(IPC.audioSetExcluded, (_event, names: unknown) => {
    settings.excludedProcesses = Array.isArray(names) ? normalizeExcludedNames(names.map(String)) : undefined;
    return excludedConfig();
  });

  ipcMain.handle(IPC.hostStatus, (): HostStatus => host.getStatus());
  ipcMain.handle(IPC.hostStart, () => host.start());
  ipcMain.handle(IPC.hostStop, async () => {
    await host.stop();
    return host.getStatus();
  });
  ipcMain.handle(IPC.hostRotateKey, () => host.rotateKey());
  // This PC joins its own room through the local gateway.
  ipcMain.handle(IPC.hostJoin, async (_event, username: unknown): Promise<LoginResult> => {
    const local = host.localJoin();
    if (!local) return { ok: false, error: 'unreachable', detail: 'host not running' };
    const pinError = await verifyPinnedServer(local.serverUrl, local.fingerprint);
    if (pinError) return { ok: false, error: pinError };
    const name = String(username ?? '').trim();
    const result = await requestToken(fetchToken, { serverUrl: local.serverUrl, username: name, key: local.key, clientId: settings.clientId });
    if (result.ok) settings.saveUsername(name);
    return result;
  });
}

void app.whenReady().then(() => {
  settings = new Settings(join(app.getPath('userData'), 'settings.json'), safeStorage);
  audio = new AudioService(settings);
  host = new HostService({
    dataDir: app.getPath('userData'),
    livekitBinary: livekitBinary(),
    cloudflaredBinary: cloudflaredBinary(),
    webDir: join(__dirname, '../renderer'),
    cipher: safeStorage,
    fetchText: async (url) => (await net.fetch(url, { signal: AbortSignal.timeout(5000) })).text(),
    onStatus: (status) => mainWindow?.webContents.send(IPC.hostStatusEvent, status),
    publicIpOverride: process.env.SHARELITE_HOST_PUBLIC_IP,
    portsOverride: process.env.SHARELITE_HOST_PORTS,
    skipUpnp: Boolean(process.env.SHARELITE_HOST_NO_UPNP),
    skipFirewall: Boolean(process.env.SHARELITE_HOST_NO_FIREWALL),
    skipTunnel: Boolean(process.env.SHARELITE_HOST_NO_TUNNEL),
  });
  hardenSession();
  registerIpc();
  createWindow();
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => app.quit());

// Close router ports and stop LiveKit before exiting.
let hostStopped = false;
app.on('before-quit', (event) => {
  if (hostStopped || !host || host.getStatus().state === 'stopped') return;
  event.preventDefault();
  hostStopped = true;
  void host.stop().finally(() => app.quit());
});
app.on('will-quit', () => audio?.dispose());

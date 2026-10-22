import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, net, safeStorage, session, shell } from 'electron';
import { DEFAULT_EXCLUDED_PROCESSES, normalizeExcludedNames, type AudioStartRequest } from '../shared/audio';
import { IPC, type ExcludedConfig, type LoginRequest, type LoginResult, type SavedLogin } from '../shared/ipc';
import { AudioService } from './audio';
import { requestToken } from './auth';
import { CaptureBroker } from './capture';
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
const capture = new CaptureBroker(() => mainWindow);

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
  capture.install(ses);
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

function registerIpc(): void {
  ipcMain.handle(IPC.getSavedLogin, (): SavedLogin => ({
    serverUrl: settings.serverUrl,
    username: settings.username,
    hasKey: settings.hasKey,
    remember: settings.remember,
    canStoreKey: settings.canStoreKey,
  }));

  ipcMain.handle(IPC.login, async (_event, req: LoginRequest): Promise<LoginResult> => {
    const typedKey = typeof req.key === 'string' ? req.key.trim() : '';
    const key = typedKey || settings.readKey();
    if (!key) return { ok: false, error: 'missing_key' };

    const result = await requestToken((url, init) => net.fetch(url, init), {
      serverUrl: String(req.serverUrl ?? ''),
      username: String(req.username ?? ''),
      key,
      clientId: settings.clientId,
    });

    if (result.ok) {
      settings.saveLogin(String(req.serverUrl).trim(), String(req.username).trim(), key, Boolean(req.remember));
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
}

void app.whenReady().then(() => {
  settings = new Settings(join(app.getPath('userData'), 'settings.json'), safeStorage);
  audio = new AudioService(settings);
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
app.on('will-quit', () => audio?.dispose());

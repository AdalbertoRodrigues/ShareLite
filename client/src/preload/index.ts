import { contextBridge, ipcRenderer } from 'electron';
import type { AudioStartRequest, AudioStartResult, AudioStatus, AudioSupport } from '../shared/audio';
import type { HostStatus } from '../shared/host';
import {
  AUDIO_PORT_MESSAGE,
  IPC,
  type CaptureSource,
  type ExcludedConfig,
  type LoginRequest,
  type LoginResult,
  type SavedLogin,
} from '../shared/ipc';
import type { ShareLiteApi } from './api';

// MessagePorts cannot cross contextBridge: forward them to the page with
// window.postMessage (pattern from the Electron docs).
ipcRenderer.on('audio:port', (event) => {
  window.postMessage(AUDIO_PORT_MESSAGE, '*', event.ports);
});

const api: ShareLiteApi = {
  getSavedLogin: (): Promise<SavedLogin> => ipcRenderer.invoke(IPC.getSavedLogin),
  login: (req: LoginRequest): Promise<LoginResult> => ipcRenderer.invoke(IPC.login, req),
  forgetLogin: (): Promise<void> => ipcRenderer.invoke(IPC.forgetLogin),
  listSources: (): Promise<CaptureSource[]> => ipcRenderer.invoke(IPC.listSources),
  selectSource: (id: string): Promise<void> => ipcRenderer.invoke(IPC.selectSource, id),
  audioSupport: (): Promise<AudioSupport> => ipcRenderer.invoke(IPC.audioSupport),
  audioStart: (req: AudioStartRequest): Promise<AudioStartResult> => ipcRenderer.invoke(IPC.audioStart, req),
  audioStop: (): Promise<void> => ipcRenderer.invoke(IPC.audioStop),
  onAudioStatus: (listener: (status: AudioStatus) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: AudioStatus) => listener(status);
    ipcRenderer.on('audio:status', handler);
    return () => {
      ipcRenderer.removeListener('audio:status', handler);
    };
  },
  getExcludedProcesses: (): Promise<ExcludedConfig> => ipcRenderer.invoke(IPC.audioGetExcluded),
  setExcludedProcesses: (names: string[]): Promise<ExcludedConfig> => ipcRenderer.invoke(IPC.audioSetExcluded, names),
  hostStatus: (): Promise<HostStatus> => ipcRenderer.invoke(IPC.hostStatus),
  hostStart: (): Promise<HostStatus> => ipcRenderer.invoke(IPC.hostStart),
  hostStop: (): Promise<HostStatus> => ipcRenderer.invoke(IPC.hostStop),
  hostRotateKey: (): Promise<HostStatus> => ipcRenderer.invoke(IPC.hostRotateKey),
  hostJoin: (username: string): Promise<LoginResult> => ipcRenderer.invoke(IPC.hostJoin, username),
  onHostStatus: (listener: (status: HostStatus) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, status: HostStatus) => listener(status);
    ipcRenderer.on(IPC.hostStatusEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC.hostStatusEvent, handler);
    };
  },
};

contextBridge.exposeInMainWorld('sharelite', api);

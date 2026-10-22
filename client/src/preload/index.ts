import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type CaptureSource, type LoginRequest, type LoginResult, type SavedLogin } from '../shared/ipc';
import type { ShareLiteApi } from './api';

const api: ShareLiteApi = {
  getSavedLogin: (): Promise<SavedLogin> => ipcRenderer.invoke(IPC.getSavedLogin),
  login: (req: LoginRequest): Promise<LoginResult> => ipcRenderer.invoke(IPC.login, req),
  forgetLogin: (): Promise<void> => ipcRenderer.invoke(IPC.forgetLogin),
  listSources: (): Promise<CaptureSource[]> => ipcRenderer.invoke(IPC.listSources),
  selectSource: (id: string): Promise<void> => ipcRenderer.invoke(IPC.selectSource, id),
};

contextBridge.exposeInMainWorld('sharelite', api);

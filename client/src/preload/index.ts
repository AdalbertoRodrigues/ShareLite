import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type LoginRequest, type LoginResult, type SavedLogin } from '../shared/ipc';
import type { ShareLiteApi } from './api';

const api: ShareLiteApi = {
  getSavedLogin: (): Promise<SavedLogin> => ipcRenderer.invoke(IPC.getSavedLogin),
  login: (req: LoginRequest): Promise<LoginResult> => ipcRenderer.invoke(IPC.login, req),
  forgetLogin: (): Promise<void> => ipcRenderer.invoke(IPC.forgetLogin),
};

contextBridge.exposeInMainWorld('sharelite', api);

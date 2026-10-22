import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Room } from 'livekit-client';

/** The renderer exposes its Room for tests (see useRoom.ts). */
export type DebugWindow = Window & { __sharelite: { room: Room } };

export const STACK_URL = process.env.STACK_URL || 'http://localhost:8780';
export const SHARE_KEY = process.env.SHARE_KEY || 'dev-share-key-not-secret-0123456789';

/** Unique per run: the server reserves recently issued names for 60 s. */
export function uniqueName(base: string): string {
  return `${base} ${Math.random().toString(36).slice(2, 6)}`;
}

export async function stackIsUp(): Promise<boolean> {
  try {
    return (await fetch(`${STACK_URL}/healthz`)).ok;
  } catch {
    return false;
  }
}

export interface AppHandle {
  app: ElectronApplication;
  page: Page;
  userData: string;
}

export function newProfile(): string {
  return mkdtempSync(join(tmpdir(), 'sharelite-e2e-'));
}

export async function launchApp(
  userData = newProfile(),
  extraEnv: Record<string, string> = {},
  chromiumArgs: string[] = [],
): Promise<AppHandle> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    // When launched from VS Code, this would turn Electron into plain Node.
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  }
  // SL_APP_EXE=<path to ShareLite.exe> runs the suite against the packaged app.
  const packaged = process.env.SL_APP_EXE;
  const app = await electron.launch({
    ...(packaged ? { executablePath: packaged } : {}),
    args: packaged ? chromiumArgs : [...chromiumArgs, join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...env, SHARELITE_USER_DATA: userData, ...extraEnv },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userData };
}

export async function login(page: Page, username: string, key: string | null = SHARE_KEY): Promise<void> {
  await page.fill('input[name=server]', STACK_URL);
  await page.fill('input[name=username]', username);
  if (key !== null) await page.fill('input[name=key]', key);
  await page.click('button[type=submit]');
}

export async function expectConnected(page: Page): Promise<void> {
  await expect(page.getByTestId('connection')).toHaveText('Conectado', { timeout: 20_000 });
}

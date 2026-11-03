// Saved login and certificate pins, encrypted by the Android Keystore
// (expo-secure-store), the counterpart of the desktop app's safeStorage.
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

export interface SavedLogin {
  serverUrl: string;
  username: string;
  remember: boolean;
  /** Only when remember is on. */
  key?: string;
}

const LOGIN = 'login';
const CLIENT_ID = 'clientId';
const PINS = 'pins';

async function readJson<T>(name: string): Promise<T | null> {
  try {
    const raw = await SecureStore.getItemAsync(name);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function loadLogin(): Promise<SavedLogin | null> {
  return readJson<SavedLogin>(LOGIN);
}

export async function saveLogin(login: SavedLogin): Promise<void> {
  const { key, ...rest } = login;
  await SecureStore.setItemAsync(
    LOGIN,
    JSON.stringify(login.remember && key ? { ...rest, key } : rest),
  );
}

export async function forgetKey(): Promise<void> {
  const login = await loadLogin();
  if (login) await saveLogin({ ...login, key: undefined });
}

/** Stable per install: lets the server give this phone its name back after a reconnect. */
export async function clientId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(CLIENT_ID);
  if (existing) return existing;
  const id = randomUUID();
  await SecureStore.setItemAsync(CLIENT_ID, id);
  return id;
}

export async function loadPins(): Promise<Record<string, string>> {
  return (await readJson<Record<string, string>>(PINS)) ?? {};
}

export async function savePin(host: string, fingerprint: string): Promise<void> {
  const pins = await loadPins();
  pins[host.toLowerCase()] = fingerprint;
  await SecureStore.setItemAsync(PINS, JSON.stringify(pins));
}

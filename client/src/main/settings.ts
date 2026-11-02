import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Subset of Electron's safeStorage, injectable for tests. */
export interface SecretCipher {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface SettingsFile {
  serverUrl?: string;
  username?: string;
  remember?: boolean;
  /** Key encrypted with safeStorage (DPAPI on Windows), base64. Never plain text. */
  encryptedKey?: string;
  clientId?: string;
  excludedProcesses?: string[];
  /** host name -> pinned certificate fingerprint (servers joined with an invite code). */
  pinnedCertificates?: Record<string, string>;
}

export class Settings {
  private data: SettingsFile = {};
  private readonly path: string;
  private readonly cipher: SecretCipher;

  constructor(path: string, cipher: SecretCipher) {
    this.path = path;
    this.cipher = cipher;
    try {
      this.data = JSON.parse(readFileSync(path, 'utf8')) as SettingsFile;
    } catch {
      this.data = {};
    }
  }

  get serverUrl(): string {
    return this.data.serverUrl ?? '';
  }

  get username(): string {
    return this.data.username ?? '';
  }

  get remember(): boolean {
    return this.data.remember ?? true;
  }

  get canStoreKey(): boolean {
    return this.cipher.isEncryptionAvailable();
  }

  get hasKey(): boolean {
    return Boolean(this.data.encryptedKey);
  }

  /** Stable random id so the server can give a reconnecting client its own name back. */
  get clientId(): string {
    if (!this.data.clientId) {
      this.data.clientId = randomUUID();
      this.save();
    }
    return this.data.clientId;
  }

  get excludedProcesses(): string[] | undefined {
    return this.data.excludedProcesses;
  }

  set excludedProcesses(list: string[] | undefined) {
    this.data.excludedProcesses = list;
    this.save();
  }

  pinnedCertificate(host: string): string | undefined {
    return this.data.pinnedCertificates?.[host.toLowerCase()];
  }

  pinCertificate(host: string, fingerprint: string): void {
    this.data.pinnedCertificates = { ...this.data.pinnedCertificates, [host.toLowerCase()]: fingerprint };
    this.save();
  }

  readKey(): string | null {
    if (!this.data.encryptedKey || !this.cipher.isEncryptionAvailable()) return null;
    try {
      return this.cipher.decryptString(Buffer.from(this.data.encryptedKey, 'base64'));
    } catch {
      // Profile moved to another Windows user/machine: the blob is useless.
      delete this.data.encryptedKey;
      this.save();
      return null;
    }
  }

  saveLogin(serverUrl: string, username: string, key: string, remember: boolean): void {
    this.data.serverUrl = serverUrl;
    this.data.username = username;
    this.data.remember = remember;
    if (remember && this.cipher.isEncryptionAvailable()) {
      this.data.encryptedKey = this.cipher.encryptString(key).toString('base64');
    } else {
      delete this.data.encryptedKey;
    }
    this.save();
  }

  saveUsername(username: string): void {
    this.data.username = username;
    this.save();
  }

  forgetKey(): void {
    delete this.data.encryptedKey;
    this.save();
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

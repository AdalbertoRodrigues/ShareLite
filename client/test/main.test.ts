import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { requestToken, type FetchLike } from '../src/shared/login';
import { isPermissionAllowed, isPermissionCheckAllowed } from '../src/main/permissions';
import { Settings, type SecretCipher } from '../src/main/settings';
import { resolveServer } from '../src/shared/url';

describe('resolveServer', () => {
  it('defaults to https and derives the token and wss URLs', () => {
    expect(resolveServer('share.example.org')).toEqual({
      base: 'https://share.example.org',
      tokenUrl: 'https://share.example.org/token',
      livekitUrl: 'wss://share.example.org',
    });
    expect(resolveServer(' https://share.example.org/ ').tokenUrl).toBe('https://share.example.org/token');
  });

  it('allows plain http only for local addresses', () => {
    expect(resolveServer('http://localhost:8780').livekitUrl).toBe('ws://localhost:8780');
    expect(resolveServer('http://192.168.0.10:8780').tokenUrl).toBe('http://192.168.0.10:8780/token');
    expect(() => resolveServer('http://share.example.org')).toThrow();
  });

  it('rejects garbage', () => {
    for (const bad of ['', 'ftp://x.org', 'https://user:pw@x.org', 'https://x.org/?a=1']) {
      expect(() => resolveServer(bad), bad).toThrow();
    }
  });
});

/** Reversible fake: "encrypts" by base64 + marker, so tests can check nothing is stored in clear. */
function fakeCipher(available = true): SecretCipher {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).toString('base64')}`),
    decryptString: (b) => {
      const text = b.toString();
      if (!text.startsWith('ENC:')) throw new Error('bad blob');
      return Buffer.from(text.slice(4), 'base64').toString();
    },
  };
}

describe('Settings (credential storage)', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('never writes the key in plain text', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-settings-'));
    const file = join(dir, 'settings.json');
    const secret = 'my-super-secret-share-key-123456789';
    new Settings(file, fakeCipher()).saveLogin('share.example.org', 'Ana', secret, true);

    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain(secret);
    expect(JSON.parse(raw).encryptedKey).toBeTruthy();

    const reloaded = new Settings(file, fakeCipher());
    expect(reloaded.readKey()).toBe(secret);
    expect(reloaded.serverUrl).toBe('share.example.org');
    expect(reloaded.username).toBe('Ana');
  });

  it('does not store the key when "remember" is off or encryption is unavailable', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-settings-'));
    const file = join(dir, 'settings.json');
    new Settings(file, fakeCipher()).saveLogin('s', 'Ana', 'k'.repeat(40), false);
    expect(new Settings(file, fakeCipher()).hasKey).toBe(false);

    new Settings(file, fakeCipher(false)).saveLogin('s', 'Ana', 'k'.repeat(40), true);
    expect(readFileSync(file, 'utf8')).not.toContain('k'.repeat(40));
    expect(new Settings(file, fakeCipher(false)).hasKey).toBe(false);
  });

  it('drops an undecryptable key and keeps a stable client id', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-settings-'));
    const file = join(dir, 'settings.json');
    const s = new Settings(file, fakeCipher());
    s.saveLogin('s', 'Ana', 'secret-secret-secret', true);
    const id = s.clientId;
    expect(new Settings(file, fakeCipher()).clientId).toBe(id);

    const broken: SecretCipher = { ...fakeCipher(), decryptString: () => { throw new Error('DPAPI'); } };
    const s2 = new Settings(file, broken);
    expect(s2.readKey()).toBeNull();
    expect(new Settings(file, fakeCipher()).hasKey).toBe(false);
  });
});

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}): FetchLike {
  return async () => new Response(JSON.stringify(body), { status, headers });
}

const req = { serverUrl: 'share.example.org', username: 'Ana', key: 'k', clientId: 'c' };

describe('requestToken', () => {
  it('maps a successful response', async () => {
    let calledUrl = '';
    const fetchImpl: FetchLike = async (url, init) => {
      calledUrl = url;
      expect(JSON.parse(String(init.body))).toEqual({ key: 'k', username: 'Ana', clientId: 'c' });
      return new Response(JSON.stringify({ token: 't', identity: 'Ana', room: 'main' }), { status: 200 });
    };
    expect(await requestToken(fetchImpl, req)).toEqual({
      ok: true,
      token: 't',
      identity: 'Ana',
      room: 'main',
      livekitUrl: 'wss://share.example.org',
    });
    expect(calledUrl).toBe('https://share.example.org/token');
  });

  it('maps errors', async () => {
    expect(await requestToken(fakeFetch(401, {}), req)).toMatchObject({ ok: false, error: 'invalid_key' });
    expect(await requestToken(fakeFetch(400, {}), req)).toMatchObject({ ok: false, error: 'invalid_username' });
    expect(await requestToken(fakeFetch(429, {}, { 'retry-after': '120' }), req)).toEqual({
      ok: false,
      error: 'rate_limited',
      retryAfterSec: 120,
    });
    expect(await requestToken(fakeFetch(503, {}), req)).toMatchObject({ ok: false, error: 'server_error' });
    expect(await requestToken(fakeFetch(200, { nope: 1 }), req)).toMatchObject({ ok: false, error: 'server_error' });
    const offline: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await requestToken(offline, req)).toMatchObject({ ok: false, error: 'unreachable' });
    expect(await requestToken(offline, { ...req, serverUrl: 'http://evil.example.org' })).toMatchObject({
      ok: false,
      error: 'invalid_url',
    });
  });
});

describe('permission policy', () => {
  it('always denies the microphone and the camera', () => {
    expect(isPermissionAllowed('media', { mediaTypes: ['audio'] })).toBe(false);
    expect(isPermissionAllowed('media', { mediaTypes: ['video'] })).toBe(false);
    expect(isPermissionAllowed('media', { mediaTypes: ['audio', 'video'] })).toBe(false);
    expect(isPermissionAllowed('media', {})).toBe(false);
    expect(isPermissionAllowed('media')).toBe(false);
    expect(isPermissionCheckAllowed('media')).toBe(false);
  });

  it('allows screen capture (media request without device types)', () => {
    expect(isPermissionAllowed('media', { mediaTypes: [] })).toBe(true);
  });

  it('denies everything not explicitly needed', () => {
    for (const p of ['geolocation', 'notifications', 'midi', 'midiSysex', 'pointerLock', 'openExternal', 'hid', 'serial', 'usb', 'speaker-selection']) {
      expect(isPermissionAllowed(p), p).toBe(false);
      expect(isPermissionCheckAllowed(p), p).toBe(false);
    }
    expect(isPermissionAllowed('fullscreen')).toBe(true);
  });
});

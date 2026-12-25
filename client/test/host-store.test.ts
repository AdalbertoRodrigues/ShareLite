import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostStore } from '../src/main/host/hostStore';
import { livekitConfig } from '../src/main/host/livekitProcess';
import { classifyRouterWan, findBusyPort, isPrivateOrCgnat } from '../src/main/host/network';
import type { SecretCipher } from '../src/main/settings';

const cipher: SecretCipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).toString('base64')}`),
  decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
};

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('HostStore', () => {
  it('creates the identity once and keeps it', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-host-'));
    const a = new HostStore(join(dir, 'host.json'), cipher).load();
    const b = new HostStore(join(dir, 'host.json'), cipher).load();
    expect(b).toEqual(a);
    expect(a.ports).toEqual({ tcp: 7880, rtcTcp: 7881, udp: 7882 });
    expect(a.shareKey.length).toBeGreaterThanOrEqual(43);
  });

  it('never writes secrets in plain text', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-host-'));
    const id = new HostStore(join(dir, 'host.json'), cipher).load();
    const raw = readFileSync(join(dir, 'host.json'), 'utf8');
    expect(raw).not.toContain(id.shareKey);
    expect(raw).not.toContain(id.viewerKey);
    expect(raw).not.toContain(id.apiSecret);
    expect(raw).not.toContain('PRIVATE KEY');
    expect(raw).toContain('BEGIN CERTIFICATE'); // the certificate is public
  });

  it('rotating the key keeps the certificate (friends only need the new invite)', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-host-'));
    const store = new HostStore(join(dir, 'host.json'), cipher);
    const before = store.load();
    const after = store.rotateKey();
    expect(after.shareKey).not.toBe(before.shareKey);
    expect(after.viewerKey).not.toBe(before.viewerKey);
    expect(after.fingerprint).toBe(before.fingerprint);
    expect(new HostStore(join(dir, 'host.json'), cipher).load().shareKey).toBe(after.shareKey);
  });

  it('adds the viewer key to files from older versions without breaking invites', () => {
    dir = mkdtempSync(join(tmpdir(), 'sl-host-'));
    const path = join(dir, 'host.json');
    const { viewerKey: _old, ...before } = new HostStore(path, cipher).load();
    const { viewerKey: _sealed, ...file } = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify(file));
    const after = new HostStore(path, cipher).load();
    expect(after).toMatchObject(before);
    expect(after.viewerKey.length).toBeGreaterThanOrEqual(43);
    expect(new HostStore(path, cipher).load()).toEqual(after);
  });
});

describe('host LiveKit config', () => {
  it('keeps the API private, uses one UDP port and announces public + LAN addresses', () => {
    const yaml = livekitConfig(
      { binary: 'x', workDir: 'y', apiKey: 'APIk', apiSecret: 'sec', publicIp: '177.1.2.3', ports: { tcp: 7880, rtcTcp: 7881, udp: 7882 } },
      45678,
    );
    expect(yaml).toContain('port: 45678');
    expect(yaml).toContain('bind_addresses: ["127.0.0.1"]');
    expect(yaml).toContain('udp_port: 7882');
    expect(yaml).toContain('tcp_port: 7881');
    expect(yaml).toContain('node_ip: 177.1.2.3');
    expect(yaml).toContain('advertise_internal_ip: true');
    expect(yaml).toContain('profile-level-id=42001f');
  });
});

describe('CGNAT detection helpers', () => {
  it('classifies addresses', () => {
    for (const ip of ['10.0.0.1', '192.168.3.1', '172.20.1.1', '100.64.0.1', '100.127.255.254']) expect(isPrivateOrCgnat(ip), ip).toBe(true);
    for (const ip of ['177.1.2.3', '8.8.8.8', '100.128.0.1', '172.32.0.1']) expect(isPrivateOrCgnat(ip), ip).toBe(false);
  });

  it('tells a second home router from ISP CGNAT', () => {
    expect(classifyRouterWan(null, '177.1.2.3')).toBe('none');
    expect(classifyRouterWan('177.1.2.3', '177.1.2.3')).toBe('none');
    expect(classifyRouterWan('192.168.15.41', '177.1.2.3')).toBe('double');
    expect(classifyRouterWan('10.0.0.2', '177.1.2.3')).toBe('double');
    expect(classifyRouterWan('100.72.1.9', '177.1.2.3')).toBe('cgnat');
    expect(classifyRouterWan('187.9.9.9', '177.1.2.3')).toBe('cgnat');
  });
});

describe('findBusyPort', () => {
  it('reports a port held by another program, with its process name', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const held = (server.address() as AddressInfo).port;
    try {
      const busy = await findBusyPort({ tcp: held, rtcTcp: held + 1, udp: held + 2 });
      expect(busy).toMatchObject({ protocol: 'TCP', port: held });
      expect(busy?.owner?.toLowerCase()).toMatch(/node/);
      server.close();
      await new Promise((r) => server.once('close', r));
      expect(await findBusyPort({ tcp: held, rtcTcp: held + 1, udp: held + 2 })).toBeNull();
    } finally {
      server.close();
    }
  });
});

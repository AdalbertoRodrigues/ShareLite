import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as tlsConnect } from 'node:tls';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHostCertificate } from '../src/main/host/cert';
import { startGateway, type Gateway } from '../src/main/host/gateway';

const cert = createHostCertificate();
let webDir: string;
let upstream: Server;
let gateway: Gateway;
const issued: { ip: string; body: unknown }[] = [];

beforeAll(async () => {
  // Fake LiveKit: echoes HTTP requests and upgrades /rtc to an echo socket.
  upstream = createServer((req, res) => res.end(`upstream ${req.method} ${req.url}`));
  upstream.on('upgrade', (req, socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.write(`hello ${req.url}`);
    socket.on('data', (d) => socket.write(d));
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  webDir = mkdtempSync(join(tmpdir(), 'sl-web-'));
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'web.html'), '<title>watch</title>');
  writeFileSync(join(webDir, 'index.html'), 'desktop');
  writeFileSync(join(webDir, 'assets', 'web-abc.js'), 'js');
  gateway = await startGateway({
    webDir,
    port: 0,
    bindAddress: '127.0.0.1',
    certPem: cert.certPem,
    keyPem: cert.keyPem,
    livekitPort: (upstream.address() as AddressInfo).port,
    rateLimitPerMinute: 3,
    issuer: {
      issue: async (ip, body) => {
        issued.push({ ip, body });
        return { status: 200, body: { token: 't', identity: 'x', room: 'main' } };
      },
    },
  });
});

afterAll(async () => {
  await gateway.close();
  upstream.close();
  rmSync(webDir, { recursive: true, force: true });
});

function call(method: string, path: string, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      { host: '127.0.0.1', port: gateway.port, method, path, rejectUnauthorized: false, headers: { 'content-type': 'application/json' } },
      (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

describe('host gateway', () => {
  it('serves health and forwards /token to the issuer', async () => {
    expect((await call('GET', '/healthz')).status).toBe(200);
    const res = await call('POST', '/token', JSON.stringify({ key: 'k', username: 'Ana' }));
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).token).toBe('t');
    expect(issued.at(-1)?.body).toEqual({ key: 'k', username: 'Ana' });
    expect(issued.at(-1)?.ip).toMatch(/127\.0\.0\.1/);
  });

  it('proxies /rtc HTTP requests and hides everything else', async () => {
    expect((await call('GET', '/rtc/validate?access_token=x')).text).toBe('upstream GET /rtc/validate?access_token=x');
    expect((await call('POST', '/twirp/livekit.RoomService/ListRooms', '{}')).status).toBe(404);
    expect((await call('GET', '/')).status).toBe(404);
  });

  it('proxies the /rtc WebSocket upgrade both ways', async () => {
    const received = await new Promise<string>((resolve, reject) => {
      const socket = tlsConnect({ host: '127.0.0.1', port: gateway.port, rejectUnauthorized: false }, () => {
        socket.write('GET /rtc/v1?x=1 HTTP/1.1\r\nHost: test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
      });
      let text = '';
      socket.on('data', (d) => {
        text += d.toString();
        if (text.includes('hello') && !text.includes('ping')) socket.write('ping');
        if (text.includes('ping')) {
          socket.end();
          resolve(text);
        }
      });
      socket.on('error', reject);
    });
    expect(received).toContain('101 Switching Protocols');
    expect(received).toContain('hello /rtc/v1?x=1');
    expect(received).toContain('ping');
  });

  it('serves only the watch page and its assets', async () => {
    expect(await call('GET', '/assistir')).toEqual({ status: 200, text: '<title>watch</title>' });
    expect((await call('GET', '/assets/web-abc.js')).text).toBe('js');
    for (const path of ['/index.html', '/web.html', '/assets/../index.html', '/assets/%2e%2e/index.html', '/assets/']) {
      expect((await call('GET', path)).status, path).toBe(404);
    }
  });

  it('through the tunnel: watch-only, and limits each visitor by their own address', async () => {
    const token = async (ip: string) =>
      (
        await fetch(`http://127.0.0.1:${gateway.tunnelPort}/token`, {
          method: 'POST',
          headers: { 'cf-connecting-ip': ip },
          body: JSON.stringify({ key: 'k', username: 'Web' }),
        })
      ).status;
    for (let i = 0; i < 3; i++) expect(await token('203.0.113.7')).toBe(200);
    expect(issued.at(-1)).toEqual({ ip: '203.0.113.7', body: { key: 'k', username: 'Web', role: 'viewer' } });
    expect(await token('203.0.113.7')).toBe(429);
    expect(await token('203.0.113.8')).toBe(200);
  });

  it('rate limits /token per IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await call('POST', '/token', '{}')).status);
    expect(statuses).toContain(429);
  });

  it('closes even with someone still connected to the room', async () => {
    const other = await startGateway({
      port: 0,
      bindAddress: '127.0.0.1',
      certPem: cert.certPem,
      keyPem: cert.keyPem,
      livekitPort: (upstream.address() as AddressInfo).port,
      issuer: { issue: async () => ({ status: 200, body: {} }) },
    });
    const socket = tlsConnect({ host: '127.0.0.1', port: other.port, rejectUnauthorized: false }, () => {
      socket.write('GET /rtc HTTP/1.1\r\nHost: test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    });
    socket.on('error', () => undefined);
    await new Promise((r) => socket.once('data', r));
    const gone = new Promise((r) => socket.once('close', r));
    await other.close();
    await gone;
  });

  it('rejects oversized bodies', async () => {
    expect((await call('POST', '/token', 'x'.repeat(5000))).status).toBeGreaterThanOrEqual(413);
  });
});

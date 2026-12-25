// HTTPS front door of the built-in host, on ONE TCP port:
//   POST /token  -> TokenIssuer (shared with the VPS auth-service)
//   GET  /healthz
//   /rtc*        -> LiveKit on 127.0.0.1 (HTTP and the signaling WebSocket)
//   GET  /assistir, /assets/* -> watch-only browser page
// Everything else is 404 (LiveKit's server API stays private).
//
// The same routes are also served as plain HTTP on a random 127.0.0.1 port,
// where cloudflared delivers the visitors of the browser link.
import { createServer as createHttpServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { connect, type AddressInfo, type Server as NetServer, type Socket } from 'node:net';
import type { TokenIssuer } from '../../../../server/auth-service/src/tokens.ts';
import { WATCH_PATH } from '../../shared/host';
import { loadWebFiles } from './webFiles';

export interface GatewayOptions {
  port: number;
  bindAddress?: string;
  certPem: string;
  keyPem: string;
  issuer: Pick<TokenIssuer, 'issue'>;
  livekitPort: number;
  /** Built renderer folder (web.html + assets/) with the watch-only page. */
  webDir?: string;
  rateLimitPerMinute?: number;
}

export interface Gateway {
  port: number;
  /** Plain HTTP on 127.0.0.1, only for cloudflared. */
  tunnelPort: number;
  close(): Promise<void>;
}

const MAX_BODY = 2048;

/** Fixed one-minute window per IP: enough against brute force for a home server. */
class RateLimiter {
  private readonly hits = new Map<string, { count: number; reset: number }>();
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  allow(ip: string): boolean {
    const now = Date.now();
    const entry = this.hits.get(ip);
    if (!entry || entry.reset <= now) {
      if (this.hits.size > 10_000) this.hits.clear();
      this.hits.set(ip, { count: 1, reset: now + 60_000 });
      return true;
    }
    entry.count++;
    return entry.count <= this.max;
  }
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

const isRtc = (url: string | undefined) => /^\/rtc(\/|\?|$)/.test(url ?? '');

export async function startGateway(options: GatewayOptions): Promise<Gateway> {
  const limiter = new RateLimiter(options.rateLimitPerMinute ?? 10);
  const webFiles = options.webDir ? loadWebFiles(options.webDir) : new Map<string, never>();
  const server = createServer({ cert: options.certPem, key: options.keyPem }, (req, res) => {
    void handle(req, res, false);
  });
  const tunnelServer = createHttpServer((req, res) => {
    void handle(req, res, true);
  });

  async function handle(req: IncomingMessage, res: ServerResponse, viaTunnel: boolean): Promise<void> {
    // Through the tunnel every connection comes from cloudflared on this PC;
    // Cloudflare's edge sets this header to the visitor's address. On the
    // public port anyone could forge it, so it is ignored there.
    const forwarded = viaTunnel ? req.headers['cf-connecting-ip'] : undefined;
    const ip = (typeof forwarded === 'string' && forwarded) || (req.socket.remoteAddress ?? 'unknown');
    if (req.method === 'GET' && req.url === '/healthz') return json(res, 200, { ok: true });
    if (req.method === 'POST' && req.url === '/token') {
      if (!limiter.allow(ip)) return json(res, 429, { error: 'rate_limited' }, { 'retry-after': '60' });
      let body: unknown;
      try {
        body = await readBody(req);
      } catch {
        return json(res, 413, { error: 'body_too_large' });
      }
      // The tunnel only exists for the browser page: watch-only, whatever the key.
      if (viaTunnel) body = { ...(body as object | null), role: 'viewer' };
      const result = await options.issuer.issue(ip, body);
      return json(res, result.status, result.body, result.headers);
    }
    if (isRtc(req.url)) {
      const upstream = httpRequest(
        { host: '127.0.0.1', port: options.livekitPort, method: req.method, path: req.url, headers: req.headers },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        },
      );
      upstream.on('error', () => json(res, 502, { error: 'livekit_unavailable' }));
      req.pipe(upstream);
      return;
    }
    const path = (req.url ?? '').split('?')[0]!;
    const file = req.method === 'GET' ? webFiles.get(path === `${WATCH_PATH}/` ? WATCH_PATH : path) : undefined;
    if (file) {
      res.writeHead(200, file.headers);
      res.end(file.body);
      return;
    }
    json(res, 404, { error: 'not_found' });
  }

  // WebSocket upgrade for /rtc: replay the request head to LiveKit and splice sockets.
  const upgraded = new Set<Socket>();
  const onUpgrade = (req: IncomingMessage, client: Socket, head: Buffer) => {
    if (!isRtc(req.url)) {
      client.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    upgraded.add(client);
    const upstream = connect(options.livekitPort, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      upstream.write(lines.join('\r\n') + '\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    const closeBoth = () => {
      upstream.destroy();
      client.destroy();
    };
    upstream.on('error', closeBoth);
    client.on('error', closeBoth);
    upstream.on('close', () => client.destroy());
    client.on('close', () => {
      upgraded.delete(client);
      upstream.destroy();
    });
  };
  server.on('upgrade', onUpgrade);
  tunnelServer.on('upgrade', onUpgrade);

  const listen = (s: NetServer, port: number, address: string) =>
    new Promise<number>((resolve, reject) => {
      s.once('error', reject);
      s.listen(port, address, () => {
        s.off('error', reject);
        resolve((s.address() as AddressInfo).port);
      });
    });
  const closeServer = (s: typeof server | typeof tunnelServer) =>
    new Promise<void>((resolve) => {
      s.closeAllConnections();
      s.close(() => resolve());
    });

  const port = await listen(server, options.port, options.bindAddress ?? '0.0.0.0');
  let tunnelPort: number;
  try {
    tunnelPort = await listen(tunnelServer, 0, '127.0.0.1');
  } catch (err) {
    await closeServer(server);
    throw err;
  }
  return {
    port,
    tunnelPort,
    close: async () => {
      // closeAllConnections() skips WebSockets, and close() would wait for
      // everyone in the room to leave.
      const closed = Promise.all([closeServer(server), closeServer(tunnelServer)]);
      for (const socket of upgraded) socket.destroy();
      await closed;
    },
  };
}

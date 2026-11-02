// HTTPS front door of the built-in host, on ONE TCP port:
//   POST /token  -> TokenIssuer (shared with the VPS auth-service)
//   GET  /healthz
//   /rtc*        -> LiveKit on 127.0.0.1 (HTTP and the signaling WebSocket)
// Everything else is 404 (LiveKit's server API stays private).
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { TokenIssuer } from '../../../../server/auth-service/src/tokens.ts';

export interface GatewayOptions {
  port: number;
  bindAddress?: string;
  certPem: string;
  keyPem: string;
  issuer: Pick<TokenIssuer, 'issue'>;
  livekitPort: number;
  rateLimitPerMinute?: number;
}

export interface Gateway {
  port: number;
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

export function startGateway(options: GatewayOptions): Promise<Gateway> {
  const limiter = new RateLimiter(options.rateLimitPerMinute ?? 10);
  const server: Server = createServer({ cert: options.certPem, key: options.keyPem }, (req, res) => {
    void handle(req, res);
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const ip = req.socket.remoteAddress ?? 'unknown';
    if (req.method === 'GET' && req.url === '/healthz') return json(res, 200, { ok: true });
    if (req.method === 'POST' && req.url === '/token') {
      if (!limiter.allow(ip)) return json(res, 429, { error: 'rate_limited' }, { 'retry-after': '60' });
      let body: unknown;
      try {
        body = await readBody(req);
      } catch {
        return json(res, 413, { error: 'body_too_large' });
      }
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
    json(res, 404, { error: 'not_found' });
  }

  // WebSocket upgrade for /rtc: replay the request head to LiveKit and splice sockets.
  server.on('upgrade', (req: IncomingMessage, client: Socket, head: Buffer) => {
    if (!isRtc(req.url)) {
      client.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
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
    client.on('close', () => upstream.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.bindAddress ?? '0.0.0.0', () => {
      server.off('error', reject);
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}

import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { TokenVerifier } from 'livekit-server-sdk';
import { buildApp, CLIENT_ATTRIBUTE, type ParticipantLister } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { keysMatch } from '../src/key.ts';
import { normalizeUsername, pickIdentity } from '../src/identity.ts';
import { TokenIssuer } from '../src/tokens.ts';

const SHARE_KEY = 'test-share-key-0123456789abcdefghijkl';
const API_KEY = 'APItestkey';
const API_SECRET = 'test-api-secret-that-is-at-least-32-characters';

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...loadConfig({
      SHARE_KEY,
      LIVEKIT_API_KEY: API_KEY,
      LIVEKIT_API_SECRET: API_SECRET,
    }),
    ...overrides,
  };
}

let app: FastifyInstance | undefined;

async function makeApp(
  opts: { config?: Partial<Config>; list?: ParticipantLister; now?: () => number } = {},
): Promise<FastifyInstance> {
  app = await buildApp({
    config: testConfig(opts.config),
    listParticipants: opts.list ?? (async () => []),
    ...(opts.now ? { now: opts.now } : {}),
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function requestToken(
  a: FastifyInstance,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return a.inject({ method: 'POST', url: '/token', payload: body, headers });
}

async function decode(token: string) {
  return new TokenVerifier(API_KEY, API_SECRET).verify(token);
}

describe('POST /token', () => {
  it('issues a token for the right key', async () => {
    const a = await makeApp();
    const res = await requestToken(a, { key: SHARE_KEY, username: 'Ana' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.identity).toBe('Ana');
    expect(body.room).toBe('main');
    const claims = await decode(body.token);
    expect(claims.sub).toBe('Ana');
    expect(claims.name).toBe('Ana');
  });

  it('rejects a wrong key', async () => {
    const a = await makeApp();
    const res = await requestToken(a, { key: SHARE_KEY + 'x', username: 'Ana' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'invalid_key' });
    expect(res.body).not.toContain('token');
  });

  it('rejects a missing or non-string key', async () => {
    const a = await makeApp();
    expect((await requestToken(a, { username: 'Ana' })).statusCode).toBe(401);
    expect((await requestToken(a, { key: 123, username: 'Ana' })).statusCode).toBe(401);
    expect((await requestToken(a, { key: '', username: 'Ana' })).statusCode).toBe(401);
  });

  it('rejects invalid usernames', async () => {
    const a = await makeApp();
    for (const username of ['', '   ', 'a'.repeat(25), '<script>', 'x\u0000y', 42]) {
      const res = await requestToken(a, { key: SHARE_KEY, username });
      expect(res.statusCode, String(username)).toBe(400);
    }
  });

  it('grants only screen share sources in room "main"', async () => {
    const a = await makeApp();
    const res = await requestToken(a, { key: SHARE_KEY, username: 'Bia' });
    const claims = await decode(res.json().token);
    const video = claims.video!;
    expect(video.room).toBe('main');
    expect(video.roomJoin).toBe(true);
    expect(video.canSubscribe).toBe(true);
    expect(video.canPublishData).toBe(false);
    expect(video.canUpdateOwnMetadata).toBe(false);
    // TokenVerifier returns the raw JWT claims, where sources are strings.
    const sources = video.canPublishSources as unknown as string[];
    expect([...sources].sort()).toEqual(['screen_share', 'screen_share_audio']);
    expect(sources).not.toContain('microphone');
    expect(sources).not.toContain('camera');
    // No admin powers of any kind.
    expect(video.roomAdmin).toBeFalsy();
    expect(video.roomCreate).toBeFalsy();
    expect(video.roomList).toBeFalsy();
    expect(video.roomRecord).toBeFalsy();
    expect(video.hidden).toBeFalsy();
  });

  it('gives viewers a token that cannot publish anything', async () => {
    const a = await makeApp();
    const res = await requestToken(a, { key: SHARE_KEY, username: 'Celular', role: 'viewer' });
    expect(res.statusCode).toBe(200);
    const video = (await decode(res.json().token)).video!;
    expect(video.roomJoin).toBe(true);
    expect(video.canSubscribe).toBe(true);
    expect(video.canPublish).toBe(false);
    expect(video.canPublishData).toBe(false);
    expect((video.canPublishSources as unknown as string[] | undefined) ?? []).toEqual([]);
  });

  it('never lets the viewer key publish, whatever role is asked', async () => {
    const viewerKey = 'viewer-key-0123456789abcdefghijklmnop';
    const issuer = new TokenIssuer({
      shareKey: SHARE_KEY,
      viewerKey,
      livekitApiKey: API_KEY,
      livekitApiSecret: API_SECRET,
      room: 'main',
      tokenTtlSeconds: 600,
      maxFailures: 5,
      failureWindowMs: 60_000,
      lockoutMs: 60_000,
      listParticipants: async () => [],
    });
    const publish = async (body: object) => {
      const res = await issuer.issue('1.2.3.4', body);
      expect(res.status).toBe(200);
      return (await decode(res.body.token as string)).video!.canPublish;
    };
    expect(await publish({ key: viewerKey, username: 'Web' })).toBe(false);
    expect(await publish({ key: viewerKey, username: 'Web', role: 'publisher' })).toBe(false);
    expect(await publish({ key: SHARE_KEY, username: 'Ana' })).toBe(true);
    expect((await issuer.issue('1.2.3.4', { key: 'wrong', username: 'X' })).status).toBe(401);
  });

  it('expires tokens after the configured TTL', async () => {
    const a = await makeApp({ config: { tokenTtlSeconds: 600 } });
    const claims = await decode((await requestToken(a, { key: SHARE_KEY, username: 'Ana' })).json().token);
    expect(claims.exp! - claims.nbf!).toBe(600);
  });

  it('deduplicates identities already in the room', async () => {
    const a = await makeApp({
      list: async () => [{ identity: 'Ana' }, { identity: 'ana (2)' }],
    });
    const res = await requestToken(a, { key: SHARE_KEY, username: 'Ana' });
    expect(res.json().identity).toBe('Ana (3)');
  });

  it('gives distinct identities to concurrent requests with the same name', async () => {
    const a = await makeApp();
    const r1 = await requestToken(a, { key: SHARE_KEY, username: 'Caio', clientId: 'client-one-123' });
    const r2 = await requestToken(a, { key: SHARE_KEY, username: 'Caio', clientId: 'client-two-456' });
    expect(r1.json().identity).toBe('Caio');
    expect(r2.json().identity).toBe('Caio (2)');
  });

  it('lets the same client reclaim its own name', async () => {
    const a = await makeApp();
    const r1 = await requestToken(a, { key: SHARE_KEY, username: 'Duda', clientId: 'same-client-789' });
    const r2 = await requestToken(a, { key: SHARE_KEY, username: 'Duda', clientId: 'same-client-789' });
    expect(r1.json().identity).toBe('Duda');
    expect(r2.json().identity).toBe('Duda');
    const claims = await decode(r2.json().token);
    expect(claims.attributes?.[CLIENT_ATTRIBUTE]).toBeTruthy();
    // The raw client id is never exposed.
    expect(JSON.stringify(claims)).not.toContain('same-client-789');
  });

  it('rate limits requests per IP', async () => {
    const a = await makeApp({ config: { rateLimitPerMinute: 3 } });
    for (let i = 0; i < 3; i++) {
      expect((await requestToken(a, { key: SHARE_KEY, username: `U${i}` })).statusCode).toBe(200);
    }
    const res = await requestToken(a, { key: SHARE_KEY, username: 'U9' });
    expect(res.statusCode).toBe(429);
  });

  it('does not let a spoofed X-Forwarded-For bypass the rate limit', async () => {
    const a = await makeApp({ config: { rateLimitPerMinute: 2, trustProxy: false } });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await requestToken(
        a,
        { key: SHARE_KEY, username: `S${i}` },
        { 'x-forwarded-for': `203.0.113.${i}` },
      );
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([200, 200, 429, 429]);
  });

  it('locks an IP out after repeated wrong keys, even with the right key', async () => {
    let clock = 1_000_000;
    const a = await makeApp({
      config: { rateLimitPerMinute: 1000, maxFailures: 5, lockoutMs: 60_000 },
      now: () => clock,
    });
    for (let i = 0; i < 5; i++) {
      expect((await requestToken(a, { key: `wrong-${i}`, username: 'Eve' })).statusCode).toBe(401);
    }
    const locked = await requestToken(a, { key: SHARE_KEY, username: 'Eve' });
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toEqual({ error: 'too_many_failures' });
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

    clock += 61_000;
    expect((await requestToken(a, { key: SHARE_KEY, username: 'Eve' })).statusCode).toBe(200);
  });

  it('returns 503 when LiveKit cannot be reached', async () => {
    const a = await makeApp({
      list: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    });
    const res = await requestToken(a, { key: SHARE_KEY, username: 'Ana' });
    expect(res.statusCode).toBe(503);
  });

  it('serves a health check', async () => {
    const a = await makeApp();
    const res = await a.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
  });
});

describe('helpers', () => {
  it('compares keys in constant time without length shortcuts', () => {
    expect(keysMatch('abc', 'abc')).toBe(true);
    expect(keysMatch('abc', 'abd')).toBe(false);
    expect(keysMatch('', 'abc')).toBe(false);
    expect(keysMatch('abc'.repeat(100), 'abc')).toBe(false);
  });

  it('normalizes usernames', () => {
    expect(normalizeUsername('  João   Silva ')).toBe('João Silva');
    expect(normalizeUsername('player_1.x-y')).toBe('player_1.x-y');
    expect(normalizeUsername('a/b')).toBeNull();
  });

  it('picks identities case-insensitively', () => {
    expect(pickIdentity('ANA', [{ identity: 'ana' }], undefined)).toBe('ANA (2)');
    expect(pickIdentity('Ana', [{ identity: 'Ana', client: 'c1' }], 'c1')).toBe('Ana');
    expect(pickIdentity('Ana', [{ identity: 'Ana', client: 'c1' }], 'c2')).toBe('Ana (2)');
  });

  it('refuses to start with a short or missing key', () => {
    expect(() => loadConfig({ SHARE_KEY: 'short', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' })).toThrow();
    expect(() => loadConfig({ LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' })).toThrow();
  });
});

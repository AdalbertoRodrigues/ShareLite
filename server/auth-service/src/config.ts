export interface Config {
  host: string;
  port: number;
  /** Shared secret that friends type into the client. */
  shareKey: string;
  livekitApiKey: string;
  livekitApiSecret: string;
  /** Internal URL used to query the LiveKit RoomService (participant list). */
  livekitInternalUrl: string;
  room: string;
  /** Fastify trustProxy setting: which hops may set X-Forwarded-For. */
  trustProxy: string | boolean;
  tokenTtlSeconds: number;
  /** Max /token requests per IP per minute (successful or not). */
  rateLimitPerMinute: number;
  /** Wrong-key attempts per IP allowed inside failureWindowMs before lockout. */
  maxFailures: number;
  failureWindowMs: number;
  lockoutMs: number;
}

const MIN_SHARE_KEY_LENGTH = 16;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid integer in ${name}: ${raw}`);
  return value;
}

function parseTrustProxy(raw: string | undefined): string | boolean {
  if (raw === undefined || raw === '') return 'loopback';
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const shareKey = required(env, 'SHARE_KEY');
  if (shareKey.length < MIN_SHARE_KEY_LENGTH) {
    throw new Error(`SHARE_KEY is too short; run scripts/generate-key.ts`);
  }
  return {
    host: env.HOST ?? '127.0.0.1',
    port: int(env, 'PORT', 3000),
    shareKey,
    livekitApiKey: required(env, 'LIVEKIT_API_KEY'),
    livekitApiSecret: required(env, 'LIVEKIT_API_SECRET'),
    livekitInternalUrl: env.LIVEKIT_INTERNAL_URL ?? 'http://127.0.0.1:7880',
    room: env.ROOM_NAME ?? 'main',
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    tokenTtlSeconds: int(env, 'TOKEN_TTL_SECONDS', 15 * 60),
    rateLimitPerMinute: int(env, 'RATE_LIMIT_PER_MINUTE', 10),
    maxFailures: int(env, 'MAX_FAILURES', 5),
    failureWindowMs: int(env, 'FAILURE_WINDOW_MS', 15 * 60_000),
    lockoutMs: int(env, 'LOCKOUT_MS', 15 * 60_000),
  };
}

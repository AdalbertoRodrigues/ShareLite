import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { Config } from './config.ts';
import { FailureTracker } from './failures.ts';
import { fingerprint, keysMatch } from './key.ts';
import { normalizeUsername, pickIdentity, type ExistingParticipant } from './identity.ts';

/** Attribute that stores the client fingerprint on each participant. */
export const CLIENT_ATTRIBUTE = 'sharelite.client';

/** The only sources a ShareLite participant may ever publish. */
export const ALLOWED_SOURCES = [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];

export type ParticipantLister = (room: string) => Promise<ExistingParticipant[]>;

export function livekitParticipantLister(config: Config): ParticipantLister {
  const client = new RoomServiceClient(
    config.livekitInternalUrl,
    config.livekitApiKey,
    config.livekitApiSecret,
  );
  return async (room) => {
    try {
      const participants = await client.listParticipants(room);
      return participants.map((p) => ({
        identity: p.identity,
        client: p.attributes?.[CLIENT_ATTRIBUTE],
      }));
    } catch (err) {
      // The room does not exist until someone joins: nobody is online.
      if (err instanceof Error && /not.?found|does not exist/i.test(err.message)) return [];
      throw err;
    }
  };
}

interface TokenBody {
  key?: unknown;
  username?: unknown;
  clientId?: unknown;
}

const RESERVATION_MS = 60_000;

export interface AppOptions {
  config: Config;
  listParticipants: ParticipantLister;
  logger?: boolean;
  now?: () => number;
}

export async function buildApp({
  config,
  listParticipants,
  logger = false,
  now = Date.now,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger ? { level: 'info' } : false,
    trustProxy: config.trustProxy,
    bodyLimit: 2048,
  });

  const failures = new FailureTracker(
    config.maxFailures,
    config.failureWindowMs,
    config.lockoutMs,
    now,
  );

  // Identities handed out recently but possibly not joined yet, so two
  // friends picking the same name at the same time still get distinct ones.
  const reservations = new Map<string, { client: string | undefined; expires: number }>();

  await app.register(rateLimit, { global: false });

  app.get('/healthz', async () => ({ ok: true }));

  app.post<{ Body: TokenBody }>(
    '/token',
    {
      config: {
        rateLimit: { max: config.rateLimitPerMinute, timeWindow: 60_000 },
      },
    },
    async (request, reply) => {
      const ip = request.ip;
      const locked = failures.lockedFor(ip);
      if (locked > 0) {
        reply.header('retry-after', Math.ceil(locked / 1000));
        return reply.code(429).send({ error: 'too_many_failures' });
      }

      const body = (request.body ?? {}) as TokenBody;
      if (typeof body.key !== 'string' || !keysMatch(body.key, config.shareKey)) {
        failures.recordFailure(ip);
        request.log.warn({ ip }, 'rejected wrong key');
        return reply.code(401).send({ error: 'invalid_key' });
      }
      failures.recordSuccess(ip);

      const username = normalizeUsername(body.username);
      if (!username) return reply.code(400).send({ error: 'invalid_username' });

      const client =
        typeof body.clientId === 'string' && body.clientId.length >= 8 && body.clientId.length <= 128
          ? fingerprint(body.clientId)
          : undefined;

      let existing: ExistingParticipant[];
      try {
        existing = await listParticipants(config.room);
      } catch (err) {
        request.log.error({ err }, 'failed to list participants');
        return reply.code(503).send({ error: 'livekit_unavailable' });
      }

      const t = now();
      for (const [identity, r] of reservations) {
        if (r.expires <= t) reservations.delete(identity);
      }
      const taken: ExistingParticipant[] = [
        ...existing,
        ...[...reservations].map(([identity, r]) => ({ identity, client: r.client })),
      ];
      const identity = pickIdentity(username, taken, client);
      reservations.set(identity.toLowerCase(), { client, expires: t + RESERVATION_MS });

      const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
        identity,
        name: identity,
        ttl: config.tokenTtlSeconds,
        attributes: client ? { [CLIENT_ATTRIBUTE]: client } : {},
      });
      token.addGrant({
        room: config.room,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        // Only screen share video and its audio. No microphone, no camera.
        canPublishSources: ALLOWED_SOURCES,
        canPublishData: false,
        canUpdateOwnMetadata: false,
      });

      return { token: await token.toJwt(), identity, room: config.room };
    },
  );

  return app;
}

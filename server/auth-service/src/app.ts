import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { Config } from './config.ts';
import { livekitParticipantLister as listerFor, TokenIssuer, type ParticipantLister } from './tokens.ts';

export { ALLOWED_SOURCES, CLIENT_ATTRIBUTE, type ParticipantLister } from './tokens.ts';

export function livekitParticipantLister(config: Config): ParticipantLister {
  return listerFor(config.livekitInternalUrl, config.livekitApiKey, config.livekitApiSecret);
}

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

  const issuer = new TokenIssuer({ ...config, listParticipants, now });

  await app.register(rateLimit, { global: false });

  app.get('/healthz', async () => ({ ok: true }));

  app.post(
    '/token',
    {
      config: {
        rateLimit: { max: config.rateLimitPerMinute, timeWindow: 60_000 },
      },
    },
    async (request, reply) => {
      const result = await issuer.issue(request.ip, request.body);
      if (result.status === 401) request.log.warn({ ip: request.ip }, 'rejected wrong key');
      if (result.status === 503) request.log.error('failed to list participants');
      for (const [name, value] of Object.entries(result.headers ?? {})) reply.header(name, value);
      return reply.code(result.status).send(result.body);
    },
  );

  return app;
}

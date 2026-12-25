// Framework-agnostic token issuing, shared by the Fastify service (VPS) and
// the desktop app's built-in host mode. No Node HTTP specifics in here.
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { FailureTracker } from './failures.ts';
import { fingerprint, keysMatch } from './key.ts';
import { normalizeUsername, pickIdentity, type ExistingParticipant } from './identity.ts';

/** Attribute that stores the client fingerprint on each participant. */
export const CLIENT_ATTRIBUTE = 'sharelite.client';

/** The only sources a ShareLite participant may ever publish. */
export const ALLOWED_SOURCES = [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];

export type ParticipantLister = (room: string) => Promise<ExistingParticipant[]>;

export function livekitParticipantLister(url: string, apiKey: string, apiSecret: string): ParticipantLister {
  const client = new RoomServiceClient(url, apiKey, apiSecret);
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

export interface TokenIssuerOptions {
  shareKey: string;
  /** Second key that only ever yields watch-only tokens (the host's browser link). */
  viewerKey?: string;
  livekitApiKey: string;
  livekitApiSecret: string;
  room: string;
  tokenTtlSeconds: number;
  maxFailures: number;
  failureWindowMs: number;
  lockoutMs: number;
  listParticipants: ParticipantLister;
  now?: () => number;
}

export interface TokenResponse {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

const RESERVATION_MS = 60_000;

export class TokenIssuer {
  private readonly options: TokenIssuerOptions;
  private readonly failures: FailureTracker;
  private readonly now: () => number;
  // Identities handed out recently but possibly not joined yet, so two
  // friends picking the same name at the same time still get distinct ones.
  private readonly reservations = new Map<string, { client: string | undefined; expires: number }>();

  constructor(options: TokenIssuerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.failures = new FailureTracker(options.maxFailures, options.failureWindowMs, options.lockoutMs, this.now);
  }

  /** Handles one POST /token body from the client at `ip`. */
  async issue(ip: string, rawBody: unknown): Promise<TokenResponse> {
    const locked = this.failures.lockedFor(ip);
    if (locked > 0) {
      return {
        status: 429,
        body: { error: 'too_many_failures' },
        headers: { 'retry-after': String(Math.ceil(locked / 1000)) },
      };
    }

    const body = (rawBody ?? {}) as { key?: unknown; username?: unknown; clientId?: unknown; role?: unknown };
    const { shareKey, viewerKey } = this.options;
    const fullKey = typeof body.key === 'string' && keysMatch(body.key, shareKey);
    const watchKey = typeof body.key === 'string' && viewerKey !== undefined && keysMatch(body.key, viewerKey);
    if (!fullKey && !watchKey) {
      this.failures.recordFailure(ip);
      return { status: 401, body: { error: 'invalid_key' } };
    }
    this.failures.recordSuccess(ip);

    const username = normalizeUsername(body.username);
    if (!username) return { status: 400, body: { error: 'invalid_username' } };

    const client =
      typeof body.clientId === 'string' && body.clientId.length >= 8 && body.clientId.length <= 128
        ? fingerprint(body.clientId)
        : undefined;

    let existing: ExistingParticipant[];
    try {
      existing = await this.options.listParticipants(this.options.room);
    } catch {
      return { status: 503, body: { error: 'livekit_unavailable' } };
    }

    const t = this.now();
    for (const [identity, r] of this.reservations) {
      if (r.expires <= t) this.reservations.delete(identity);
    }
    const taken: ExistingParticipant[] = [
      ...existing,
      ...[...this.reservations].map(([identity, r]) => ({ identity, client: r.client })),
    ];
    const identity = pickIdentity(username, taken, client);
    this.reservations.set(identity.toLowerCase(), { client, expires: t + RESERVATION_MS });

    const token = new AccessToken(this.options.livekitApiKey, this.options.livekitApiSecret, {
      identity,
      name: identity,
      ttl: this.options.tokenTtlSeconds,
      attributes: client ? { [CLIENT_ATTRIBUTE]: client } : {},
    });
    // Viewers (Android app, browser page) can only watch: no publishing at all.
    // The viewer key never grants more, whatever role the client asks for.
    const viewer = !fullKey || body.role === 'viewer';
    token.addGrant({
      room: this.options.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: !viewer,
      // Only screen share video and its audio. No microphone, no camera.
      canPublishSources: viewer ? [] : ALLOWED_SOURCES,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });

    return { status: 200, body: { token: await token.toJwt(), identity, room: this.options.room } };
  }
}

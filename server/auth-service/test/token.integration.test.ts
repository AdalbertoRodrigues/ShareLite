// End-to-end checks against a running stack (dev compose by default):
//   docker compose -f server/docker-compose.dev.yml up -d --build
//   npm --prefix server/auth-service run test:integration
// Override with STACK_URL / SHARE_KEY to target another deployment.
import { describe, expect, it } from 'vitest';

const BASE_URL = (process.env.STACK_URL || 'http://localhost:8780').replace(/\/$/, '');
const SHARE_KEY = process.env.SHARE_KEY || 'dev-share-key-not-secret-0123456789';

async function postToken(body: Record<string, unknown>) {
  return fetch(`${BASE_URL}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe(`stack at ${BASE_URL}`, () => {
  it('serves the auth health check through the proxy', async () => {
    const res = await fetch(`${BASE_URL}/healthz`);
    expect(res.status).toBe(200);
  });

  it('refuses a wrong key', async () => {
    const res = await postToken({ key: 'definitely-not-the-key', username: 'intruder' });
    expect(res.status).toBe(401);
  });

  it('issues a token that LiveKit accepts for signaling', async () => {
    const res = await postToken({ key: SHARE_KEY, username: 'integration' });
    expect(res.status).toBe(200);
    const { token, identity } = (await res.json()) as { token: string; identity: string };
    expect(identity).toMatch(/^integration/);

    // /rtc/validate is LiveKit's pre-flight for the signaling WebSocket.
    const validate = await fetch(`${BASE_URL}/rtc/validate?access_token=${encodeURIComponent(token)}`);
    expect(validate.status).toBe(200);
  });

  it('LiveKit rejects a forged token', async () => {
    const validate = await fetch(`${BASE_URL}/rtc/validate?access_token=not.a.jwt`);
    expect(validate.status).toBeGreaterThanOrEqual(400);
  });

  it('does not expose the LiveKit server API', async () => {
    const res = await fetch(`${BASE_URL}/twirp/livekit.RoomService/ListRooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(404);
  });
});

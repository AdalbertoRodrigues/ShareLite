// Login against a ShareLite server (POST /token). Shared by the desktop app
// (main process) and the Android viewer, so: no Node or Electron APIs here.
import { resolveServer } from './url';

export type LoginError =
  | 'invalid_url'
  | 'invalid_invite'
  | 'certificate_mismatch'
  | 'missing_key'
  | 'invalid_key'
  | 'invalid_username'
  | 'rate_limited'
  | 'unreachable'
  | 'server_error';

export type LoginResult =
  | {
      ok: true;
      token: string;
      identity: string;
      room: string;
      livekitUrl: string;
    }
  | {
      ok: false;
      error: LoginError;
      retryAfterSec?: number;
      detail?: string;
    };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TokenRequest {
  serverUrl: string;
  username: string;
  key: string;
  clientId: string;
  /** 'viewer' asks for a watch-only token (Android). */
  role?: 'viewer';
}

const TIMEOUT_MS = 10_000;

// AbortSignal.timeout is missing on some React Native versions.
function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error('timeout')), ms);
  return controller.signal;
}

/** Calls POST /token on the ShareLite server and maps every outcome to a LoginResult. */
export async function requestToken(fetchImpl: FetchLike, req: TokenRequest): Promise<LoginResult> {
  let endpoints;
  try {
    endpoints = resolveServer(req.serverUrl);
  } catch {
    return { ok: false, error: 'invalid_url' };
  }

  let res: Response;
  try {
    res = await fetchImpl(endpoints.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        key: req.key,
        username: req.username,
        clientId: req.clientId,
        ...(req.role ? { role: req.role } : {}),
      }),
      signal: timeoutSignal(TIMEOUT_MS),
    });
  } catch (err) {
    return {
      ok: false,
      error: 'unreachable',
      detail: err instanceof Error ? err.message : String(err),
    };
  }

  if (res.status === 401) return { ok: false, error: 'invalid_key' };
  if (res.status === 400) return { ok: false, error: 'invalid_username' };
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after'));
    return {
      ok: false,
      error: 'rate_limited',
      ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSec: retry } : {}),
    };
  }
  if (!res.ok) return { ok: false, error: 'server_error', detail: `HTTP ${res.status}` };

  try {
    const body = (await res.json()) as { token?: unknown; identity?: unknown; room?: unknown };
    if (typeof body.token !== 'string' || typeof body.identity !== 'string') {
      return { ok: false, error: 'server_error', detail: 'malformed response' };
    }
    return {
      ok: true,
      token: body.token,
      identity: body.identity,
      room: typeof body.room === 'string' ? body.room : 'main',
      livekitUrl: endpoints.livekitUrl,
    };
  } catch {
    return { ok: false, error: 'server_error', detail: 'invalid JSON' };
  }
}

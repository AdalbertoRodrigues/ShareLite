export interface ServerEndpoints {
  /** Normalized base, e.g. "https://share.example.org" (no trailing slash). */
  base: string;
  tokenUrl: string;
  /** WebSocket URL handed to livekit-client, e.g. "wss://share.example.org". */
  livekitUrl: string;
}

/**
 * Accepts what a person would type ("share.example.org", "https://share.example.org/",
 * "http://localhost:8780") and derives the token and LiveKit URLs.
 * Plain http is only allowed for local addresses (dev stack).
 */
export function resolveServer(input: string): ServerEndpoints {
  let raw = input.trim();
  if (!raw) throw new Error('empty');
  if (!/^[a-z]+:\/\//i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
  if (url.protocol === 'http:' && !isLocalHost(url.hostname)) throw new Error('insecure');
  if (url.username || url.password || url.search || url.hash) throw new Error('extra');

  const path = url.pathname.replace(/\/+$/, '');
  const base = `${url.protocol}//${url.host}${path}`;
  const ws = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return {
    base,
    tokenUrl: `${base}/token`,
    livekitUrl: `${ws}//${url.host}${path}`,
  };
}

function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '[::1]' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

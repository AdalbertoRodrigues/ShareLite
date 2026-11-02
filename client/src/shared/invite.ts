// Invite codes for servers hosted by the desktop app ("Hospedar"). One string
// carries everything a friend needs: address, port, shared key and the
// fingerprint of the host's self-signed certificate (pinned by the client).
//
//   sharelite:<base64url(JSON)>

export interface Invite {
  /** Public IP or host name of the host. */
  host: string;
  /** HTTPS/WSS port (TCP). */
  port: number;
  key: string;
  /** SHA-256 certificate fingerprint, "AB:CD:...". */
  fingerprint: string;
}

const PREFIX = 'sharelite:';
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeInvite(invite: Invite): string {
  // Fingerprint without colons keeps the code shorter.
  const payload = { v: 1, h: invite.host, p: invite.port, k: invite.key, f: invite.fingerprint.replace(/:/g, '') };
  return PREFIX + toBase64Url(JSON.stringify(payload));
}

export function looksLikeInvite(text: string): boolean {
  return text.trim().toLowerCase().startsWith(PREFIX);
}

/** Parses an invite code; returns null when it is malformed. */
export function decodeInvite(text: string): Invite | null {
  const trimmed = text.trim();
  if (!looksLikeInvite(trimmed)) return null;
  try {
    const data = JSON.parse(fromBase64Url(trimmed.slice(PREFIX.length))) as Record<string, unknown>;
    if (data.v !== 1) return null;
    const host = typeof data.h === 'string' ? data.h : '';
    const port = typeof data.p === 'number' ? data.p : 0;
    const key = typeof data.k === 'string' ? data.k : '';
    const hex = typeof data.f === 'string' ? data.f.toUpperCase() : '';
    const fingerprint = hex.match(/.{2}/g)?.join(':') ?? '';
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    if (key.length < 16 || !FINGERPRINT.test(fingerprint)) return null;
    return { host, port, key, fingerprint };
  } catch {
    return null;
  }
}

/** The server URL the client uses for an invite. */
export function inviteServerUrl(invite: Invite): string {
  return `https://${invite.host}:${invite.port}`;
}

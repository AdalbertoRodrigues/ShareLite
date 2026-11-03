// What the user typed (or a sharelite: link opened from another app) mapped
// to a server to log in to. Pure: unit tested without React Native.
import { decodeInvite, inviteServerUrl, looksLikeInvite } from '../../client/src/shared/invite';

export interface ServerTarget {
  serverUrl: string;
  /** Present for invite codes: the key travels inside the invite. */
  key?: string;
  /** Present for invite codes: the self-signed certificate to pin. */
  fingerprint?: string;
  /** Host name the fingerprint belongs to. */
  host?: string;
}

export type ParsedServer =
  { ok: true; target: ServerTarget } | { ok: false; error: 'invalid_invite' | 'empty' };

export function parseServerInput(input: string): ParsedServer {
  const text = input.trim();
  if (!text) return { ok: false, error: 'empty' };
  if (!looksLikeInvite(text)) return { ok: true, target: { serverUrl: text } };
  const invite = decodeInvite(text);
  if (!invite) return { ok: false, error: 'invalid_invite' };
  return {
    ok: true,
    target: {
      serverUrl: inviteServerUrl(invite),
      key: invite.key,
      fingerprint: invite.fingerprint,
      host: invite.host,
    },
  };
}

/**
 * A link opened from another app: "sharelite:<invite>" optionally followed
 * by "?name=<username>" (used to join right away, e.g. by the tests).
 */
export function parseInviteLink(url: string): { invite: string; name?: string } | null {
  if (!looksLikeInvite(url)) return null;
  const [invite = '', query = ''] = url.trim().split('?', 2);
  const name = new URLSearchParams(query).get('name')?.trim();
  return name ? { invite, name } : { invite };
}

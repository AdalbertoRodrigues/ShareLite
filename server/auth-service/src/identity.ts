export const MAX_USERNAME_LENGTH = 24;

const ALLOWED = /^[\p{L}\p{N} _.'-]+$/u;

/** Normalizes a user-typed name; returns null when it is not acceptable. */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name.length === 0 || [...name].length > MAX_USERNAME_LENGTH) return null;
  if (!ALLOWED.test(name)) return null;
  return name;
}

export interface ExistingParticipant {
  identity: string;
  /** Fingerprint of the client that owns this identity, if known. */
  client?: string | undefined;
}

/**
 * Picks a unique identity for `name`. An identity already owned by the same
 * client (same fingerprint) is reused so a reconnecting app keeps its name;
 * LiveKit then replaces the stale session.
 */
export function pickIdentity(
  name: string,
  existing: readonly ExistingParticipant[],
  client: string | undefined,
): string {
  const owners = new Map<string, string | undefined>();
  for (const p of existing) owners.set(p.identity.toLowerCase(), p.client);

  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? name : `${name} (${n})`;
    const key = candidate.toLowerCase();
    if (!owners.has(key)) return candidate;
    const owner = owners.get(key);
    if (client !== undefined && owner === client) return candidate;
  }
  throw new Error('Could not find a free identity');
}

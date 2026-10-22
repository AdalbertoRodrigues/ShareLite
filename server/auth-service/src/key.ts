import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time comparison of a candidate key with the shared key.
 * Both sides are hashed first so the comparison does not leak the length
 * of the real key and timingSafeEqual always sees equal-length buffers.
 */
export function keysMatch(candidate: string, expected: string): boolean {
  const a = createHash('sha256').update(candidate, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/** Short, non-reversible fingerprint of a client id (safe to expose to other participants). */
export function fingerprint(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url').slice(0, 16);
}

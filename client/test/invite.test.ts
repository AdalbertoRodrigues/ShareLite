import { describe, expect, it } from 'vitest';
import { decodeInvite, encodeInvite, inviteServerUrl, looksLikeInvite } from '../src/shared/invite';

const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
const invite = { host: '203.0.113.7', port: 7880, key: 'example-key-not-secret-0123456789abcdefghijk', fingerprint: fp };

describe('invite codes', () => {
  it('round-trips', () => {
    const code = encodeInvite(invite);
    expect(code.startsWith('sharelite:')).toBe(true);
    expect(code).not.toMatch(/[\s+/=]/);
    expect(decodeInvite(code)).toEqual(invite);
    expect(decodeInvite(`  ${code}\n`)).toEqual(invite);
    expect(looksLikeInvite(code)).toBe(true);
    expect(inviteServerUrl(invite)).toBe('https://203.0.113.7:7880');
  });

  it('accepts host names', () => {
    const named = { ...invite, host: 'meugrupo.duckdns.org' };
    expect(decodeInvite(encodeInvite(named))).toEqual(named);
  });

  it('rejects garbage and tampered codes', () => {
    expect(decodeInvite('share.example.org')).toBeNull();
    expect(decodeInvite('sharelite:not-base64-json')).toBeNull();
    expect(decodeInvite(encodeInvite({ ...invite, fingerprint: 'AB:CD' }))).toBeNull();
    expect(decodeInvite(encodeInvite({ ...invite, port: 70000 }))).toBeNull();
    expect(decodeInvite(encodeInvite({ ...invite, key: 'short' }))).toBeNull();
    expect(decodeInvite(encodeInvite({ ...invite, host: 'evil.com/path' }))).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { encodeInvite } from '../../client/src/shared/invite';
import { parseInviteLink, parseServerInput } from '../src/links';

const FP = Array.from({ length: 32 }, (_, i) =>
  (i * 7).toString(16).padStart(2, '0').toUpperCase().slice(-2),
).join(':');
const invite = encodeInvite({
  host: '177.1.2.3',
  port: 7880,
  key: 'k'.repeat(24),
  fingerprint: FP,
});

describe('parseServerInput', () => {
  it('passes plain server addresses through', () => {
    expect(parseServerInput('  share.example.org ')).toEqual({
      ok: true,
      target: { serverUrl: 'share.example.org' },
    });
  });

  it('expands an invite into address, key and pin', () => {
    expect(parseServerInput(invite)).toEqual({
      ok: true,
      target: {
        serverUrl: 'https://177.1.2.3:7880',
        key: 'k'.repeat(24),
        fingerprint: FP,
        host: '177.1.2.3',
      },
    });
  });

  it('rejects broken invites and empty input', () => {
    expect(parseServerInput(invite.slice(0, -6))).toEqual({ ok: false, error: 'invalid_invite' });
    expect(parseServerInput('   ')).toEqual({ ok: false, error: 'empty' });
  });
});

describe('parseInviteLink', () => {
  it('reads an invite link, with or without a name', () => {
    expect(parseInviteLink(invite)).toEqual({ invite });
    expect(parseInviteLink(`${invite}?name=Celular%20da%20Bia`)).toEqual({
      invite,
      name: 'Celular da Bia',
    });
  });

  it('ignores other links', () => {
    expect(parseInviteLink('https://example.org')).toBeNull();
    expect(parseInviteLink('exp+sharelite://expo-development-client')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  snapshotParticipants,
  SOURCE_SCREEN,
  SOURCE_SCREEN_AUDIO,
  type ParticipantLike,
  type PublicationLike,
} from '../src/renderer/src/lib/participants';

function participant(identity: string, pubs: PublicationLike[] = [], name?: string): ParticipantLike {
  return { identity, name, trackPublications: new Map(pubs.map((p) => [p.trackSid, p])) };
}

describe('snapshotParticipants', () => {
  it('lists the local participant first and sorts the others by name', () => {
    const view = snapshotParticipants(participant('Zé'), [participant('carla'), participant('Bruno')]);
    expect(view.map((p) => p.identity)).toEqual(['Zé', 'Bruno', 'carla']);
    expect(view[0]?.isLocal).toBe(true);
    expect(view.slice(1).every((p) => !p.isLocal)).toBe(true);
  });

  it('detects screen shares with and without audio, including several at once', () => {
    const view = snapshotParticipants(participant('me'), [
      participant('a', [
        { trackSid: 'TR_v1', source: SOURCE_SCREEN },
        { trackSid: 'TR_a1', source: SOURCE_SCREEN_AUDIO },
      ]),
      participant('b', [{ trackSid: 'TR_v2', source: SOURCE_SCREEN }]),
      participant('c'),
    ]);
    expect(view.find((p) => p.identity === 'a')?.share).toEqual({ videoSid: 'TR_v1', audioSid: 'TR_a1' });
    expect(view.find((p) => p.identity === 'b')?.share).toEqual({ videoSid: 'TR_v2', audioSid: null });
    expect(view.find((p) => p.identity === 'c')?.share).toBeNull();
  });

  it('ignores audio without a screen video', () => {
    const view = snapshotParticipants(participant('me'), [
      participant('x', [{ trackSid: 'TR_a', source: SOURCE_SCREEN_AUDIO }]),
    ]);
    expect(view[1]?.share).toBeNull();
  });
});

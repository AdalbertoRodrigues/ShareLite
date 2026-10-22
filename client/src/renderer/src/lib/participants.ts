// Pure view-model of the room, decoupled from livekit-client classes so it can
// be unit tested with plain objects.

/** Track.Source values from livekit-client (kept as strings on purpose). */
export const SOURCE_SCREEN = 'screen_share';
export const SOURCE_SCREEN_AUDIO = 'screen_share_audio';

export interface PublicationLike {
  trackSid: string;
  source: string;
  isMuted?: boolean;
}

export interface ParticipantLike {
  identity: string;
  name?: string | undefined;
  trackPublications: ReadonlyMap<string, PublicationLike>;
}

export interface ShareInfo {
  videoSid: string;
  audioSid: string | null;
}

export interface ParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  share: ShareInfo | null;
}

function shareOf(p: ParticipantLike): ShareInfo | null {
  let video: PublicationLike | undefined;
  let audio: PublicationLike | undefined;
  for (const pub of p.trackPublications.values()) {
    if (pub.source === SOURCE_SCREEN) video = pub;
    else if (pub.source === SOURCE_SCREEN_AUDIO) audio = pub;
  }
  if (!video) return null;
  return { videoSid: video.trackSid, audioSid: audio?.trackSid ?? null };
}

export function snapshotParticipants(
  local: ParticipantLike,
  remotes: Iterable<ParticipantLike>,
): ParticipantView[] {
  const view = (p: ParticipantLike, isLocal: boolean): ParticipantView => ({
    identity: p.identity,
    name: p.name || p.identity,
    isLocal,
    share: shareOf(p),
  });
  const others = [...remotes]
    .map((p) => view(p, false))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  return [view(local, true), ...others];
}

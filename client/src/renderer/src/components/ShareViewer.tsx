import { useEffect, useRef, useState } from 'react';
import {
  RoomEvent,
  Track,
  type RemoteAudioTrack,
  type RemoteParticipant,
  type RemoteTrackPublication,
  type RemoteVideoTrack,
  type Room,
} from 'livekit-client';
import { StatsOverlay, useTrackStats } from './StatsOverlay';

interface Props {
  room: Room;
  identity: string;
  showStats: boolean;
  onClose(): void;
}

function publications(p: RemoteParticipant | undefined) {
  return {
    video: p?.getTrackPublication(Track.Source.ScreenShare) as RemoteTrackPublication | undefined,
    audio: p?.getTrackPublication(Track.Source.ScreenShareAudio) as RemoteTrackPublication | undefined,
  };
}

export function ShareViewer({ room, identity, showStats, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoTrack, setVideoTrack] = useState<RemoteVideoTrack | undefined>();
  const [audioTrack, setAudioTrack] = useState<RemoteAudioTrack | undefined>();
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const participant = room.remoteParticipants.get(identity);
  const name = participant?.name || identity;

  // Subscribe while the viewer is open; unsubscribe on close.
  useEffect(() => {
    const update = () => {
      const p = room.remoteParticipants.get(identity);
      const { video, audio } = publications(p);
      if (video && !video.isSubscribed) video.setSubscribed(true);
      if (audio && !audio.isSubscribed) audio.setSubscribed(true);
      setVideoTrack(video?.videoTrack as RemoteVideoTrack | undefined);
      setAudioTrack(audio?.audioTrack as RemoteAudioTrack | undefined);
    };
    update();
    const events = [RoomEvent.TrackPublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackUnpublished] as const;
    for (const e of events) room.on(e, update);
    return () => {
      for (const e of events) room.off(e, update);
      const { video, audio } = publications(room.remoteParticipants.get(identity));
      video?.setSubscribed(false);
      audio?.setSubscribed(false);
    };
  }, [room, identity]);

  useEffect(() => {
    const el = videoRef.current;
    if (!videoTrack || !el) return;
    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
    };
  }, [videoTrack]);

  useEffect(() => {
    if (!audioTrack) return;
    const el = audioTrack.attach();
    el.dataset.sharelite = identity;
    document.body.appendChild(el);
    return () => {
      audioTrack.detach(el);
      el.remove();
    };
  }, [audioTrack, identity]);

  useEffect(() => {
    audioTrack?.setVolume(muted ? 0 : volume);
  }, [audioTrack, volume, muted]);

  const stats = useTrackStats(videoTrack, 'inbound', showStats);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void containerRef.current?.requestFullscreen();
  };

  return (
    <div className="viewer" ref={containerRef} data-testid="viewer" data-identity={identity}>
      <video ref={videoRef} autoPlay playsInline muted onDoubleClick={toggleFullscreen} />
      {!videoTrack && <div className="viewer-loading muted">Carregando a transmissão…</div>}
      {showStats && <StatsOverlay stats={stats} />}
      <div className="viewer-bar">
        <span className="viewer-name">{name}</span>
        {audioTrack ? (
          <label className="volume" title="Volume deste compartilhamento">
            <button type="button" className="icon-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Ativar som' : 'Silenciar'}>
              {muted || volume === 0 ? '🔇' : '🔊'}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              aria-label="Volume"
            />
          </label>
        ) : (
          <span className="muted small">sem áudio</span>
        )}
        <button type="button" className="icon-btn" onClick={toggleFullscreen} aria-label="Tela cheia" title="Tela cheia (duplo clique)">
          ⛶
        </button>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar" title="Fechar">
          ✕
        </button>
      </div>
    </div>
  );
}

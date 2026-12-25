import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionState } from 'livekit-client';
import type { AudioStatus, AudioSupport } from '../../../shared/audio';
import { startShareAudio, type ActiveAudio } from '../lib/audioShare';
import { startScreenShare, type ActiveShare } from '../lib/screenShare';
import type { ShareOptions } from '../lib/shareConfig';
import { useRoom } from '../lib/useRoom';
import { AudioStatusLine } from './AudioStatusLine';
import type { Session } from './LoginView';
import { ParticipantList } from './ParticipantList';
import { SharePicker } from './SharePicker';
import { ShareViewer } from './ShareViewer';
import { StatsOverlay, useTrackStats } from './StatsOverlay';

interface Props {
  session: Session;
  /** Invite code when this PC is hosting the room. */
  invite?: string | null;
  /** Watch-only browser link when this PC is hosting. */
  webLink?: string | null;
  onLeave(reason?: string): void;
}

const CONNECTION_LABEL: Record<ConnectionState, string> = {
  [ConnectionState.Connecting]: 'Conectando…',
  [ConnectionState.Connected]: 'Conectado',
  [ConnectionState.Reconnecting]: 'Reconectando…',
  [ConnectionState.SignalReconnecting]: 'Reconectando…',
  [ConnectionState.Disconnected]: 'Desconectado',
};

interface ActiveSession {
  video: ActiveShare;
  audio: ActiveAudio | null;
}

export function RoomView({ session, invite, webLink, onLeave }: Props) {
  const { room, connection, participants, error, ended } = useRoom(session.livekitUrl, session.token);
  const [open, setOpen] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [share, setShare] = useState<ActiveSession | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [audioSupport, setAudioSupport] = useState<AudioSupport | null>(null);
  const [audioStatus, setAudioStatus] = useState<AudioStatus | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const shareRef = useRef<ActiveSession | null>(null);

  useEffect(() => {
    if (error) onLeave(`Falha ao conectar na sala: ${error}`);
    else if (ended) onLeave(ended);
  }, [error, ended, onLeave]);

  useEffect(() => {
    void window.sharelite.audioSupport().then(setAudioSupport);
    return window.sharelite.onAudioStatus(setAudioStatus);
  }, []);

  // Close viewers whose share ended or whose owner left.
  useEffect(() => {
    const sharing = new Set(participants.filter((p) => p.share && !p.isLocal).map((p) => p.identity));
    setOpen((list) => (list.every((id) => sharing.has(id)) ? list : list.filter((id) => sharing.has(id))));
  }, [participants]);

  const stopShare = useCallback(async () => {
    const current = shareRef.current;
    shareRef.current = null;
    setShare(null);
    setAudioStatus(null);
    setAudioError(null);
    await current?.audio?.stop().catch(() => undefined);
    await current?.video.stop().catch(() => undefined);
  }, []);

  // Stop sharing when leaving the room.
  useEffect(() => () => void stopShare(), [stopShare]);

  const openShare = useCallback((identity: string) => {
    setOpen((list) => (list.includes(identity) ? list : [...list, identity]));
  }, []);

  async function start(options: ShareOptions) {
    if (!room) return;
    setPicking(false);
    setStarting(true);
    setShareError(null);
    setAudioError(null);
    setAudioStatus(null);
    try {
      // The window/screen going away ends the whole share (video and audio).
      const video = await startScreenShare(room, options, () => void stopShare());
      const active: ActiveSession = { video, audio: null };
      shareRef.current = active;
      setShare(active);
      if (options.audio) {
        try {
          active.audio = await startShareAudio(room, options.sourceKind, options.sourceId);
          if (shareRef.current === active) setShare({ ...active });
          else await active.audio.stop();
        } catch (err) {
          setAudioError(`Compartilhando sem áudio: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      setShareError(`Não foi possível compartilhar: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStarting(false);
    }
  }

  const ownStats = useTrackStats(share?.video.video, 'outbound', showStats);
  const sharingOthers = participants.filter((p) => p.share && !p.isLocal);
  const connected = connection === ConnectionState.Connected;

  return (
    <div className="room">
      <aside className="sidebar">
        <header className="sidebar-header">
          <strong>ShareLite</strong>
          <span className={`status ${connection}`} data-testid="connection">
            {CONNECTION_LABEL[connection]}
          </span>
        </header>
        {invite && (
          <div className="hosting" data-testid="hosting">
            <span>🖥 Você está hospedando</span>
            <button type="button" className="link" onClick={() => void navigator.clipboard.writeText(invite)}>
              Copiar convite
            </button>
            {webLink && (
              <button type="button" className="link" onClick={() => void navigator.clipboard.writeText(webLink)}>
                Copiar link do navegador
              </button>
            )}
          </div>
        )}
        <h2 className="section-title">Online ({participants.length})</h2>
        <ParticipantList participants={participants} openShares={open} onOpenShare={openShare} />
        <footer className="sidebar-footer">
          {share ? (
            <button type="button" className="danger" onClick={() => void stopShare()}>
              Parar de compartilhar
            </button>
          ) : (
            <button type="button" className="primary" disabled={!connected || starting} onClick={() => setPicking(true)}>
              {starting ? 'Iniciando…' : 'Compartilhar'}
            </button>
          )}
          <button type="button" aria-pressed={showStats} onClick={() => setShowStats((s) => !s)} title="Mostrar RTT, bitrate e fps">
            Estatísticas
          </button>
          <button type="button" onClick={() => onLeave()}>
            Sair
          </button>
        </footer>
      </aside>

      <main className="stage">
        {share && (
          <div className="own-share" data-testid="own-share">
            <div className="own-share-row">
              <span className="badge live">Ao vivo</span>
              <span className="own-share-name">{share.video.options.sourceName}</span>
              <span className="muted">
                {share.video.options.resolution} · {share.video.options.fps} fps · {share.video.codec.toUpperCase()} ·{' '}
                {share.video.options.content === 'motion' ? 'Jogo/vídeo' : 'Texto/código'}
              </span>
              {showStats && <StatsOverlay stats={ownStats} />}
            </div>
            <AudioStatusLine enabled={share.video.options.audio} status={audioStatus} error={audioError} />
          </div>
        )}
        {shareError && (
          <p className="error banner" role="alert">
            {shareError}
          </p>
        )}

        {open.length > 0 && room ? (
          <div className={`viewers count-${Math.min(open.length, 4)}`}>
            {open.map((identity) => (
              <ShareViewer
                key={identity}
                room={room}
                identity={identity}
                showStats={showStats}
                onClose={() => setOpen((list) => list.filter((id) => id !== identity))}
              />
            ))}
          </div>
        ) : (
          <div className="empty">
            {sharingOthers.length === 0 ? (
              <p>Ninguém está compartilhando no momento.</p>
            ) : (
              <p>
                {sharingOthers.length === 1 ? '1 pessoa compartilhando' : `${sharingOthers.length} pessoas compartilhando`}.
                Clique em “Assistir” na lista.
              </p>
            )}
          </div>
        )}
      </main>

      {picking && (
        <SharePicker
          audioAvailable={audioSupport ? audioSupport.supported : null}
          audioUnavailableReason={audioSupport?.reason}
          onCancel={() => setPicking(false)}
          onStart={(o) => void start(o)}
        />
      )}
    </div>
  );
}

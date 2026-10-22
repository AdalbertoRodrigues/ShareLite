import { useCallback, useEffect, useState } from 'react';
import { ConnectionState } from 'livekit-client';
import { startScreenShare, type ActiveShare } from '../lib/screenShare';
import type { ShareOptions } from '../lib/shareConfig';
import { useRoom } from '../lib/useRoom';
import type { Session } from './LoginView';
import { ParticipantList } from './ParticipantList';
import { SharePicker } from './SharePicker';
import { ShareViewer } from './ShareViewer';
import { StatsOverlay, useTrackStats } from './StatsOverlay';

interface Props {
  session: Session;
  onLeave(reason?: string): void;
}

const CONNECTION_LABEL: Record<ConnectionState, string> = {
  [ConnectionState.Connecting]: 'Conectando…',
  [ConnectionState.Connected]: 'Conectado',
  [ConnectionState.Reconnecting]: 'Reconectando…',
  [ConnectionState.SignalReconnecting]: 'Reconectando…',
  [ConnectionState.Disconnected]: 'Desconectado',
};

export function RoomView({ session, onLeave }: Props) {
  const { room, connection, participants, error, ended } = useRoom(session.livekitUrl, session.token);
  const [open, setOpen] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [share, setShare] = useState<ActiveShare | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [showStats, setShowStats] = useState(false);

  useEffect(() => {
    if (error) onLeave(`Falha ao conectar na sala: ${error}`);
    else if (ended) onLeave(ended);
  }, [error, ended, onLeave]);

  // Close viewers whose share ended or whose owner left.
  useEffect(() => {
    const sharing = new Set(participants.filter((p) => p.share && !p.isLocal).map((p) => p.identity));
    setOpen((list) => (list.every((id) => sharing.has(id)) ? list : list.filter((id) => sharing.has(id))));
  }, [participants]);

  // Stop sharing when leaving the room.
  useEffect(() => {
    return () => {
      void share?.stop();
    };
  }, [share]);

  const openShare = useCallback((identity: string) => {
    setOpen((list) => (list.includes(identity) ? list : [...list, identity]));
  }, []);

  async function start(options: ShareOptions) {
    if (!room) return;
    setPicking(false);
    setStarting(true);
    setShareError(null);
    try {
      const active = await startScreenShare(room, options, () => setShare(null));
      setShare(active);
    } catch (err) {
      setShareError(`Não foi possível compartilhar: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    const current = share;
    setShare(null);
    await current?.stop();
  }

  const ownStats = useTrackStats(share?.video, 'outbound', showStats);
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
        <h2 className="section-title">Online ({participants.length})</h2>
        <ParticipantList participants={participants} openShares={open} onOpenShare={openShare} />
        <footer className="sidebar-footer">
          {share ? (
            <button type="button" className="danger" onClick={() => void stop()}>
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
            <span className="badge live">Ao vivo</span>
            <span className="own-share-name">{share.options.sourceName}</span>
            <span className="muted">
              {share.options.resolution} · {share.options.fps} fps · {share.codec.toUpperCase()} ·{' '}
              {share.options.content === 'motion' ? 'Jogo/vídeo' : 'Texto/código'}
            </span>
            {showStats && <StatsOverlay stats={ownStats} />}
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
          audioAvailable={false}
          audioUnavailableReason="Áudio chega numa próxima versão."
          onCancel={() => setPicking(false)}
          onStart={(o) => void start(o)}
        />
      )}
    </div>
  );
}

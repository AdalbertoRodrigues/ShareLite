import { useEffect, useRef, useState } from 'react';
import { ConnectionState, RoomEvent } from 'livekit-client';
import { ParticipantList } from '../components/ParticipantList';
import { ShareViewer } from '../components/ShareViewer';
import { useRoom } from '../lib/useRoom';

interface Props {
  session: { livekitUrl: string; token: string };
  onLeave(reason?: string): void;
}

const CONNECTION_LABEL: Record<ConnectionState, string> = {
  [ConnectionState.Connecting]: 'Conectando…',
  [ConnectionState.Connected]: 'Conectado',
  [ConnectionState.Reconnecting]: 'Reconectando…',
  [ConnectionState.SignalReconnecting]: 'Reconectando…',
  [ConnectionState.Disconnected]: 'Desconectado',
};

export function WebRoom({ session, onLeave }: Props) {
  const { room, connection, participants, error, ended } = useRoom(session.livekitUrl, session.token);
  const [open, setOpen] = useState<string[]>([]);
  const [showStats, setShowStats] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (error) onLeave(`Não foi possível conectar à sala. As portas de quem hospeda podem estar fechadas. (${error})`);
    else if (ended) onLeave(ended);
  }, [error, ended, onLeave]);

  // Close viewers whose share ended; open a new share by itself when it is the
  // only one. Each share opens on its own once, so closing it sticks.
  useEffect(() => {
    const shares = participants.filter((p) => p.share && !p.isLocal);
    const only = shares.length === 1 ? shares[0] : undefined;
    const fresh = only?.share && !seen.current.has(only.share.videoSid) ? only.identity : null;
    for (const p of shares) seen.current.add(p.share!.videoSid);
    setOpen((list) => {
      const next = list.filter((id) => shares.some((p) => p.identity === id));
      if (fresh && !next.includes(fresh)) next.push(fresh);
      return next.length === list.length && next.every((id, i) => id === list[i]) ? list : next;
    });
  }, [participants]);

  // Browsers may hold the sound until the person clicks something.
  useEffect(() => {
    if (!room) return;
    const update = () => setSoundBlocked(!room.canPlaybackAudio);
    update();
    room.on(RoomEvent.AudioPlaybackStatusChanged, update);
    return () => {
      room.off(RoomEvent.AudioPlaybackStatusChanged, update);
    };
  }, [room]);

  const sharing = participants.some((p) => p.share && !p.isLocal);

  return (
    <div className="room web-room">
      <aside className="sidebar">
        <header className="sidebar-header">
          <strong>ShareLite</strong>
          <span className={`status ${connection}`} data-testid="connection">
            {CONNECTION_LABEL[connection]}
          </span>
        </header>
        <h2 className="section-title">Online ({participants.length})</h2>
        <ParticipantList
          participants={participants}
          openShares={open}
          onOpenShare={(id) => setOpen((list) => (list.includes(id) ? list : [...list, id]))}
        />
        <footer className="sidebar-footer">
          <button type="button" aria-pressed={showStats} onClick={() => setShowStats((s) => !s)}>
            Estatísticas
          </button>
          <button type="button" onClick={() => onLeave()}>
            Sair
          </button>
        </footer>
      </aside>
      <main className="stage">
        {soundBlocked && (
          <button type="button" className="primary sound-blocked" onClick={() => void room?.startAudio()}>
            🔊 Ativar o som
          </button>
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
            <p>{sharing ? 'Clique em “Assistir” na lista.' : 'Ninguém está compartilhando no momento. A transmissão abre aqui quando começar.'}</p>
          </div>
        )}
      </main>
    </div>
  );
}

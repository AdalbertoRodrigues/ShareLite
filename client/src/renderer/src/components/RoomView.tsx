import { useEffect, useState } from 'react';
import { ConnectionState } from 'livekit-client';
import { useRoom } from '../lib/useRoom';
import type { Session } from './LoginView';
import { ParticipantList } from './ParticipantList';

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
  const { connection, participants, error, ended } = useRoom(session.livekitUrl, session.token);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (error) onLeave(`Falha ao conectar na sala: ${error}`);
    else if (ended) onLeave(ended);
  }, [error, ended, onLeave]);

  const sharing = participants.filter((p) => p.share);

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
        <ParticipantList participants={participants} selected={selected} onOpenShare={setSelected} />
        <footer className="sidebar-footer">
          <button type="button" onClick={() => onLeave()}>
            Sair
          </button>
        </footer>
      </aside>

      <main className="stage">
        {sharing.length === 0 ? (
          <div className="empty">
            <p>Ninguém está compartilhando no momento.</p>
          </div>
        ) : (
          <div className="empty">
            <p>
              {sharing.length === 1 ? '1 pessoa compartilhando' : `${sharing.length} pessoas compartilhando`}.
              Clique em “Assistir” na lista.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

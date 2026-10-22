import type { ParticipantView } from '../lib/participants';

interface Props {
  participants: ParticipantView[];
  openShares: readonly string[];
  onOpenShare(identity: string): void;
}

export function ParticipantList({ participants, openShares, onOpenShare }: Props) {
  return (
    <ul className="participants" aria-label="Participantes online">
      {participants.map((p) => {
        const watching = openShares.includes(p.identity);
        return (
          <li
            key={p.identity}
            className={`participant${p.share ? ' sharing' : ''}${watching ? ' selected' : ''}`}
            data-identity={p.identity}
          >
            <span className="avatar" aria-hidden>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="name">
              {p.name}
              {p.isLocal && <span className="muted"> (você)</span>}
            </span>
            {p.share &&
              (p.isLocal ? (
                <span className="badge live">Ao vivo</span>
              ) : (
                <button
                  type="button"
                  className="badge watch"
                  disabled={watching}
                  onClick={() => onOpenShare(p.identity)}
                  title={p.share.audioSid ? 'Com áudio' : 'Sem áudio'}
                >
                  {watching ? 'Assistindo' : p.share.audioSid ? 'Assistir 🔊' : 'Assistir'}
                </button>
              ))}
          </li>
        );
      })}
    </ul>
  );
}

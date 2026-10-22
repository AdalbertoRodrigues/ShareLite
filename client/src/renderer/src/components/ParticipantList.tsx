import type { ParticipantView } from '../lib/participants';

interface Props {
  participants: ParticipantView[];
  selected: string | null;
  onOpenShare(identity: string): void;
}

export function ParticipantList({ participants, selected, onOpenShare }: Props) {
  return (
    <ul className="participants" aria-label="Participantes online">
      {participants.map((p) => (
        <li
          key={p.identity}
          className={`participant${p.share ? ' sharing' : ''}${selected === p.identity ? ' selected' : ''}`}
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
              <button type="button" className="badge watch" onClick={() => onOpenShare(p.identity)}>
                {p.share.audioSid ? 'Assistir 🔊' : 'Assistir'}
              </button>
            ))}
        </li>
      ))}
    </ul>
  );
}

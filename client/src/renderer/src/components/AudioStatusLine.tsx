import type { AudioProcess, AudioStatus } from '../../../shared/audio';

/** "Discord.exe" -> "Discord"; groups repeated names ("chrome ×2"). */
function summarize(list: AudioProcess[]): string {
  const counts = new Map<string, number>();
  for (const p of list) {
    const name = p.name.replace(/\.exe$/i, '');
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ');
}

const ERRORS: Record<string, string> = {
  excluded: 'Áudio desativado: este aplicativo está na lista de exclusão.',
  window_closed: 'A janela foi fechada; sem áudio.',
  worker_crashed: 'O módulo de áudio parou. Pare e compartilhe de novo.',
};

interface Props {
  enabled: boolean;
  status: AudioStatus | null;
  error: string | null;
}

export function AudioStatusLine({ enabled, status, error }: Props) {
  if (!enabled) return <div className="audio-line muted" data-testid="audio-status">Sem áudio</div>;
  if (error) return <div className="audio-line warning" data-testid="audio-status">{error}</div>;
  if (!status) return <div className="audio-line muted" data-testid="audio-status">Iniciando áudio…</div>;
  return (
    <div className="audio-line" data-testid="audio-status">
      {status.error ? (
        <span className="warning">{ERRORS[status.error] ?? status.error}</span>
      ) : (
        <span>
          🔊 Áudio de: <b data-testid="audio-included">{status.included.length ? summarize(status.included) : 'nenhum app tocando'}</b>
        </span>
      )}
      <span className="muted">
        {' '}
        · Excluídos: <span data-testid="audio-excluded">{summarize(status.excluded) || 'nenhum'}</span>
      </span>
      {status.blocked.length > 0 && (
        <span className="warning" title="Esses apps não são capturados porque a árvore de processos deles contém um processo excluído.">
          {' '}
          · Bloqueados por segurança: {summarize(status.blocked)}
        </span>
      )}
    </div>
  );
}

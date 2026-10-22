import { useEffect, useState } from 'react';
import type { ExcludedConfig } from '../../../shared/ipc';

/** Edits the list of executables whose audio is never transmitted (screen mode). */
export function ExclusionEditor() {
  const [config, setConfig] = useState<ExcludedConfig | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');

  useEffect(() => {
    void window.sharelite.getExcludedProcesses().then(setConfig);
  }, []);

  if (!config) return null;

  async function save(names: string[]) {
    const next = await window.sharelite.setExcludedProcesses(names);
    setConfig(next);
    setEditing(false);
  }

  return (
    <div className="exclusions small">
      <span className="muted">Nunca transmitir o áudio de: </span>
      {editing ? (
        <>
          <input
            aria-label="Processos excluídos"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Discord.exe, Spotify.exe"
          />
          <button type="button" onClick={() => void save(text.split(/[,;\n]/))}>
            Salvar
          </button>
          <button type="button" className="link" onClick={() => void save(config.defaults)}>
            Restaurar padrão
          </button>
        </>
      ) : (
        <>
          <b>{[...config.names, 'ShareLite'].join(', ')}</b>{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setText(config.names.join(', '));
              setEditing(true);
            }}
          >
            Editar
          </button>
        </>
      )}
    </div>
  );
}

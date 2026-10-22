import { useCallback, useEffect, useState } from 'react';
import type { CaptureSource } from '../../../shared/ipc';
import type { ContentKind, FrameRate, Resolution, ShareOptions } from '../lib/shareConfig';
import { ExclusionEditor } from './ExclusionEditor';

interface Props {
  /** Null while unknown; false when Windows lacks process loopback. */
  audioAvailable: boolean | null;
  audioUnavailableReason?: string | undefined;
  onCancel(): void;
  onStart(options: ShareOptions): void;
}

type Tab = 'window' | 'screen';

export function SharePicker({ audioAvailable, audioUnavailableReason, onCancel, onStart }: Props) {
  const [tab, setTab] = useState<Tab>('window');
  const [sources, setSources] = useState<CaptureSource[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [resolution, setResolution] = useState<Resolution>('1080p');
  const [fps, setFps] = useState<FrameRate>(60);
  const [content, setContent] = useState<ContentKind>('motion');
  const [audio, setAudio] = useState(true);

  const refresh = useCallback(() => {
    void window.sharelite.listSources().then(setSources);
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const visible = (sources ?? []).filter((s) => s.kind === tab);
  const chosen = sources?.find((s) => s.id === selected) ?? null;
  const audioOn = audio && audioAvailable === true;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal aria-label="Escolher o que compartilhar">
      <div className="modal card picker">
        <header className="picker-header">
          <h2>Compartilhar</h2>
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'window'} onClick={() => setTab('window')}>
              Janelas
            </button>
            <button type="button" role="tab" aria-selected={tab === 'screen'} onClick={() => setTab('screen')}>
              Telas
            </button>
          </div>
        </header>

        <div className="sources" data-testid="sources">
          {sources === null && <p className="muted">Carregando…</p>}
          {sources !== null && visible.length === 0 && <p className="muted">Nada para mostrar aqui.</p>}
          {visible.map((s) => (
            <button
              type="button"
              key={s.id}
              className={`source${selected === s.id ? ' selected' : ''}`}
              onClick={() => setSelected(s.id)}
              onDoubleClick={() => setSelected(s.id)}
              title={s.name}
              data-source-name={s.name}
            >
              <div className="thumb">{s.thumbnail ? <img src={s.thumbnail} alt="" /> : <span className="muted">Sem prévia</span>}</div>
              <div className="source-name">
                {s.icon && <img src={s.icon} alt="" className="icon" />}
                <span>{s.name}</span>
              </div>
            </button>
          ))}
        </div>

        <div className="options">
          <fieldset>
            <legend>Resolução</legend>
            {(['720p', '1080p'] as const).map((r) => (
              <label key={r}>
                <input type="radio" name="res" checked={resolution === r} onChange={() => setResolution(r)} /> {r}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Quadros</legend>
            {([30, 60] as const).map((f) => (
              <label key={f}>
                <input type="radio" name="fps" checked={fps === f} onChange={() => setFps(f)} /> {f} fps
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Conteúdo</legend>
            <label>
              <input type="radio" name="content" checked={content === 'motion'} onChange={() => setContent('motion')} />{' '}
              Jogo/vídeo
            </label>
            <label>
              <input type="radio" name="content" checked={content === 'detail'} onChange={() => setContent('detail')} />{' '}
              Texto/código
            </label>
          </fieldset>
          <fieldset>
            <legend>Áudio</legend>
            <label title={audioUnavailableReason}>
              <input
                type="checkbox"
                name="audio"
                checked={audioOn}
                disabled={audioAvailable !== true}
                onChange={(e) => setAudio(e.target.checked)}
              />{' '}
              {tab === 'window' ? 'Áudio da janela' : 'Áudio do PC (sem Discord)'}
            </label>
            {audioAvailable === false && (
              <p className="warning small">{audioUnavailableReason ?? 'Áudio indisponível neste Windows.'}</p>
            )}
          </fieldset>
        </div>

        {audioAvailable === true && (
          <>
            <ExclusionEditor />
            {audioOn && tab === 'screen' && (
              <p className="muted small hint">
                Discord no navegador não pode ser separado das outras abas: use o app do Discord.
              </p>
            )}
          </>
        )}

        <footer className="picker-footer">
          <button type="button" onClick={onCancel}>
            Cancelar
          </button>
          <button
            type="button"
            className="primary"
            disabled={!chosen}
            onClick={() =>
              chosen &&
              onStart({
                sourceId: chosen.id,
                sourceKind: chosen.kind,
                sourceName: chosen.name,
                resolution,
                fps,
                content,
                audio: audioOn,
              })
            }
          >
            Compartilhar
          </button>
        </footer>
      </div>
    </div>
  );
}

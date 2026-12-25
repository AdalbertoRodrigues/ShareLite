import { useCallback, useState, type FormEvent } from 'react';
import { requestToken, type LoginError, type LoginResult } from '../../../shared/login';
import { WebRoom } from './WebRoom';

const STALE = 'Este link não vale mais. Peça um novo a quem está hospedando.';

const ERRORS: Partial<Record<LoginError, string>> = {
  invalid_key: STALE,
  invalid_username: 'Nome inválido: use até 24 letras, números, espaço, ponto, hífen ou _.',
  unreachable: 'Não foi possível falar com o servidor. Confira se quem hospeda está com o ShareLite aberto.',
};

function describe(result: Extract<LoginResult, { ok: false }>): string {
  if (result.error === 'rate_limited') {
    return `Muitas tentativas. Tente de novo em ${Math.ceil((result.retryAfterSec ?? 60) / 60)} min.`;
  }
  return ERRORS[result.error] ?? 'O servidor respondeu com erro. Tente de novo em instantes.';
}

// Storage can be blocked by the browser: the page works without it.
function stored(name: string): string {
  try {
    return localStorage.getItem(name) ?? '';
  } catch {
    return '';
  }
}
function store(name: string, value: string): void {
  try {
    localStorage.setItem(name, value);
  } catch {
    // ignored
  }
}

/** Lets a page reload take the same name back instead of becoming "Ana 2". */
function clientId(): string {
  let id = stored('sharelite.client');
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    store('sharelite.client', id);
  }
  return id;
}

export function WebApp({ viewerKey }: { viewerKey: string }) {
  const [session, setSession] = useState<Extract<LoginResult, { ok: true }> | null>(null);
  const [name, setName] = useState(() => stored('sharelite.name'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(viewerKey ? null : 'Link incompleto. Copie o link inteiro de novo.');

  const leave = useCallback((reason?: string) => {
    setSession(null);
    setError(reason ?? null);
  }, []);

  async function enter(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const username = name.trim();
      const result = await requestToken((url, init) => fetch(url, init), {
        serverUrl: window.location.origin,
        username,
        key: viewerKey,
        clientId: clientId(),
        role: 'viewer',
      });
      if (result.ok) {
        store('sharelite.name', username);
        setSession(result);
      } else {
        setError(describe(result));
      }
    } finally {
      setBusy(false);
    }
  }

  if (session) return <WebRoom session={session} onLeave={leave} />;

  return (
    <main className="login">
      <form className="card login-card web-login" onSubmit={(e) => void enter(e)}>
        <h1>ShareLite</h1>
        <p className="muted">Assista às telas compartilhadas direto no navegador.</p>
        <label>
          Seu nome
          <input name="username" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoFocus required />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy || !viewerKey}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { looksLikeInvite } from '../../../shared/invite';
import type { LoginError, LoginResult, SavedLogin } from '../../../shared/ipc';

export interface Session {
  token: string;
  identity: string;
  room: string;
  livekitUrl: string;
}

const ERRORS: Record<LoginError, string> = {
  invalid_url: 'URL do servidor inválida. Exemplo: share.seudominio.com',
  invalid_invite: 'Código de convite inválido. Copie o código inteiro de novo.',
  certificate_mismatch:
    'O servidor não é o mesmo do convite (o certificado não confere). Peça um convite novo a quem hospeda.',
  missing_key: 'Informe a chave de acesso.',
  invalid_key: 'Chave incorreta.',
  invalid_username: 'Nome inválido: use até 24 letras, números, espaço, ponto, hífen ou _.',
  rate_limited: 'Muitas tentativas. Aguarde um pouco e tente de novo.',
  unreachable: 'Não foi possível falar com o servidor. Confira a URL e sua conexão.',
  server_error: 'O servidor respondeu com erro. Tente de novo em instantes.',
};

function describe(result: Extract<LoginResult, { ok: false }>): string {
  let text = ERRORS[result.error];
  if (result.error === 'rate_limited' && result.retryAfterSec) {
    text = `Muitas tentativas. Tente de novo em ${Math.ceil(result.retryAfterSec / 60)} min.`;
  }
  return text;
}

interface Props {
  notice: string | null;
  onLoggedIn(session: Session): void;
  onHost(): void;
}

export function LoginView({ notice, onLoggedIn, onHost }: Props) {
  const [saved, setSaved] = useState<SavedLogin | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.sharelite.getSavedLogin().then((s) => {
      setSaved(s);
      setServerUrl(s.serverUrl);
      setUsername(s.username);
      setRemember(s.remember && s.canStoreKey);
    });
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await window.sharelite.login({
        serverUrl,
        username,
        remember,
        ...(key && !isInvite ? { key } : {}),
      });
      if (result.ok) {
        setKey('');
        onLoggedIn(result);
      } else {
        setError(describe(result));
        if (result.error === 'invalid_key') setSaved((s) => (s && !key ? { ...s, hasKey: false } : s));
      }
    } finally {
      setBusy(false);
    }
  }

  async function forget() {
    await window.sharelite.forgetLogin();
    setSaved((s) => (s ? { ...s, hasKey: false } : s));
  }

  const usingSavedKey = Boolean(saved?.hasKey) && !key;
  const isInvite = looksLikeInvite(serverUrl);

  return (
    <main className="login">
      <form className="card login-card" onSubmit={submit}>
        <h1>ShareLite</h1>
        <p className="muted">Compartilhamento de tela para o grupo.</p>

        <label>
          Servidor ou código de convite
          <input
            name="server"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="share.seudominio.com ou sharelite:…"
            autoFocus={!serverUrl}
            required
            spellCheck={false}
          />
        </label>

        <label>
          Seu nome
          <input
            name="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            maxLength={24}
            placeholder="Como os amigos vão te ver"
            required
          />
        </label>

        {isInvite ? (
          <p className="muted small">A chave já está no código de convite.</p>
        ) : (
          <label>
            Chave de acesso
            <input
              name="key"
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={usingSavedKey ? '•••••••• (chave salva)' : 'Cole a chave que você recebeu'}
              required={!saved?.hasKey}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}

        <label className="check">
          <input
            type="checkbox"
            checked={remember}
            disabled={!saved?.canStoreKey}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Lembrar a chave neste computador (criptografada)
        </label>
        {saved && !saved.canStoreKey && (
          <p className="muted small">Este sistema não oferece criptografia; a chave não será salva.</p>
        )}

        {(error ?? notice) && (
          <p className="error" role="alert">
            {error ?? notice}
          </p>
        )}

        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        {saved?.hasKey && (
          <button type="button" className="link" onClick={forget}>
            Esquecer a chave salva
          </button>
        )}
        <hr className="divider" />
        <button type="button" onClick={onHost} data-testid="open-host">
          Hospedar um servidor neste PC
        </button>
      </form>
    </main>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import type { HostStatus } from '../../../shared/host';
import type { Session } from './LoginView';

interface Props {
  status: HostStatus;
  defaultName: string;
  onBack(): void;
  onJoined(session: Session): void;
}

function Step({ ok, warn, children }: { ok?: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <li className={`step${ok ? ' ok' : ''}${warn ? ' warn' : ''}`}>
      <span className="step-icon" aria-hidden>
        {ok ? '✓' : warn ? '!' : '…'}
      </span>
      <div>{children}</div>
    </li>
  );
}

export function HostView({ status, defaultName, onBack, onJoined }: Props) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<'invite' | 'web' | null>(null);
  const [name, setName] = useState(defaultName);
  const [joinError, setJoinError] = useState<string | null>(null);
  const { ports } = status;

  useEffect(() => setName((n) => n || defaultName), [defaultName]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  async function copy(what: 'invite' | 'web', text: string | null) {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  }

  async function join(event: FormEvent) {
    event.preventDefault();
    setJoinError(null);
    setBusy(true);
    try {
      const result = await window.sharelite.hostJoin(name);
      if (result.ok) onJoined(result);
      else setJoinError(result.error === 'invalid_username' ? 'Nome inválido.' : 'Não foi possível entrar na sala.');
    } finally {
      setBusy(false);
    }
  }

  const running = status.state === 'running';
  const web = status.web;
  const webUrl = web && web.state !== 'starting' ? web.url : null;
  const manualPorts = status.upnp.state === 'unavailable' || status.upnp.state === 'failed';

  return (
    <main className="login">
      <div className="card host-card" data-testid="host-view">
        <h1>Hospedar neste PC</h1>

        {status.state === 'stopped' && (
          <>
            <p className="muted">
              Este PC vira o servidor do grupo: seus amigos entram com um <b>código de convite</b>, sem VPS e sem
              domínio.
            </p>
            <ul className="host-notes">
              <li>O PC precisa ficar ligado, com o ShareLite aberto, enquanto o grupo usa.</li>
              <li>
                O roteador precisa liberar <b>TCP {ports.tcp}</b>, <b>TCP {ports.rtcTcp}</b> e <b>UDP {ports.udp}</b> para
                este PC. O ShareLite tenta fazer isso sozinho.
              </li>
              <li>Cada transmissão usa o upload da sua internet: 1080p60 para 4 amigos ≈ 28 Mbps.</li>
            </ul>
            <div className="row">
              <button type="button" onClick={onBack}>
                Voltar
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void run(() => window.sharelite.hostStart())}>
                Ligar servidor
              </button>
            </div>
          </>
        )}

        {status.state === 'starting' && <p className="muted">Ligando o servidor…</p>}

        {status.state === 'error' && (
          <>
            <p className="error" role="alert">
              Não foi possível ligar o servidor: {status.error}
            </p>
            <div className="row">
              <button type="button" onClick={onBack}>
                Voltar
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => void run(() => window.sharelite.hostStart())}>
                Tentar de novo
              </button>
            </div>
          </>
        )}

        {running && (
          <>
            <ul className="steps" data-testid="host-steps">
              <Step ok>
                Servidor ligado. IP público: <b>{status.publicIp}</b>
              </Step>
              {status.firewall === 'declined' ? (
                <Step warn>
                  Firewall do Windows: permissão negada. Se o Windows perguntar, clique em <b>Permitir</b>.
                </Step>
              ) : (
                status.firewall !== 'skipped' && <Step ok>Firewall do Windows liberado.</Step>
              )}
              {status.upnp.state === 'pending' && <Step>Abrindo as portas no roteador…</Step>}
              {status.upnp.state === 'ok' && <Step ok>Portas abertas no roteador automaticamente (UPnP).</Step>}
              {manualPorts && (
                <Step warn>
                  <div>
                    O roteador não abriu as portas sozinho
                    {status.upnp.state === 'failed' && status.upnp.detail ? ` (${status.upnp.detail})` : ''}. Abra
                    manualmente: na página do roteador, procure <b>Encaminhamento de portas</b> (Port Forwarding, Servidor
                    virtual, NAT) e crie para o IP <b>{status.localIp ?? 'deste PC'}</b>:
                  </div>
                  <table className="ports" data-testid="host-ports">
                    <tbody>
                      <tr>
                        <td>TCP</td>
                        <td>{ports.tcp}</td>
                      </tr>
                      <tr>
                        <td>TCP</td>
                        <td>{ports.rtcTcp}</td>
                      </tr>
                      <tr>
                        <td>UDP</td>
                        <td>{ports.udp}</td>
                      </tr>
                    </tbody>
                  </table>
                  <div className="muted small">
                    A página do roteador costuma ser http://{status.localIp?.replace(/\.\d+$/, '.1') ?? '192.168.0.1'} (login na
                    etiqueta do aparelho).
                  </div>
                </Step>
              )}
              {status.nat === 'double' && status.upnp.state === 'ok' && (
                <Step warn>
                  <div>
                    Há <b>outro roteador na frente</b> deste (geralmente o modem da operadora): este roteador recebe o IP{' '}
                    <b>{status.upnp.routerIp}</b> dele. No modem (costuma ser http://
                    {status.upnp.routerIp?.replace(/\.\d+$/, '.1')}), faça uma destas:
                  </div>
                  <ul className="small">
                    <li>
                      redirecione as portas TCP {ports.tcp}, TCP {ports.rtcTcp} e UDP {ports.udp} para{' '}
                      <b>{status.upnp.routerIp}</b>;
                    </li>
                    <li>
                      ou coloque <b>{status.upnp.routerIp}</b> na DMZ do modem;
                    </li>
                    <li>ou peça à operadora para colocar o modem em modo bridge.</li>
                  </ul>
                </Step>
              )}
              {status.nat === 'cgnat' && (
                <Step warn>
                  Sua operadora usa <b>CGNAT</b>: o IP do roteador não é o seu IP público, e abrir portas não basta. Peça um
                  IP público (às vezes chamado de "IP fixo" ou "IP válido") à operadora, ou use um VPS.
                </Step>
              )}
            </ul>

            <label className="invite-label">
              Código de convite: envie aos amigos por um canal privado
              <textarea readOnly value={status.invite ?? ''} data-testid="invite" rows={3} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <div className="row">
              <button type="button" className="primary" onClick={() => void copy('invite', status.invite)}>
                {copied === 'invite' ? 'Copiado!' : 'Copiar convite'}
              </button>
              <button
                type="button"
                className="link"
                disabled={busy}
                title="Gera chaves novas: convites e links antigos param de funcionar"
                onClick={() => void run(() => window.sharelite.hostRotateKey())}
              >
                Gerar novo convite
              </button>
            </div>

            <label className="invite-label">
              Link do navegador: só para assistir, sem instalar nada
              <textarea
                readOnly
                value={webUrl ?? 'Criando o link…'}
                data-testid="web-link"
                data-state={web?.state}
                rows={2}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            {web?.state === 'tunnel' && (
              <p className="muted small">O link muda cada vez que o servidor é ligado. A página passa pela Cloudflare; o vídeo vai direto deste PC.</p>
            )}
            {web?.state === 'direct' && (
              <p className="warning small" data-testid="web-direct">
                {web.detail ? `O link sem aviso (Cloudflare) não está disponível: ${web.detail}. ` : ''}
                Neste link o navegador mostra “Sua conexão não é particular”: seus amigos devem clicar em <b>Avançado</b> e
                depois em <b>Continuar</b>.
              </p>
            )}
            <div className="row">
              <button type="button" disabled={!webUrl} onClick={() => void copy('web', webUrl)}>
                {copied === 'web' ? 'Copiado!' : 'Copiar link do navegador'}
              </button>
            </div>

            <form className="join-row" onSubmit={join}>
              <input
                name="host-username"
                aria-label="Seu nome"
                value={name}
                maxLength={24}
                placeholder="Seu nome"
                onChange={(e) => setName(e.target.value)}
                required
              />
              <button type="submit" className="primary" disabled={busy}>
                Entrar na sala
              </button>
            </form>
            {joinError && <p className="error">{joinError}</p>}

            <div className="row">
              <button type="button" onClick={onBack}>
                Voltar
              </button>
              <button type="button" className="danger" disabled={busy} onClick={() => void run(() => window.sharelite.hostStop())}>
                Desligar servidor
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

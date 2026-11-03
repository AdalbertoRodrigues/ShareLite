// Login flow of the Android viewer: invite or server address, certificate
// pinning for self-hosted servers, then a watch-only token (role "viewer").
import { requestToken, type LoginResult } from '../../client/src/shared/login';
import { checkPin, setPin } from '../modules/sharelite-pinning';
import { parseServerInput } from './links';
import { clientId, forgetKey, loadLogin, loadPins, saveLogin, savePin } from './storage';

export interface JoinRequest {
  server: string;
  username: string;
  /** Empty: use the stored key. */
  key: string;
  remember: boolean;
}

/** Re-installs saved pins in the native trust manager (call at startup). */
export async function restorePins(): Promise<void> {
  for (const [host, fingerprint] of Object.entries(await loadPins())) setPin(host, fingerprint);
}

export async function join(req: JoinRequest): Promise<LoginResult> {
  const parsed = parseServerInput(req.server);
  if (!parsed.ok)
    return { ok: false, error: parsed.error === 'empty' ? 'invalid_url' : 'invalid_invite' };
  const { target } = parsed;

  // Self-hosted server: check the certificate outside the HTTP stack first,
  // so a wrong certificate is reported as such and not as "offline".
  let fingerprint = target.fingerprint;
  let host = target.host;
  if (!fingerprint && /^https:\/\//i.test(target.serverUrl)) {
    try {
      host = new URL(target.serverUrl).hostname;
      fingerprint = (await loadPins())[host.toLowerCase()];
    } catch {
      // invalid URL: requestToken reports it
    }
  }
  if (fingerprint && host) {
    const port = Number(new URL(target.serverUrl).port) || 443;
    const pin = await checkPin(host, port, fingerprint);
    if (pin === 'unreachable') return { ok: false, error: 'unreachable' };
    if (pin === 'mismatch') return { ok: false, error: 'certificate_mismatch' };
    setPin(host, fingerprint);
    await savePin(host, fingerprint);
  }

  const typedKey = target.key ?? req.key.trim();
  const saved = await loadLogin();
  const key = typedKey || (saved?.serverUrl === target.serverUrl ? (saved.key ?? '') : '');
  if (!key) return { ok: false, error: 'missing_key' };

  const result = await requestToken((url, init) => fetch(url, init), {
    serverUrl: target.serverUrl,
    username: req.username,
    key,
    clientId: await clientId(),
    role: 'viewer',
  });
  if (result.ok) {
    await saveLogin({
      serverUrl: target.serverUrl,
      username: req.username.trim(),
      remember: req.remember,
      key,
    });
  } else if (result.error === 'invalid_key' && !typedKey) {
    // The stored key was rotated on the server: drop it.
    await forgetKey();
  }
  return result;
}

export const LOGIN_ERRORS: Record<string, string> = {
  invalid_url: 'Endereço do servidor inválido. Exemplo: share.seudominio.com',
  invalid_invite: 'Código de convite inválido. Copie o convite inteiro de novo.',
  certificate_mismatch:
    'O certificado do servidor não confere com o convite. Peça um convite novo a quem hospeda.',
  missing_key: 'Informe a chave de acesso.',
  invalid_key: 'Chave incorreta.',
  invalid_username: 'Nome inválido: use até 24 letras, números, espaço, ponto, hífen ou _.',
  rate_limited: 'Muitas tentativas. Aguarde um pouco e tente de novo.',
  unreachable: 'Servidor inacessível. Confira o endereço, a internet e se o servidor está ligado.',
  server_error: 'Erro no servidor. Tente de novo.',
};

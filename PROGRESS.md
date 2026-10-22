# Progresso

## Fase 1 — Estrutura do monorepo ✅

**Feito**
- Monorepo com npm workspaces (`client`, `native`). O `server/auth-service` é um pacote
  independente (com lockfile próprio) para o build Docker no VPS ser autocontido; o
  `npm install` da raiz o instala via `postinstall`.
- `scripts/` sem dependências: roda com o type stripping nativo do Node ≥ 22.18
  (`node scripts/generate-key.ts`), inclusive no VPS via `docker run node:24-alpine`,
  sem precisar instalar Node lá.
- `tsconfig.base.json` estrito, ESLint (flat config + typescript-eslint + react-hooks), Prettier,
  `.editorconfig`, `.gitattributes` (força LF, essencial para os `.sh` rodarem no Linux).
- Regras de lint que já proíbem `setMicrophoneEnabled`, `getUserMedia`, `'loopback'` e
  `Track.Source.Microphone` no código do cliente.
- Versões de dependências fixadas na última versão publicada há pelo menos 2 semanas
  (TypeScript 6.0 em vez de 7.0, porque o typescript-eslint ainda não suporta o 7;
  Vite 7, porque o electron-vite 5 ainda não suporta o 8).

**Testado**
- `npm install` e `npm run lint` na raiz.

## Fase 2 — Servidor ✅

**Feito**
- `server/auth-service` (Fastify 5 + livekit-server-sdk): `POST /token` e `GET /healthz`.
  Comparação de chave em tempo constante, nomes validados/normalizados e deduplicados
  (`Ana`, `Ana (2)`…, com reserva de 60 s contra corrida e recuperação do próprio nome pelo
  `clientId`), token restrito à sala `main` com `canPublishSources = [screen_share, screen_share_audio]`
  e `canPublishData = false`. Rate limit (10/min por IP) + bloqueio de 15 min após 5 chaves erradas.
  Imagem Docker em 2 estágios: bundle esbuild num arquivo único, runtime distroless sem root.
- `server/docker-compose.yml` (produção): Caddy + auth + LiveKit, host network, `mem_limit` e
  `GOMEMLIMIT` em cada serviço, rotação de logs. TURN/TLS na 5349 com o certificado do Caddy,
  TURN/UDP na 443 (HTTP/3 desligado no Caddy), ICE/TCP na 7881, mídia UDP em 50000–50100.
  `/twirp` (API admin do LiveKit) não é exposto.
- `server/docker-compose.dev.yml`: stack local para Docker Desktop (HTTP na 8780, UDP 52000–52100).
- `server/systemd/`: alternativa sem Docker (units do LiveKit e do auth + override do Caddy).
- `scripts/generate-key.ts` (cria a chave uma vez, `--rotate` para trocar), `scripts/setup-vps.sh`
  (idempotente: swap, sysctl, Docker, ufw, `.env`, checagem de DNS, compose, cron do certificado;
  `--no-docker` para o modo systemd), `scripts/check-network.sh` (de fora: DNS, TCP, HTTPS,
  certificado do TURN/TLS, STUN no TURN/UDP e, com `--ssh`, eco UDP na faixa de mídia),
  `scripts/reload-turn-cert.sh`.

**Testado (automatizado)**
- 18 testes unitários do `/token`: chave certa/errada/ausente, nomes inválidos, permissões do token
  (só screen share, sem admin, sem data, TTL), deduplicação, rate limit, `X-Forwarded-For` forjado
  não burla o rate limit, bloqueio por força bruta e expiração dele, LiveKit fora do ar (503).
- 5 testes de integração contra a stack de dev rodando no Docker (Caddy → auth → LiveKit):
  health, chave errada, token aceito pelo LiveKit (`/rtc/validate`), token forjado recusado,
  `/twirp` bloqueado.
- Config de produção do LiveKit executada de verdade com um certificado autoassinado no caminho
  do Let's Encrypt: o wait-loop espera o certificado, o TURN sobe, TURN/UDP responde STUN e
  TURN/TLS apresenta o certificado certo.
- `setup-vps.sh --no-docker` executado 2x num Ubuntu 24.04 (container privilegiado; swap/sysctl
  stubados): regras do ufw, `.env` com 600, chave estável entre execuções. Achou e corrigiu um
  bug (domínios contendo "example" eram recusados).
- Units systemd validadas com `systemd-analyze verify`; ShellCheck sem avisos nos 3 scripts.
- Memória em repouso: LiveKit ~36 MB, auth ~68 MB, Caddy ~13 MB.

**Depende de teste manual seu**
- Rodar `setup-vps.sh` no VPS real (instalação do Docker, Let's Encrypt de verdade, swap real).
- `check-network.sh <domínio> --ssh root@<domínio>` a partir da sua máquina.
- Medir RAM/CPU com 1 transmissão 1080p60 e 4 espectadores (`docker stats`).

## Fase 3 — Cliente: login, sala e participantes ✅

**Feito**
- Electron 44 + electron-vite 5 + React 19 + livekit-client 2.22. Janela com `contextIsolation`,
  `sandbox`, sem `nodeIntegration`, sem navegação nem popups, e CSP estrito no build.
- Permissões: `setPermissionRequestHandler`/`setPermissionCheckHandler` negam `media` (microfone e
  câmera) e tudo que não é estritamente necessário (só `fullscreen` e clipboard são liberados);
  `setDevicePermissionHandler` nega tudo.
- Login (servidor, nome, chave). O pedido do token é feito no processo **main** (`net.fetch`),
  então a chave salva nunca chega ao renderer. A chave é guardada com `safeStorage` (DPAPI no
  Windows) e nunca em texto puro; é descartada se o servidor disser que ela mudou. Um `clientId`
  aleatório e estável faz o servidor devolver o mesmo nome ao reconectar.
- URL do servidor flexível (`share.dominio.com` vira `https://…/token` e `wss://…`); `http://` só
  é aceito para endereços locais (stack de dev).
- Sala `main`: lista de online (você primeiro, os outros em ordem alfabética), status da conexão,
  destaque de quem está compartilhando, mensagens claras de erro e de desconexão (nome duplicado,
  servidor reiniciado…). `autoSubscribe: false`: o vídeo só é baixado ao abrir um compartilhamento.

**Testado (automatizado)**
- 13 testes unitários: URLs, armazenamento da chave (nunca em claro; sem "lembrar" ou sem
  criptografia não salva; blob inválido é descartado; `clientId` estável), mapeamento de erros do
  `/token`, política de permissões (`media` sempre negado), view-model dos participantes.
- 3 testes E2E (Playwright + Electron real contra a stack de dev no Docker): chave errada recusada
  com mensagem; dois clientes se conectam e um vê o outro, inclusive a saída; chave lembrada fica
  criptografada no disco (DPAPI real) e é reutilizada no próximo início, com o mesmo nome.

**Observação**
- Corrigi uma corrupção de acentos no README (introduzida por uma edição via PowerShell na Fase 2).

# ShareLite

Compartilhamento de tela de baixa latÃªncia (estilo Discord, < 300 ms) para um grupo pequeno
de amigos (2 a 6 pessoas), com servidor auto-hospedado num VPS pequeno.

- **Sem chat de voz e sem microfone.** O app nunca captura nem publica o microfone.
- **O Ã¡udio do Discord nunca vaza** na transmissÃ£o (captura de Ã¡udio por processo via WASAPI).
- Transporte de mÃ­dia via WebRTC com [LiveKit](https://livekit.io) (SFU open source).

## Estrutura do monorepo

| Pasta                  | ConteÃºdo                                                                 |
| ---------------------- | ------------------------------------------------------------------------ |
| `server/`              | `docker-compose.yml`, configuraÃ§Ã£o do LiveKit, Caddy e o `auth-service`  |
| `server/auth-service/` | ServiÃ§o Fastify mÃ­nimo com `POST /token` (pacote independente)           |
| `client/`              | App desktop Electron + Vite + React + `livekit-client`                   |
| `native/`              | Addon nativo C++ (node-addon-api) de captura de Ã¡udio por processo       |
| `scripts/`             | `generate-key.ts`, `setup-vps.sh`, `check-network.sh`                    |

## Requisitos de desenvolvimento

- Windows 10 build 20348+ ou Windows 11 (para o Ã¡udio por processo)
- Node.js 22.18+ (testado com 24)
- Visual Studio 2022 Build Tools com "Desktop development with C++" e Windows SDK (para o addon)
- Docker Desktop (para testar o servidor localmente)

```powershell
npm install        # instala tudo (inclui server/auth-service e compila o addon nativo)
npm run lint
npm run typecheck
npm test
```

O guia completo de deploy passo a passo Ã© escrito na Fase 6 (veja `PROGRESS.md`).

## Servidor

```
Internet â”€â”€443/tcpâ”€â”€â–¶ Caddy â”€â”€/tokenâ”€â”€â”€â”€â”€â”€â–¶ auth-service (127.0.0.1:3000)
                         â””â”€â”€â”€â”€/rtc (WSS)â”€â”€â”€â–¶ LiveKit      (127.0.0.1:7880)
         â”€â”€UDP 50000-50100, TCP 7881, TURN (UDP 443, TLS 5349)â”€â”€â–¶ LiveKit
```

- **LiveKit** (`livekit/livekit-server:v1.13.7`): SFU com TURN embutido. A configuraÃ§Ã£o fica
  inline no `docker-compose.yml` (variÃ¡vel `LIVEKIT_CONFIG`), interpolada a partir do `server/.env`.
- **auth-service**: `POST /token` com `{ key, username, clientId? }`, que devolve
  `{ token, identity, room }`. A chave Ã© comparada em tempo constante (SHA-256 + `timingSafeEqual`).
  O token sÃ³ permite entrar na sala `main` e publicar **apenas** `screen_share` e `screen_share_audio`
  (sem microfone ou cÃ¢mera, sem data channel). Nomes repetidos viram `Nome (2)`; o mesmo `clientId`
  recupera o prÃ³prio nome ao reconectar. ProteÃ§Ãµes: rate limit de 10 req/min por IP e bloqueio de
  15 min apÃ³s 5 chaves erradas em 15 min.
- **Caddy**: HTTPS automÃ¡tico (sÃ³ Let's Encrypt, para o caminho do certificado ser previsÃ­vel).
  ExpÃµe sÃ³ `/token`, `/healthz` e `/rtc*`; a API administrativa do LiveKit (`/twirp`) **nÃ£o** Ã© exposta.
  O HTTP/3 fica desligado porque a UDP 443 Ã© usada pelo TURN/UDP.
- **TURN/TLS** usa o mesmo certificado do Caddy (volume compartilhado, sÃ³ leitura). O LiveKit espera
  o certificado aparecer antes de iniciar, e um cron diÃ¡rio (`scripts/reload-turn-cert.sh`) reinicia
  o LiveKit apenas quando o Caddy renova o certificado.

### Portas e firewall

Libere estas portas **no ufw** (o `setup-vps.sh` faz isso) **e no firewall do painel do provedor**,
se houver um:

| Porta              | Protocolo | Para quÃª                                                        |
| ------------------ | --------- | --------------------------------------------------------------- |
| 22 (ou a sua)      | TCP       | SSH                                                             |
| 80                 | TCP       | Caddy: desafio ACME do Let's Encrypt e redirecionamento p/ HTTPS |
| 443                | TCP       | Caddy: HTTPS (`/token`) e sinalizaÃ§Ã£o WebSocket do LiveKit      |
| 443                | UDP       | TURN/UDP do LiveKit (amigos atrÃ¡s de NAT restritivo)            |
| 5349               | TCP       | TURN/TLS do LiveKit (redes que bloqueiam UDP)                   |
| 7881               | TCP       | ICE/TCP do LiveKit (fallback quando UDP falha)                  |
| 50000â€“50100        | UDP       | MÃ­dia WebRTC (o caminho normal e de menor latÃªncia)             |

NÃ£o abra as portas 3000 nem 7880: elas sÃ³ sÃ£o acessadas pelo Caddy via 127.0.0.1. Todos os
serviÃ§os usam `network_mode: host`, entÃ£o o ufw Ã© a Ãºnica fonte de verdade. Portas publicadas
pelo Docker furariam o ufw, e Ã© por isso que elas nÃ£o sÃ£o usadas.

### Uso de memÃ³ria (limites)

| ServiÃ§o      | `mem_limit` | Medido em repouso |
| ------------ | ----------- | ----------------- |
| LiveKit      | 320 MB      | ~36 MB            |
| auth-service | 96 MB       | ~68 MB            |
| Caddy        | 96 MB       | ~13 MB            |

A soma dos limites (512 MB) Ã© um teto de seguranÃ§a; o uso real fica bem abaixo disso.
`GOMEMLIMIT` faz o Go do LiveKit/Caddy devolver memÃ³ria antes de bater no limite.

### Testar o servidor localmente (Docker Desktop)

```powershell
docker compose -f server/docker-compose.dev.yml up -d --build
npm --prefix server/auth-service run test:integration
```

A stack de dev usa HTTP simples em `http://localhost:8780` (`DEV_HTTP_PORT`), mÃ­dia UDP em
52000â€“52100 (o Windows costuma reservar portas perto de 50000) e credenciais fixas de dev que
**nÃ£o** sÃ£o segredo. No cliente, use a URL `http://localhost:8780` e a chave
`dev-share-key-not-secret-0123456789`.

### Alternativa sem Docker (binÃ¡rios + systemd)

O Docker em si consome ~100 MB (dockerd + containerd). Isso cabe no orÃ§amento, mas, se a RAM
apertar, dÃ¡ para rodar tudo direto no host com as units em `server/systemd/`:

```bash
# 1. Pacotes: Caddy (repo oficial), Node 24 (NodeSource) e o binÃ¡rio do LiveKit
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl gettext-base
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
sudo apt update && sudo apt install -y caddy nodejs
curl -sSL https://get.livekit.io | sudo bash          # instala /usr/local/bin/livekit-server
sudo useradd --system --no-create-home livekit

# 2. ConfiguraÃ§Ã£o (server/.env gerado por: node scripts/generate-key.ts)
sudo mkdir -p /etc/sharelite /opt/sharelite/auth
sudo install -m 600 server/.env /etc/sharelite/sharelite.env
set -a; . server/.env; set +a
envsubst < server/systemd/livekit.yaml.template | sudo tee /etc/sharelite/livekit.yaml >/dev/null
sudo chgrp livekit /etc/sharelite/livekit.yaml && sudo chmod 640 /etc/sharelite/livekit.yaml
printf 'SITE_ADDRESS=%s\nACME_EMAIL=%s\nAUTH_UPSTREAM=127.0.0.1:3000\nLIVEKIT_UPSTREAM=127.0.0.1:7880\n' "$DOMAIN" "$ACME_EMAIL" | sudo tee /etc/sharelite/caddy.env >/dev/null
sudo cp server/caddy/Caddyfile /etc/caddy/Caddyfile

# 3. auth-service (bundle Ãºnico, sem node_modules)
(cd server/auth-service && npm ci && npm run build)
sudo cp server/auth-service/dist/server.mjs* /opt/sharelite/auth/

# 4. Units
sudo mkdir -p /etc/systemd/system/caddy.service.d
sudo cp server/systemd/caddy-override.conf /etc/systemd/system/caddy.service.d/override.conf
sudo cp server/systemd/livekit.service server/systemd/sharelite-auth.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now caddy sharelite-auth livekit
# Recarregar o certificado do TURN quando o Caddy renovar (semanal Ã© suficiente):
echo '15 5 * * 1 root systemctl restart livekit' | sudo tee /etc/cron.d/sharelite-livekit-restart
```

O swap, o sysctl e o ufw sÃ£o iguais nos dois modos: rode `sudo ./scripts/setup-vps.sh --no-up`
para aplicÃ¡-los sem subir o Docker. Esse comando instala o Docker mesmo assim; se nÃ£o quiser,
pule essa etapa e configure o ufw manualmente com a tabela acima.

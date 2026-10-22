# ShareLite

Compartilhamento de tela de baixa latência (estilo Discord, < 300 ms) para um grupo pequeno
de amigos (2 a 6 pessoas), com servidor auto-hospedado num VPS pequeno.

- **Sem chat de voz e sem microfone.** O app nunca captura nem publica o microfone.
- **O áudio do Discord nunca vaza** na transmissão (captura de áudio por processo via WASAPI).
- Transporte de mídia via WebRTC com [LiveKit](https://livekit.io) (SFU open source).

## Estrutura do monorepo

| Pasta                  | Conteúdo                                                                 |
| ---------------------- | ------------------------------------------------------------------------ |
| `server/`              | `docker-compose.yml`, configuração do LiveKit, Caddy e o `auth-service`  |
| `server/auth-service/` | Serviço Fastify mínimo com `POST /token` (pacote independente)           |
| `client/`              | App desktop Electron + Vite + React + `livekit-client`                   |
| `native/`              | Addon nativo C++ (node-addon-api) de captura de áudio por processo       |
| `scripts/`             | `generate-key.ts`, `setup-vps.sh`, `check-network.sh`                    |

## Requisitos de desenvolvimento

- Windows 10 build 20348+ ou Windows 11 (para o áudio por processo)
- Node.js 22.18+ (testado com 24)
- Visual Studio 2022 Build Tools com "Desktop development with C++" e Windows SDK (para o addon)
- Docker Desktop (para testar o servidor localmente)

```powershell
npm install        # instala tudo (inclui server/auth-service e compila o addon nativo)
npm run lint
npm run typecheck
npm test
```

O guia completo de deploy passo a passo é escrito na Fase 6 (veja `PROGRESS.md`).

## Servidor

```
Internet ──443/tcp──▶ Caddy ──/token──────▶ auth-service (127.0.0.1:3000)
                         └────/rtc (WSS)───▶ LiveKit      (127.0.0.1:7880)
         ──UDP 50000-50100, TCP 7881, TURN (UDP 443, TLS 5349)──▶ LiveKit
```

- **LiveKit** (`livekit/livekit-server:v1.13.7`): SFU com TURN embutido. A configuração fica
  inline no `docker-compose.yml` (variável `LIVEKIT_CONFIG`), interpolada a partir do `server/.env`.
- **auth-service**: `POST /token` com `{ key, username, clientId? }`, que devolve
  `{ token, identity, room }`. A chave é comparada em tempo constante (SHA-256 + `timingSafeEqual`).
  O token só permite entrar na sala `main` e publicar **apenas** `screen_share` e `screen_share_audio`
  (sem microfone ou câmera, sem data channel). Nomes repetidos viram `Nome (2)`; o mesmo `clientId`
  recupera o próprio nome ao reconectar. Proteções: rate limit de 10 req/min por IP e bloqueio de
  15 min após 5 chaves erradas em 15 min.
- **Caddy**: HTTPS automático (só Let's Encrypt, para o caminho do certificado ser previsível).
  Expõe só `/token`, `/healthz` e `/rtc*`; a API administrativa do LiveKit (`/twirp`) **não** é exposta.
  O HTTP/3 fica desligado porque a UDP 443 é usada pelo TURN/UDP.
- **TURN/TLS** usa o mesmo certificado do Caddy (volume compartilhado, só leitura). O LiveKit espera
  o certificado aparecer antes de iniciar, e um cron diário (`scripts/reload-turn-cert.sh`) reinicia
  o LiveKit apenas quando o Caddy renova o certificado.

### Portas e firewall

Libere estas portas **no ufw** (o `setup-vps.sh` faz isso) **e no firewall do painel do provedor**,
se houver um:

| Porta              | Protocolo | Para quê                                                        |
| ------------------ | --------- | --------------------------------------------------------------- |
| 22 (ou a sua)      | TCP       | SSH                                                             |
| 80                 | TCP       | Caddy: desafio ACME do Let's Encrypt e redirecionamento p/ HTTPS |
| 443                | TCP       | Caddy: HTTPS (`/token`) e sinalização WebSocket do LiveKit      |
| 443                | UDP       | TURN/UDP do LiveKit (amigos atrás de NAT restritivo)            |
| 5349               | TCP       | TURN/TLS do LiveKit (redes que bloqueiam UDP)                   |
| 7881               | TCP       | ICE/TCP do LiveKit (fallback quando UDP falha)                  |
| 50000–50100        | UDP       | Mídia WebRTC (o caminho normal e de menor latência)             |

Não abra as portas 3000 nem 7880: elas só são acessadas pelo Caddy via 127.0.0.1. Todos os
serviços usam `network_mode: host`, então o ufw é a única fonte de verdade. Portas publicadas
pelo Docker furariam o ufw, e é por isso que elas não são usadas.

### Uso de memória (limites)

| Serviço      | `mem_limit` | Em repouso | 1× 1080p60 + 4 espectadores |
| ------------ | ----------- | ---------- | --------------------------- |
| LiveKit      | 320 MB      | ~36 MB     | ~84 MB, ~32% de 1 núcleo¹   |
| auth-service | 96 MB       | ~68 MB     | ~74 MB                      |
| Caddy        | 96 MB       | ~13 MB     | ~16 MB                      |

¹ Medido no Docker Desktop de um PC de 16 threads, com `SL_LOAD=1 npx playwright test load` no `client/`.
Num VPS de 2 vCPU isso corresponde a ~16% do total, se os núcleos forem equivalentes; confira com
`docker stats` no VPS real.

A soma dos limites (512 MB) é um teto de segurança; o uso real fica bem abaixo disso.
`GOMEMLIMIT` faz o Go do LiveKit/Caddy devolver memória antes de bater no limite.

### Testar o servidor localmente (Docker Desktop)

```powershell
docker compose -f server/docker-compose.dev.yml up -d --build
npm --prefix server/auth-service run test:integration
```

A stack de dev usa HTTP simples em `http://localhost:8780` (`DEV_HTTP_PORT`), mídia UDP em
52000–52100 (o Windows costuma reservar portas perto de 50000) e credenciais fixas de dev que
**não** são segredo. No cliente, use a URL `http://localhost:8780` e a chave
`dev-share-key-not-secret-0123456789`.

### Por que a lista de codecs (`enabled_codecs`) é explícita

No Windows, o Chromium (e portanto o Electron) codifica H.264 **Baseline** (`42001f`) e **Main**
(`4d001f`) na GPU (Media Foundation: AMD/NVIDIA/Intel). Já o **Constrained Baseline** (`42e01f`),
padrão do LiveKit, só é codificado em software (OpenH264): mais CPU, qualidade pior e resolução
caindo no início da transmissão. O servidor habilita os dois perfis estritos e o cliente restringe a
oferta a eles antes da negociação. Medido nesta máquina (Radeon RX 9070 XT): com `42e01f`, OpenH264
começando em 480×201; com `42001f`, `MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)` em
1920×1080 a 60 fps desde o primeiro segundo. Sem GPU compatível, o `42001f` cai no OpenH264 e
continua funcionando.

### Alternativa sem Docker (binários + systemd)

O Docker em si consome ~100 MB (dockerd + containerd). Isso cabe no orçamento, mas, se a RAM
apertar, dá para rodar tudo direto no host com as units em `server/systemd/`:

```bash
# 1. Pacotes: Caddy (repo oficial), Node 24 (NodeSource) e o binário do LiveKit
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl gettext-base
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -
sudo apt update && sudo apt install -y caddy nodejs
curl -sSL https://get.livekit.io | sudo bash          # instala /usr/local/bin/livekit-server
sudo useradd --system --no-create-home livekit

# 2. Configuração (server/.env gerado por: node scripts/generate-key.ts)
sudo mkdir -p /etc/sharelite /opt/sharelite/auth
sudo install -m 600 server/.env /etc/sharelite/sharelite.env
set -a; . server/.env; set +a
envsubst < server/systemd/livekit.yaml.template | sudo tee /etc/sharelite/livekit.yaml >/dev/null
sudo chgrp livekit /etc/sharelite/livekit.yaml && sudo chmod 640 /etc/sharelite/livekit.yaml
printf 'SITE_ADDRESS=%s\nACME_EMAIL=%s\nAUTH_UPSTREAM=127.0.0.1:3000\nLIVEKIT_UPSTREAM=127.0.0.1:7880\n' "$DOMAIN" "$ACME_EMAIL" | sudo tee /etc/sharelite/caddy.env >/dev/null
sudo cp server/caddy/Caddyfile /etc/caddy/Caddyfile

# 3. auth-service (bundle único, sem node_modules)
(cd server/auth-service && npm ci && npm run build)
sudo cp server/auth-service/dist/server.mjs* /opt/sharelite/auth/

# 4. Units
sudo mkdir -p /etc/systemd/system/caddy.service.d
sudo cp server/systemd/caddy-override.conf /etc/systemd/system/caddy.service.d/override.conf
sudo cp server/systemd/livekit.service server/systemd/sharelite-auth.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now caddy sharelite-auth livekit
# Recarregar o certificado do TURN quando o Caddy renovar (semanal é suficiente):
echo '15 5 * * 1 root systemctl restart livekit' | sudo tee /etc/cron.d/sharelite-livekit-restart
```

O swap, o sysctl e o ufw são iguais nos dois modos: rode `sudo ./scripts/setup-vps.sh --no-up`
para aplicá-los sem subir o Docker. Esse comando instala o Docker mesmo assim; se não quiser,
pule essa etapa e configure o ufw manualmente com a tabela acima.

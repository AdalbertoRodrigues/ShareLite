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

- Windows 11 (o áudio por processo exige o build 20348+; o Windows 10 parou no 19045, e nele o
  app transmite só vídeo, avisando na tela)
- Node.js 22.18+ (testado com 24)
- Visual Studio 2022 Build Tools com "Desktop development with C++" e Windows SDK (para o addon)
- Docker Desktop (para testar o servidor localmente)

```powershell
npm install                  # dependências (inclui server/auth-service)
npx install-electron         # baixa o binário do Electron (o npm 11 não roda mais o postinstall dele)
npm run build -w native      # compila o addon de áudio (MSVC do VS Build Tools; sem Python/CMake)
npm run lint
npm run typecheck
npm test                     # unitários + captura de áudio real (toca tons baixos por ~1 min)
```

Testes end-to-end (apps Electron reais contra a stack local):

```powershell
docker compose -f server/docker-compose.dev.yml up -d --build
cd client
npm run test:e2e             # login, vídeo 1080p60 + latência, áudio, microfone
```

> Rodando de dentro do VS Code, a variável `ELECTRON_RUN_AS_NODE=1` herdada transforma o Electron
> em Node; os testes a removem sozinhos. Para `npm run dev`, use um terminal normal.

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

O swap, o sysctl, o ufw e a geração das chaves são iguais nos dois modos. No modo systemd, rode
`sudo ./scripts/setup-vps.sh --no-docker` (depois de instalar o Node) **antes** do passo 2: ele
aplica tudo isso sem instalar o Docker.

## Áudio (como funciona e garantias)

### Microfone: nunca

São seis camadas independentes, e qualquer uma delas sozinha já impede o vazamento:

1. **Token do servidor**: só permite publicar `screen_share` e `screen_share_audio`. O teste E2E
   tenta publicar uma track `microphone` contornando o cliente, e o LiveKit recusa
   (`insufficient permissions`).
2. **Permissões do Electron**: qualquer `getUserMedia` com áudio ou vídeo de dispositivo é negado
   (`NotAllowedError`, verificado no app real).
3. **`publishGuarded`**: toda publicação passa por uma função que só aceita as duas fontes de
   screen share e confere o tipo da track.
4. **Captura de tela**: o display-media handler nunca concede áudio. O loopback do sistema
   (`audio: 'loopback'`) não é usado em lugar nenhum.
5. **Teste estático** (`client/test/no-microphone.test.ts`) e **ESLint**: falham se o código usar
   `getUserMedia`, `setMicrophoneEnabled`, `createLocalAudioTrack`, `'loopback'`, `audio: true` ou
   a fonte `microphone`.
6. **E2E**: pergunta ao próprio LiveKit (RoomService) quais tracks existem e falha se houver
   alguma `MICROPHONE`.

### Captura por processo (addon nativo `native/`)

Addon C++ (node-addon-api) com a **WASAPI process loopback** (`ActivateAudioInterfaceAsync` +
`AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`), 48 kHz estéreo float. Ele roda num
`utilityProcess` do Electron (um crash nativo não derruba o app) e entrega o PCM em blocos de 10 ms,
por `MessagePort`, direto ao renderer. Lá o PCM vira uma `MediaStreamTrack`
(`MediaStreamTrackGenerator`) publicada como áudio do screen share: **Opus estéreo a 128 kbps, sem
DTX e sem RED**. Por não vir do `getUserMedia`, não passa por AGC/NS/EC.

- **Compartilhar janela**: `INCLUDE_TARGET_PROCESS_TREE` no processo dono da janela, subindo até a
  raiz enquanto o pai for o mesmo executável (navegadores, apps Electron e jogos tocam áudio em
  processos filhos). Janelas UWP são resolvidas para o processo real do app.
- **Compartilhar tela inteira (menos o Discord)**: a API só permite excluir **uma** árvore por
  cliente de áudio, e mixar vários clientes `EXCLUDE` não funciona: o que exclui o Discord ainda
  captura o ShareLite, o que exclui o ShareLite ainda captura o Discord, e a soma traz os dois de
  volta. Então o ShareLite faz o contrário:
  1. a cada 300 ms enumera as **sessões de áudio** do Windows (todas as saídas ativas);
  2. para cada app tocando som que **não** está na lista de exclusão (nem descende de um processo
     excluído), abre um cliente `INCLUDE_TARGET_PROCESS_TREE`;
  3. **mixa** todos (pré-buffer de 20 ms, correção de deriva de clock) num único stream.

  É *fail-closed*: só entra o que foi identificado como permitido. Se o Discord abrir, fechar ou
  reiniciar, a exclusão é reaplicada sozinha na rodada seguinte. Se a árvore de um app passar a
  conter o Discord (por exemplo, um launcher que o abriu), aquele app sai da captura e aparece como
  "bloqueado por segurança". A UI mostra o que está sendo transmitido e o que está excluído.
- **Sempre excluídos**: o próprio ShareLite (por PID, a árvore inteira, que inclui o áudio dos
  outros streams que você está assistindo), outras instâncias `ShareLite.exe` e a lista
  configurável, que por padrão é `Discord.exe`, `DiscordPTB.exe` e `DiscordCanary.exe` (editável
  no seletor de compartilhamento).

**Limitações conhecidas**

- **Discord no navegador** (discord.com numa aba) não pode ser separado das outras abas do mesmo
  navegador. Use o app do Discord.
- Um app que acabou de começar a tocar som leva até ~0,3 s para entrar na transmissão.
- Sons do sistema (notificações do Windows) não são transmitidos.
- No Windows 10 (build < 20348) não há captura por processo: o app transmite só vídeo e avisa.

Compilar o addon: `npm run build -w native`. Ele usa o MSVC do Visual Studio Build Tools (sem
Python, node-gyp ou CMake) e linka a CRT estaticamente (`/MT`), então os amigos não precisam do
VC++ Redistributable. Como só usa N-API, o mesmo binário funciona no Node e em qualquer Electron.

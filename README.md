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
| `mobile/`              | App Android (só assistir): Expo + React Native + LiveKit (pacote independente) |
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

> A stack de dev usa as portas 7880/7881, as mesmas do botão "Hospedar". Para hospedar no mesmo
> PC, desligue-a antes: `docker compose -f server/docker-compose.dev.yml stop`.

> Rodando de dentro do VS Code, a variável `ELECTRON_RUN_AS_NODE=1` herdada transforma o Electron
> em Node; os testes a removem sozinhos. Para `npm run dev`, use um terminal normal.

## Hospedar em casa, sem VPS (botão "Hospedar")

Qualquer um do grupo pode ser o servidor usando o próprio PC: o ShareLite já traz o servidor
de mídia (LiveKit para Windows) e o login embutidos. Não precisa de VPS, domínio nem Docker.

### Para quem vai hospedar

1. Instale o ShareLite e abra. Na tela de login, clique em **Hospedar um servidor neste PC** →
   **Ligar servidor**.
2. O Windows pede permissão de administrador **uma vez** (para liberar as portas no Firewall do
   Windows). Clique em **Sim**.
3. O app tenta abrir as portas no roteador sozinho (UPnP). Se aparecer o aviso "O roteador não
   abriu as portas sozinho", abra-as manualmente: entre na página do roteador (o app mostra o
   endereço provável, por exemplo `http://192.168.0.1`; usuário e senha costumam estar na etiqueta
   do aparelho), procure **Encaminhamento de portas** (Port Forwarding, Servidor virtual, NAT) e
   crie três regras para o IP do seu PC (também mostrado no app):

   | Protocolo | Porta |
   | --------- | ----- |
   | TCP       | 7880  |
   | TCP       | 7881  |
   | UDP       | 7882  |

4. Clique em **Copiar convite** e mande o código para os amigos por um canal privado.
5. Digite seu nome e clique em **Entrar na sala**. O servidor continua ligado enquanto o ShareLite
   estiver aberto (inclusive se você sair da sala); para parar, use **Desligar servidor**.

### Para os amigos

Cole o **código de convite** (começa com `sharelite:`) no campo **Servidor ou código de convite**,
digite seu nome e clique em **Entrar**. O convite já contém o endereço e a chave. Com "Lembrar"
marcado, da próxima vez basta clicar em Entrar.

### Como funciona (e por que é seguro)

- O app sobe o `livekit-server.exe` como processo filho e, na frente dele, um servidor HTTPS
  próprio numa única porta TCP (login + sinalização). A API administrativa do LiveKit fica só em
  `127.0.0.1`. Toda a mídia usa **uma** porta UDP (mais uma TCP de reserva para quem tem UDP
  bloqueado).
- Sem domínio não existe certificado do Let's Encrypt. Por isso o app gera um certificado próprio
  (uma vez) e coloca a **impressão digital** dele no convite. O app dos amigos aceita **somente**
  esse certificado para aquele endereço: a conexão é criptografada e um impostor no meio do caminho
  é recusado ("o certificado não confere"). As credenciais do host ficam criptografadas pelo
  Windows (DPAPI).
- **Gerar novo convite** troca a chave (útil se alguém saiu do grupo); convites antigos param de
  funcionar.
- Ao fechar o app, as portas abertas por UPnP são fechadas e o LiveKit é encerrado.

### Limitações

- **Upload**: o PC de quem hospeda reenvia cada transmissão para cada espectador. 1080p60 para 4
  amigos ≈ 28 Mbps de upload.
- **CGNAT**: se a operadora usa CGNAT (comum em fibra barata e 4G), abrir portas não adianta. O app
  avisa quando consegue detectar (via UPnP); a solução é pedir um "IP público/válido" à operadora
  ou usar um VPS.
- **Dois roteadores** (modem da operadora + roteador próprio): o UPnP abre as portas só no
  roteador próprio. O app detecta e mostra o que fazer no modem: redirecionar as mesmas portas para
  o IP do roteador, colocar o roteador na DMZ do modem, ou pôr o modem em modo bridge.
- **IP que muda**: se o IP público da casa mudar (reiniciar o roteador costuma mudar), o convite
  muda. Mande o novo.
- O PC precisa ficar ligado, com o ShareLite aberto.

## App Android (só assistir)

O celular entra na sala e assiste às telas compartilhadas: não transmite nada, não usa microfone
nem câmera. Funciona com o servidor do VPS (endereço + chave) e com o "Hospedar" (código de
convite).

**Para os amigos:** instalar o `ShareLite-0.2.0.apk` (o Android pede para permitir "instalar
apps desta fonte"), abrir, colar o endereço do servidor ou o código de convite, pôr o nome e
Entrar. Se só uma pessoa estiver compartilhando, a transmissão abre sozinha; com mais de uma,
toque em quem quer assistir.

- Pinça para dar zoom (até 6x), arraste para mover, toque duplo volta ao normal.
- Toque na imagem mostra/esconde a barra: som ligado/desligado, Info (resolução, fps, codec) e
  Fechar. O botão Voltar do Android fecha a transmissão e, depois, sai da sala.
- O som sai como mídia (os botões de volume controlam), sem o "modo chamada".
- A tela não apaga enquanto está na sala.
- Um link `sharelite:<convite>` aberto no celular (por exemplo, enviado num app de mensagens que
  o deixe clicável) abre o app com o convite preenchido.

**Garantias de "só assistir"** (em camadas, como no desktop):

1. O servidor dá ao app um token de **espectador** (`role: "viewer"` no `POST /token`), que não
   pode publicar nada (`canPublish: false`). Vale no VPS e no "Hospedar".
2. O APK **não tem** as permissões de microfone e câmera: as bibliotecas as declaram, e o
   `app.json` as remove (`blockedPermissions`). Um teste lê o manifesto final do APK.
3. Um teste estático falha se o código do app tiver qualquer chamada de captura ou publicação.
4. O teste de ponta a ponta confirma, pelo servidor, que o celular não tem nenhuma faixa
   publicada e não tem permissão de publicar.

**Hospedar + celular:** o convite traz a impressão digital do certificado autoassinado. Um
módulo nativo pequeno (`mobile/modules/sharelite-pinning`, Kotlin) faz a camada de rede do app
aceitar, para aquele endereço, só aquele certificado (login e conexão da sala usam a mesma
camada). Um certificado diferente é recusado com mensagem clara.

### Compilar o APK

Requisitos: Android Studio instalado (ele traz o JDK e o Android SDK; aceite as licenças no
assistente da primeira abertura).

```powershell
cd mobile
npm install
node scripts/make-keystore.mts   # uma vez: cria a chave de assinatura (FAÇA BACKUP, veja abaixo)
npm run build:android            # gera mobile/release/ShareLite-0.2.0.apk
npm test                         # unitários + checagens estáticas (inclui o manifesto do APK)
```

O `make-keystore` cria `mobile/sharelite-release.keystore` e `mobile/keystore.properties` (senha
aleatória). Os dois ficam fora do git. **Guarde uma cópia dos dois**: sem eles, uma versão nova
não instala por cima da antiga (o Android exige a mesma assinatura), e cada amigo teria de
desinstalar e instalar de novo. Sem o `keystore.properties`, o build usa a chave de depuração
(serve para testes).

A pasta `mobile/android/` é gerada pelo `expo prebuild` e não vai para o git; toda configuração
nativa fica no `app.json` e nos plugins de `mobile/plugins/`.

**Teste de ponta a ponta** (emulador do Android Studio ligado ou celular com depuração USB):

```powershell
adb install -r mobile\release\ShareLite-0.2.0.apk
cd client
$env:ANDROID_E2E = "1"; npx playwright test android
```

O desktop liga o "Hospedar", compartilha a tela, e o app no emulador abre o convite (pelo
endereço `10.0.2.2`, que é este PC visto de dentro do emulador), assiste e confere que os quadros
estão sendo decodificados.

## Guia de deploy passo a passo

Você vai precisar de: um VPS Ubuntu 24.04 limpo (2 vCPU / 1 GB funciona), acesso SSH como root ou
com sudo, um domínio (ou um subdomínio grátis do DuckDNS) e, no seu PC Windows, os requisitos de
desenvolvimento acima (para gerar o instalador).

### 1. Domínio apontando para o VPS

**Opção A, DuckDNS (grátis):**
1. Entre em <https://www.duckdns.org> (login com Google/GitHub etc.).
2. Crie um subdomínio, por exemplo `meugrupo`, que vira `meugrupo.duckdns.org`.
3. No campo *current ip*, coloque o **IPv4 do VPS** e clique em *update ip*. O IP do VPS é fixo,
   então não precisa de script de atualização.

**Opção B, sslip.io (sem cadastro, bom para testes):** use `<ip-com-hifens>.sslip.io`, por exemplo
`203-0-113-7.sslip.io`, que já resolve para aquele IP. Não serve o DNS público da AWS
(`*.amazonaws.com`): o Let's Encrypt recusa esses nomes.

**Opção C, domínio próprio:** crie um registro **A** `share.seudominio.com` → IPv4 do VPS
(TTL baixo, por exemplo 300).

> **Cloudflare**: deixe o registro como **"DNS only" (nuvem cinza)**. O proxy laranja não repassa
> UDP nem TURN e quebra o WebRTC.

Confira de qualquer PC: `nslookup meugrupo.duckdns.org` deve responder com o IP do VPS.

### 2. Firewall do painel do provedor

Se o provedor tiver firewall próprio ("Firewall", "Security group", "Regras de entrada"), libere
**entrada** para:

- TCP: `22`, `80`, `443`, `5349`, `7881`
- UDP: `443`, `50000-50100`

(O que cada porta faz está na seção "Portas e firewall". O ufw dentro do VPS é configurado pelo
script.)

### 3. Levar o código para o VPS

Se o repositório estiver num GitHub privado, basta `git clone`. Sem repositório remoto, use um
*bundle* do git a partir do seu PC (PowerShell, na pasta do projeto):

```powershell
git bundle create sharelite.bundle --all
scp sharelite.bundle root@meugrupo.duckdns.org:/root/
```

No VPS:

```bash
ssh root@meugrupo.duckdns.org
apt update && apt install -y git
git clone /root/sharelite.bundle /opt/sharelite      # ou: git clone <url-do-repo> /opt/sharelite
cd /opt/sharelite
```

### 4. Rodar o setup (cria a chave e sobe tudo)

```bash
sudo ./scripts/setup-vps.sh --domain meugrupo.duckdns.org
```

O script é idempotente (pode rodar de novo sem medo). Ele cria 2 GB de swap, ajusta o kernel,
instala o Docker, configura o ufw, gera `server/.env` com a **chave de acesso** (uma vez só),
confere o DNS, sobe Caddy + auth + LiveKit e agenda a recarga do certificado do TURN. No primeiro
start, o Caddy obtém o certificado do Let's Encrypt (alguns segundos) e o LiveKit espera por ele.

Para ver a chave depois: `sudo grep ^SHARE_KEY= /opt/sharelite/server/.env | cut -d= -f2-`

### 5. Validar de fora

No seu PC, no **Git Bash**, na pasta do projeto:

```bash
./scripts/check-network.sh meugrupo.duckdns.org --ssh root@meugrupo.duckdns.org
```

Tudo deve dar `[ OK ]`: DNS, portas TCP, HTTPS válido, sinalização do LiveKit, `/token` recusando
chave errada, certificado do TURN/TLS, TURN/UDP respondendo STUN e a faixa UDP de mídia (com
`--ssh`). Logs do servidor: `docker compose -f server/docker-compose.yml logs -f`. Uso de
RAM/CPU: `docker stats`.

### 6. Gerar o instalador (no seu PC Windows)

```powershell
npm install
npx install-electron
npm run dist
```

O resultado é `client\release\ShareLite-Setup-0.2.0.exe` (~120 MB; ele instala por usuário, sem
pedir administrador, e cria atalhos).

### 7. Distribuir para os amigos

Mande por um canal privado: o **instalador**, a **URL** (`meugrupo.duckdns.org`) e a **chave**.

- O instalador não é assinado digitalmente, então o Windows SmartScreen pode mostrar "O Windows
  protegeu o computador": clique em **Mais informações → Executar assim mesmo**.
- No primeiro login: Servidor = `meugrupo.duckdns.org`, um nome e a chave. Marque "Lembrar a
  chave": ela fica criptografada pelo Windows (DPAPI).
- Áudio por aplicativo exige **Windows 11**. No Windows 10 o app compartilha só o vídeo e avisa.

### Operação do dia a dia

| Tarefa                         | Como                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| Atualizar o servidor           | `git pull` (ou copie um bundle novo e `git pull /root/sharelite.bundle main`) em `/opt/sharelite` e rode `sudo ./scripts/setup-vps.sh` de novo |
| Trocar a chave (alguém saiu)   | `docker run --rm -v /opt/sharelite:/app -w /app node:24.21.0-alpine node scripts/generate-key.ts --env server/.env --rotate` e depois `docker compose -f server/docker-compose.yml up -d` |
| Ver quem está conectado / logs | `docker compose -f server/docker-compose.yml logs -f livekit`                                      |
| Reiniciar tudo                 | `docker compose -f server/docker-compose.yml restart`                                              |
| Atualizar o app dos amigos     | gerar um novo instalador (suba `version` em `client/package.json`) e reenviar; ele instala por cima |

### Problemas comuns

- **`check-network` falha no HTTPS / LiveKit fica "waiting for the TLS certificate"**: o
  Let's Encrypt não conseguiu validar. Confira o DNS (passo 1) e a porta **80/TCP** no painel
  (passo 2) e veja `docker compose -f server/docker-compose.yml logs caddy`.
- **Conecta, mas o vídeo não chega para alguém**: a rede dessa pessoa bloqueia UDP. O cliente cai
  para TURN/TLS (5349) ou ICE/TCP (7881) sozinho, com um pouco mais de latência; confira essas
  portas no painel.
- **"Chave incorreta" para todo mundo depois de trocar a chave**: cada amigo precisa digitar a nova
  chave (a antiga salva é descartada automaticamente).
- **"Muitas tentativas"**: são 5 chaves erradas em 15 min, e aquele IP fica bloqueado por 15 min.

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
printf 'SITE_ADDRESS=%s\nAUTH_UPSTREAM=127.0.0.1:3000\nLIVEKIT_UPSTREAM=127.0.0.1:7880\n' "$DOMAIN" | sudo tee /etc/sharelite/caddy.env >/dev/null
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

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

## Fase 4 — Compartilhamento de vídeo e visualização (sem áudio) ✅

**Feito**
- Seletor próprio (`desktopCapturer.getSources`) com miniaturas e ícones, abas **Janelas** e
  **Telas**, atualizado a cada 3 s; a própria janela do ShareLite não aparece. Opções: 720p/1080p,
  30/60 fps, "Jogo/vídeo" (`contentHint = motion`, `maintain-framerate`) ou "Texto/código"
  (`contentHint = detail`, `maintain-resolution`). O checkbox de áudio já existe, desabilitado
  até a Fase 5.
- Captura: o renderer arma a fonte escolhida no main e chama `getDisplayMedia`; o
  `setDisplayMediaRequestHandler` entrega **só vídeo** (nunca `audio`, nunca `'loopback'`) e
  recusa qualquer pedido que não venha do seletor. A política de permissões libera `media` apenas
  quando `mediaTypes` vem vazio (captura de tela); qualquer pedido com `audio` ou `video` de
  dispositivo é negado.
- Publicação: H.264 (VP8 de fallback), simulcast desligado, sem backup codec, bitrates
  2,5/4/4,5/7 Mbps via `screenShareEncoding` (o livekit-client ignora `videoEncoding` em screen
  share e o padrão dele é 1080p **15 fps**). Toda publicação passa por `publishGuarded`, que só
  aceita `screen_share` e `screen_share_audio`.
- **Encoder por hardware**: descobri que o Chromium no Windows só usa a GPU (Media Foundation) para
  H.264 Baseline `42001f` e Main `4d001f`; o Constrained Baseline `42e01f`, padrão do LiveKit, vai
  para o OpenH264 (software). O servidor agora habilita esses perfis (`enabled_codecs`) e o cliente
  restringe a oferta a eles antes da negociação (`setCodecPreferences` no `LocalSenderCreated`).
- Visualização: assina só ao abrir ("Assistir"), grade com vários compartilhamentos ao mesmo
  tempo, tela cheia (botão ou duplo clique), volume por stream (já preparado para o áudio),
  fecha sozinho quando a pessoa para de compartilhar.
- Overlay de estatísticas (botão "Estatísticas"): RTT, fps, bitrate, resolução, codec,
  hardware/software, implementação do encoder/decoder, buffer de jitter, motivo de limitação.

**Testado (automatizado)**
- 28 testes unitários (bitrates, constraints sem áudio, escolha de codec e de perfil H.264,
  guarda de publicação recusando microfone/câmera/desconhecido, parser de estatísticas).
- E2E (2–3 apps Electron reais + stack de dev):
  - Janela 1920×1080 que muda a cada frame, compartilhada em 1080p60: recebida em **1920×1080 a
    ~60 fps, H.264 por hardware** (`AMDh264Encoder`, ~6,2 Mbps). **Latência glass-to-glass mediana:
    66 ms** (local; medida decodificando um "farol" com o relógio desenhado no vídeo).
  - Tela inteira 1080p30 "Texto/código": `maxBitrate` 4,5 Mbps, `contentHint = detail`, tela
    3440×1440 reduzida para 1920×804 (mantém o aspecto).
  - Duas pessoas compartilhando ao mesmo tempo e uma terceira assistindo as duas.
  - Só uma track `screen_share` de vídeo é publicada (nada de áudio/microfone/câmera).
- Carga: 1×1080p60 + 4 espectadores → stack com ~174 MB de RAM no total; LiveKit ~84 MB e ~32% de
  um núcleo (Docker Desktop).

**Depende de teste manual seu**
- Teste real entre redes diferentes (latência via internet, TURN).
- CPU do LiveKit no VPS real com 1×1080p60 + 4 espectadores (`docker stats`).
- Comportamento em GPUs NVIDIA/Intel dos amigos (o overlay mostra "(HW)" ou "(SW)" e o encoder).

## Fase 5 — Áudio por processo + garantia de "nunca microfone" ✅

**Feito**
- Addon C++ (`native/`): WASAPI process loopback, cliente por árvore de processos, mixer com
  timer de alta resolução (blocos de 10 ms, pré-buffer de 20 ms, correção de deriva), monitor de
  sessões de áudio e lógica de exclusão *fail-closed* (detalhes em `docs/audio.md`). Build próprio
  com MSVC (sem Python, node-gyp ou CMake), CRT estática.
- **Decisão de projeto (tela inteira)**: em vez de `EXCLUDE_TARGET_PROCESS_TREE`, que só exclui
  uma árvore por cliente, o modo tela captura cada app com sessão de áudio via
  `INCLUDE_TARGET_PROCESS_TREE` e mixa, pulando o Discord, o próprio ShareLite e a lista
  configurável. É o "múltiplos clientes + mixagem" do pedido, feito do jeito que de fato exclui
  várias árvores.
- Modo janela: árvore do processo dono da janela (subindo até a raiz do mesmo executável; UWP
  resolvido); recusa áudio se o app estiver na lista de exclusão.
- Integração: addon num `utilityProcess` → `MessagePort` → `MediaStreamTrackGenerator` → track
  `screen_share_audio` (Opus estéreo 128 kbps, sem DTX/RED). UI: checkbox de áudio no seletor,
  editor da lista de exclusão, linha de status ("Áudio de: … · Excluídos: Discord, ShareLite ·
  Bloqueados: …"), aviso quando o Windows não suporta e o compartilhamento segue sem áudio.

**Bugs achados e corrigidos pelos testes**
- Crash (`0xC0000005`) ao parar: os clientes COM eram liberados numa thread sem COM, depois do
  `CoUninitialize` das threads MTA. Agora são liberados na própria thread de controle.
- O processo que captura ganha uma sessão de áudio própria; sem tratamento, ele virava alvo e
  podia "engolir" a árvore inteira. O motor agora se autoexclui.

**Testado (automatizado)**
- Captura nativa real (6 testes, tocando tons baixos): modo janela isola o app (áudio em processo
  filho incluído); exclusão por PID; **"Discord" simulado** (cópia renomeada do Electron, com o
  áudio num processo filho `Discord.exe`, como o app real) excluído por nome, **inclusive depois de
  reiniciar no meio da captura**; *fail-closed* quando a árvore de um app contém o Discord; modo
  janela recusa app excluído; blocos de 10 ms em tempo real.
- E2E com o app real (5 testes): janela → o outro cliente recebe o tom do app e **não** o do
  "Discord"; tela inteira → idem (nível ~0,021 contra ~0,00004), inclusive com o "Discord"
  reiniciando, e a UI lista o Discord como excluído; Opus `stereo=1`, sem `usedtx`, 128 kbps;
  Windows sem suporte → só vídeo e aviso na UI; **microfone**: `getUserMedia` negado, publicar
  como `microphone` contornando o cliente é **recusado pelo servidor**, e o LiveKit confirma que
  nenhuma track `MICROPHONE` existe.
- Teste estático que falha se o código do cliente usar qualquer API de microfone ou de loopback.

**Depende de teste manual seu (Discord real)**
1. Feche o ShareLite. Entre numa chamada do Discord **app** (não o navegador) com alguém falando.
2. Abra um vídeo do YouTube tocando (Chrome/Edge/Firefox).
3. No ShareLite: Compartilhar → aba **Telas** → marque "Áudio do PC (sem Discord)" →
   Compartilhar.
4. Na barra "Ao vivo" confira: "Áudio de: chrome…" e "Excluídos: Discord…, ShareLite".
5. No outro PC (ou numa segunda conta), assista: deve chegar **só** o áudio do YouTube, **nada**
   da voz da chamada.
6. Ainda compartilhando, feche e reabra o Discord e volte à chamada: a voz continua sem chegar.
7. Teste também o modo **Janelas** com a janela do navegador: só o áudio dele.
Se algo da chamada vazar, anote o que a linha "Áudio de:" mostrava naquele momento: é a lista
exata do que está sendo capturado.

## Fase 6 — Instalador Windows + guia de deploy ✅

**Feito**
- `npm run dist` (raiz): compila o addon e gera `client/release/ShareLite-Setup-0.1.0.exe`
  (electron-builder, NSIS de 1 clique, por usuário, sem pedir admin, atalhos na área de trabalho e no
  menu Iniciar). O addon vai em `resources/native/` (fora do asar). Nenhum `node_modules` é
  empacotado: o renderer é todo bundle do Vite.
- Ícone gerado por script (`client/scripts/make-icon.mts`, sem dependências).
- README com o guia completo: domínio (DuckDNS ou próprio; alerta sobre o proxy da Cloudflare),
  portas no painel do provedor, envio do código ao VPS (git ou `git bundle`), `setup-vps.sh`,
  validação com `check-network.sh`, geração e distribuição do instalador (SmartScreen), operação
  (atualizar, trocar a chave, logs) e problemas comuns.

**Testado (automatizado)**
- Instalador gerado (~121 MB). A **suíte E2E inteira (10 testes) passou contra o app empacotado**
  (`release/win-unpacked/ShareLite.exe`, via `SL_APP_EXE`): login, 1080p60 por hardware com latência
  baixa, compartilhamentos simultâneos, áudio por janela e por tela sem o "Discord" (inclusive
  reiniciando), Windows sem suporte, microfone recusado pelo servidor.

**Depende de teste manual seu**
- Rodar o instalador (não executei para não instalar o app de verdade na sua máquina) e o aviso do
  SmartScreen.

---

## Fase 7 — Hospedar em casa, sem VPS (botão "Hospedar") ✅

**Feito**
- O próprio ShareLite vira servidor: sobe o `livekit-server.exe` (binário oficial 1.13.7 para
  Windows, baixado com verificação de SHA-256 e empacotado com a licença Apache-2.0) e um gateway
  HTTPS próprio numa única porta TCP: `/token`, `/healthz` e proxy de `/rtc` (HTTP + WebSocket).
  A API do LiveKit fica só em 127.0.0.1. A mídia usa **uma** porta UDP (7882) + ICE/TCP (7881).
- O login reutiliza o mesmo código do auth-service do VPS (extraído para `TokenIssuer`, sem
  Fastify): mesma chave em tempo constante, deduplicação de nomes, bloqueio por força bruta e
  permissões só de screen share.
- Certificado autoassinado gerado pelo app (encoder ASN.1 próprio, ECDSA P-256) e **código de
  convite** (`sharelite:…`) com endereço, chave e impressão digital do certificado. O app dos amigos
  aceita só esse certificado para aquele host. Antes de cada login a impressão digital é conferida
  fora do Chromium, porque o Chromium guarda recusas em cache (bug achado pelo E2E).
- UPnP próprio (SSDP multicast + unicast para o roteador, AddPortMapping/DeletePortMapping,
  GetExternalIPAddress), com detecção de CGNAT. Regras do Firewall do Windows com uma única
  elevação (UAC). Instruções manuais quando o roteador não aceita UPnP.
- Telas: "Hospedar neste PC" (estado de cada etapa, convite com copiar, gerar novo convite, entrar
  na própria sala, desligar), login aceitando convite, aviso "Você está hospedando" na sala.
- Robustez: LiveKit reiniciado se cair; processo órfão de uma execução anterior é encerrado; portas
  UPnP fechadas ao sair.

**Testado (automatizado)**
- Unitários: certificado (X.509 válido, autoassinado, handshake TLS real e fixação), convite
  (ida/volta, adulterações), gateway (token, proxy HTTP e WebSocket, 404, rate limit, corpo
  grande), UPnP contra um roteador simulado (inclusive o erro 725), armazenamento das credenciais
  (nada em texto puro; trocar a chave mantém o certificado), config do LiveKit, CGNAT.
- E2E (também no app empacotado): um app hospeda, outro entra com o convite, os dois se veem e o
  compartilhamento de tela passa pelo LiveKit embutido; convite com certificado trocado é recusado
  e o verdadeiro funciona logo em seguida. As outras 10 E2E continuam passando no app empacotado.
- No seu roteador (Huawei, 192.168.3.1): na primeira versão o UPnP "não respondeu". A causa era
  do app: o socket de descoberta ligado em 0.0.0.0 saía pelos adaptadores virtuais (Hyper-V/WSL/
  Docker). Corrigido: a busca agora sai pela placa que alcança o roteador. Com isso o app abriu e
  fechou as portas sozinho no Huawei, e descobriu que ele recebe 192.168.15.41 de outro aparelho
  (o modem da operadora): NAT duplo. O app agora distingue NAT duplo (resolve-se no modem) de
  CGNAT (só a operadora resolve) e mostra as instruções certas para cada caso.

**Não testado (precisa de você)**
- A criação das regras do Firewall do Windows: o comando foi bloqueado pela política de segurança
  do meu ambiente, então só roda no seu uso real (vai aparecer o UAC uma vez).
- Acesso de fora de casa: abrir as portas no roteador e um amigo entrar pela internet (ou você
  pelo 4G do celular, com o notebook no hotspot).
- O acesso de fora no seu caso depende também do modem da operadora (192.168.15.x): redirecionar
  as portas para 192.168.15.41, DMZ para 192.168.15.41 ou modo bridge.

---

## Fase 8 — App Android (só assistir) ✅

**Feito**
- `mobile/`: Expo SDK 58 + React Native 0.88 + `@livekit/react-native`, TypeScript. Login e
  convite reaproveitam o código do desktop (`client/src/shared/login.ts`, `invite.ts`, `url.ts`,
  movidos para lá e importados pelos dois apps).
- Servidor: papel **espectador** no `POST /token` (`role: "viewer"` → `canPublish: false`, sem
  fontes). Vale no VPS e no "Hospedar" (mesmo `TokenIssuer`).
- Telas: login (servidor ou convite, chave guardada criptografada pelo Android Keystore via
  `expo-secure-store`), sala (quem está compartilhando; abre sozinho quando só há um) e player em
  tela cheia deitada, com pinça para zoom (até 6x), arrastar e toque duplo, som liga/desliga, Info
  (resolução, fps, codec, decodificador). Só assina a transmissão que está sendo vista (poupa
  dados móveis). Áudio no modo "mídia". Tela não apaga na sala. Links `sharelite:<convite>` abrem
  o app com o convite.
- Fixação de certificado para o "Hospedar": módulo Expo local em Kotlin
  (`mobile/modules/sharelite-pinning`). Instala um `OkHttpClientFactory` no início do app; o fetch e
  o WebSocket do React Native usam o mesmo cliente, então login e conexão da sala ficam fixados.
  Hosts sem fixação seguem a verificação normal do Android. Antes do login, o certificado é
  conferido à parte (mensagem "certificado não confere" em vez de "servidor inacessível").
- APK: só `arm64-v8a` (35 MB), Android 7+, assinado com chave própria
  (`scripts/make-keystore.mts`, fora do git). Build para o emulador (x86_64) separado.
- Permissões do APK final: só internet, estado da rede, ajustes de áudio e wake lock. Microfone,
  câmera, Bluetooth, armazenamento, vibração e biometria (declarados por bibliotecas) removidos
  no `app.json`.

**Testes**
- Servidor: token de espectador não publica nada (19 testes).
- Android, unitários (18): convite/links, matemática do zoom, varredura estática (nenhuma chamada
  de captura/publicação, pede `role: "viewer"`), `blockedPermissions` e o manifesto final do APK
  sem microfone/câmera.
- E2E no emulador (`client/e2e/android.spec.ts`, `ANDROID_E2E=1`): o desktop hospeda e compartilha
  a tela; o celular abre o link do convite, entra, abre a transmissão e decodifica H.264 (com o
  decodificador de hardware do emulador); pelo servidor, o celular tem 0 faixas e
  `canPublish: false`. Segundo teste: convite com certificado trocado é recusado e o verdadeiro
  funciona em seguida.
- Desktop: 57 unitários e os E2E do "Hospedar" continuam passando depois da mudança do código
  compartilhado.

**Não testado (precisa de você)**
- Celular de verdade: atraso real, decodificação 1080p60, pinça no dedo, troca Wi-Fi ↔ 4G no meio
  da transmissão, som com fone Bluetooth.
- Contra o VPS: o servidor das EC2 ainda roda o auth-service antigo, que ignora o
  `role: "viewer"` (o app continua sem publicar nada, mas o token não fica limitado). Atualizar o
  VPS com `git pull` + `docker compose up -d --build` resolve.

## Fase 9 — Assistir pelo navegador ("Hospedar") ✅

**Feito**
- Página só para assistir em `/assistir#<chave>`, servida pelo gateway do host. Reusa o player, a lista
  e a conexão do app (`client/src/renderer/web.html` e `src/web/`).
- Túnel automático (`client/src/main/host/tunnel.ts`): `cloudflared` 2026.12.2 embutido, com SHA-256
  fixo em `scripts/fetch-cloudflared.mts`. Se falhar ou cair, vale o link direto (certificado próprio) e
  o app tenta de novo após 5 s, 30 s e 2 min.
- `viewerKey`: chave que só gera token de espectador. Arquivos `host.json` antigos ganham a chave sem
  invalidar convites.
- Pelo túnel, os limites de tentativas usam o IP do visitante (`CF-Connecting-IP`); na porta pública
  esse cabeçalho é ignorado.
- Correção: desligar o servidor ou fechar o app com alguém na sala ficava travado, esperando os
  WebSockets abertos.

**Testes**
- Unitários: chave de espectador, rotas da página, túnel (log, falha), migração do `host.json`,
  desligamento com gente conectada.
- E2E (`client/e2e/web.spec.ts`) no Chrome instalado: link direto com vídeo e som; com
  `TUNNEL_E2E=1`, o túnel real da Cloudflare com vídeo.

**Não testado (precisa de você)**
- Amigo em outra rede, Firefox e navegador do celular.

## Critérios de aceite: situação

| Critério | Situação |
| --- | --- |
| 2 clientes em redes diferentes, 1080p60, latência < ~300 ms | Local: 1920×1080 a 60 fps, H.264 por hardware, **66 ms** glass-to-glass. **Entre redes: teste manual.** |
| Chave errada recusada; correta funciona; nome aparece | ✅ unitário + integração + E2E |
| Janela transmite só o áudio daquele app | ✅ nativo + E2E (com "Discord" tocando ao lado) |
| Tela inteira sem a voz do Discord, com o áudio do jogo/vídeo | ✅ com Discord simulado (nativo + E2E, inclusive reiniciando). **Discord real: teste manual (roteiro na Fase 5).** |
| Nenhuma track de microfone, em nenhum cenário | ✅ 6 camadas, incluindo recusa pelo servidor e consulta ao LiveKit |
| Servidor < 500 MB de RAM e < 30% de CPU (1×1080p60 + 4) | RAM: **~174 MB** medidos. CPU: ~32% de 1 núcleo no Docker Desktop (~16% de 2 vCPU equivalentes). **VPS real: teste manual.** |
| Reproduzível a partir do README num VPS limpo | `setup-vps.sh` validado num Ubuntu 24.04 em container (modo `--no-docker`); **VPS real: teste manual.** |

## Roteiro de testes manuais (resumo)

1. **Deploy**: `docs/vps.md` → "Guia de deploy passo a passo" (passos 1 a 5). Os itens do
   `check-network.sh … --ssh root@…` devem ficar todos `[ OK ]`.
2. **Instalador**: `npm run dist`, instalar, passar pelo SmartScreen, logar.
3. **Com amigos em outras redes**: um compartilha a tela em 1080p60 "Jogo/vídeo"; os outros clicam
   em "Assistir" e ligam "Estatísticas". Esperado: RTT baixo, ~60 fps, "H264", codec "(HW)" no
   overlay de quem transmite; atraso perceptível < 0,3 s (dá para conferir com um cronômetro na
   tela). Repita com 2 pessoas compartilhando ao mesmo tempo.
4. **Discord**: roteiro detalhado no fim da Fase 5.
5. **Servidor sob carga**: durante o teste 3 com 4 espectadores, rode `docker stats` no VPS e anote
   a RAM total e a CPU do LiveKit.

# ShareLite

Compartilhamento de tela de baixa latência para um grupo pequeno de amigos (2 a 6 pessoas), no
estilo do Discord, em até 1080p60 e com o **seu próprio servidor**: o PC de alguém do grupo ou um
VPS pequeno.

> 🤖 **Este projeto é 100% feito com IA.** Todo o código, os testes e a documentação foram escritos
> com o [Claude Code](https://claude.com/claude-code). O histórico de cada etapa está em
> [PROGRESS.md](PROGRESS.md).

## O que ele faz

- **Vídeo fluido:** até 1080p a 60 fps em H.264, codificado pela placa de vídeo quando possível.
- **Som do jogo sem vazar a conversa:** transmite o áudio da janela ou da tela, mas nunca a voz do
  Discord.
- **Nunca usa o microfone.** O app não captura nem publica microfone ou câmera.
- **Hospedagem com um clique:** o botão "Hospedar" transforma o seu PC no servidor do grupo.
- **Assistir sem instalar nada:** quem hospeda pode mandar um link que abre no navegador.

| | Windows | Navegador | Android |
| --- | :---: | :---: | :---: |
| Assistir | ✅ | ✅ | ✅ |
| Transmitir | ✅ | – | – |
| Hospedar | ✅ | – | – |
| Servidor "Hospedar" | ✅ | ✅ | ✅ |
| Servidor em VPS | ✅ | – | ✅ |

## Instalação

### Windows

1. Execute o `ShareLite-Setup-<versão>.exe`. Peça o arquivo a quem mantém o grupo ou
   [compile o seu](#compilar).
2. O instalador não é assinado, então o Windows pode mostrar "O Windows protegeu o computador".
   Clique em **Mais informações → Executar assim mesmo**.

Ele instala só para o seu usuário, sem pedir administrador. Para transmitir com som é preciso
**Windows 11**; no Windows 10 o app transmite só o vídeo e avisa.

### Android

Instale o `ShareLite-<versão>.apk` e permita "instalar apps desta fonte" quando o Android pedir.
Detalhes em [docs/android.md](docs/android.md).

### Navegador

Não há o que instalar: abra o link que o anfitrião enviou, no Chrome ou no Edge.

## Como usar

### Hospedar no seu PC

1. Na tela de login, clique em **Hospedar um servidor neste PC → Ligar servidor**.
2. Aceite o pedido de administrador do Windows. Ele aparece uma vez, para liberar o firewall.
3. Envie aos amigos, por um canal privado:
   - **Copiar convite**, para quem tem o app (Windows ou Android);
   - **Copiar link do navegador**, para quem só quer assistir.
4. Digite seu nome e clique em **Entrar na sala**.

O servidor funciona enquanto o ShareLite estiver aberto. Se alguém sair do grupo, use **Gerar novo
convite**: o convite e o link antigos param de funcionar.

**Se o roteador não abrir as portas sozinho**, o app avisa. Na página do roteador, procure
"Encaminhamento de portas" (Port Forwarding, Servidor virtual ou NAT) e crie estas regras para o IP
do seu PC, que o app mostra:

| Protocolo | Porta | Para quê |
| --- | --- | --- |
| TCP | 7880 | Login e sinalização |
| TCP | 7881 | Mídia, para redes que bloqueiam UDP |
| UDP | 7882 | Mídia |

### Entrar numa sala

- **Com convite:** cole o código `sharelite:…` em **Servidor ou código de convite**, digite seu nome
  e clique em **Entrar**.
- **Com servidor em VPS:** digite o endereço, seu nome e a chave de acesso.
- **Pelo navegador:** abra o link e digite seu nome.

### Transmitir

Clique em **Compartilhar**, escolha uma janela ou tela, a resolução, os quadros por segundo e se
quer enviar o som. Na lista de participantes, quem está transmitindo aparece com o botão
**Assistir**. **Estatísticas** mostra fps, bitrate e codec.

### Sobre o link do navegador

- Ele é criado por um túnel gratuito da Cloudflare, sem conta e sem configuração, e **muda cada vez
  que o servidor é ligado**.
- Só a página, o login e a sinalização passam pela Cloudflare. O vídeo e o som vão direto do PC de
  quem hospeda.
- Se o túnel não subir, o app mostra um link direto para o seu IP. O navegador avisa "Sua conexão não
  é particular", porque o certificado é próprio: clique em **Avançado → Continuar**. Nesse caso, o
  navegador não consegue detectar um impostor no meio do caminho.
- Safari e iPhone não são suportados. O Firefox ainda não foi testado.

## Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| Ninguém de fora consegue entrar | Confira as três portas no roteador e o firewall do Windows. |
| O app avisa sobre **CGNAT** | Abrir portas não resolve. Peça um IP público à operadora ou use um [VPS](docs/vps.md). |
| O app avisa sobre **outro roteador na frente** | Redirecione as portas também no modem da operadora ou coloque-o em modo bridge. |
| O convite parou de funcionar | O IP da casa pode ter mudado, ou alguém gerou um novo convite. Envie o atual. |
| A imagem trava com muita gente | Falta upload: 1080p60 para 4 amigos usa cerca de 28 Mbps. Reduza a resolução ou os fps. |
| "O certificado não confere" | O servidor não é o do convite. Peça um convite novo. |
| A voz do Discord vaza | Use o app do Discord. No navegador, ele não pode ser separado das outras abas. |

## Compilar

Requisitos:

- Windows 11 e Node.js 22.18 ou mais novo
- Visual Studio 2022 Build Tools, com "Desktop development with C++" e o Windows SDK
- Docker Desktop, só para testar o servidor de VPS localmente
- Android Studio, só para [compilar o APK](docs/android.md)

```powershell
npm install
npx install-electron     # baixa o Electron
npm run dist             # gera client\release\ShareLite-Setup-<versão>.exe
```

O `npm run dist` compila o módulo de áudio e baixa o LiveKit e o `cloudflared`, conferindo o SHA-256
dos dois.

### Desenvolver

```powershell
npm run build -w native            # módulo de áudio em C++
npm run fetch-livekit -w client    # servidor de mídia usado pelo "Hospedar"
npm run fetch-cloudflared -w client
npm run dev -w client              # abre o app em modo de desenvolvimento
```

- No terminal do VS Code, a variável `ELECTRON_RUN_AS_NODE` pode impedir o app de abrir. Use um
  terminal comum.
- A página do navegador vem do último `npm run build -w client`; ela não recarrega no modo `dev`.

### Testar

```powershell
npm run lint
npm run typecheck
npm test                 # unitários e captura de áudio real (toca tons baixos por cerca de 1 min)
```

Se o Vitest falhar com `Cannot read properties of undefined (reading 'config')`, o terminal abriu a pasta
com `c:` minúsculo, o que é comum no VS Code. Entre de novo com `cd C:\\caminho\\do\\projeto`.

Os testes de ponta a ponta abrem o app de verdade e **capturam a sua tela**:

```powershell
docker compose -f server/docker-compose.dev.yml up -d --build
npm run test:e2e -w client
```

Os de "Hospedar" e do navegador não precisam do Docker. Dentro de `client/`:

```powershell
npm run build
npx playwright test host.spec.ts web.spec.ts
$env:TUNNEL_E2E = "1"; npx playwright test web.spec.ts    # inclui o túnel real da Cloudflare
```

O servidor de desenvolvimento e o "Hospedar" usam as mesmas portas. Para hospedar no mesmo PC, pare
o primeiro com `docker compose -f server/docker-compose.dev.yml stop`.

## Como funciona

```
 Quem transmite ──vídeo e som (WebRTC)──▶ LiveKit ──▶ quem assiste (app, Android, navegador)
                                             ▲
                        login e sinalização (HTTPS/WSS)
```

O [LiveKit](https://livekit.io) recebe cada transmissão e a repassa aos espectadores. No modo
"Hospedar", ele roda dentro do app, atrás de um servidor HTTPS próprio. No VPS, roda em Docker, atrás
do Caddy.

| Pasta | Conteúdo |
| --- | --- |
| `client/` | App Windows (Electron, React, TypeScript), "Hospedar" e página do navegador |
| `native/` | Captura de áudio por processo (C++, WASAPI) |
| `mobile/` | App Android só para assistir (Expo, React Native, Kotlin) |
| `server/` | Servidor para VPS: LiveKit, Caddy e o serviço de login |
| `scripts/` | Configuração do VPS, geração de chaves e diagnóstico de rede |
| `docs/` | Guias detalhados |

Mais detalhes: [servidor num VPS](docs/vps.md) · [app Android](docs/android.md) ·
[áudio e garantias de privacidade](docs/audio.md) · [histórico do projeto](PROGRESS.md)

## Segurança

- O convite traz a impressão digital do certificado do anfitrião. Os apps recusam qualquer outro
  servidor que tente se passar por ele.
- O Android e o navegador recebem um acesso que o servidor limita a assistir. O link do navegador usa
  uma chave própria, que não permite transmitir.
- As chaves salvas no PC são criptografadas pelo Windows (DPAPI).
- **Convites e links dão acesso à sala.** Envie-os só por canais privados.
- Chaves (`*.pem`, `*.key`, keystores), arquivos `.env` e binários ficam fora do git. Guarde um backup
  da [chave de assinatura do Android](docs/android.md): sem ela, não dá para atualizar o app
  instalado.

## Licença

Projeto privado, sem licença de uso ou redistribuição. O instalador inclui o LiveKit e o
`cloudflared`, ambos sob a licença Apache 2.0.

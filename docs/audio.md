[← Voltar ao README](../README.md)

# Áudio (como funciona e garantias)

## Microfone: nunca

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

## Captura por processo (addon nativo `native/`)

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

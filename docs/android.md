[← Voltar ao README](../README.md)

# App Android (só assistir)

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

## Compilar o APK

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

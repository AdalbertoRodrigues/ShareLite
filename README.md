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

O guia completo de deploy é escrito na Fase 6 (veja `PROGRESS.md` para o andamento).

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

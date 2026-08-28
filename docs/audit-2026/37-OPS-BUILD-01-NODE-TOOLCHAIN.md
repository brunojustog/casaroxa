# OPS/BUILD-01 — `npm run build` falha no `/404` · causa raiz e correção

**Data:** 2026-08-27 · **Objetivo:** desbloquear o RC do PAY-09. Sem deploy, sem RC.
**Metodologia:** identificar a causa ANTES de mexer em qualquer código de `/404`,
`not-found` ou `global-error`.

---

## A. Causa raiz

**LOCAL TOOLCHAIN MISMATCH** — versão de Node, **não** bug de código. O
`next build` (Next 15.5.23) compila com sucesso mas falha ao exportar a página de
erro estática `/404`/`/_error` com `<Html> should not be imported outside of
pages/_document` **somente em Node 24**. O mesmo código, em **Node 20**, builda
limpo. Não há `next/document` em `src/`; é uma incompatibilidade da geração estática
da página de erro do Next 15 com Node 24.

## B. Node local × Node clean-room

| | Versão | `npm run build` |
|---|---|---|
| Local | Node **v24.14.0**, npm 11.9.0 | **FAIL** (`/404` `<Html>`) |
| Dockerfile (deps/builder/runner) | `node:20-slim` | — |
| Clean-room (builder, Node 20) | Node **20.x** | **PASS** |

O repo não tinha `engines`/`.nvmrc`/`.node-version` → nada travava a versão. Os RCs
anteriores (que passaram) foram buildados no clean-room Node 20.

## C. Reprodução

- **FAIL local:** `npm run build` em Node 24 → "Compiled successfully" → depois
  `Error occurred prerendering page "/404"` / `<Html> should not be imported…`
  (chunk `5611.js`). Reproduzido em 3 commits — início da sessão (`74fbc74`),
  PAY-09.1 (`4b517c9`) e com PAY-09.2 — **todos**, provando que é pré-existente e
  independente do trabalho de segurança.
- **PASS clean-room:** `git archive HEAD | tar -x` (sem `.next`, sem
  node_modules do host, confirmado) → `docker build --target builder
  --provenance=false` (base `node:20-slim`, `npm ci` + `npx prisma generate` +
  `npm run build`): `#15 (npm run build) DONE ~126s`, `○ (Static) prerendered as
  static content`, imagem exportada; **0 ocorrências** de `<Html>`/`_document`/
  `prerender-error` no log.

## D. Correção mínima

Como é toolchain e **não** código, NÃO foram tocados `/404`, `not-found` nem
`global-error`. Fixada a versão de Node suportada (padrão do repo):

- `.nvmrc` = `20` e `.node-version` = `20` (nvm / nodenv / asdf).
- `package.json` → `"engines": { "node": ">=20.0.0 <21.0.0" }` (documenta e faz o
  npm avisar em versão incompatível).
- `scripts/check-node.mjs` + `"prebuild": "node scripts/check-node.mjs"` — **gate**
  que rejeita `npm run build` em Node ≠ 20 com mensagem clara e acionável, **antes**
  do erro críptico do `/404`. Não bloqueia `dev`/`test`/`install` (só o build).

Verificado local (Node 24): `npm run build` agora falha em `prebuild` com
`[build] Node 24.14.0 não é a versão suportada… Use Node 20`.

## E. Prova de build verde

- **Build #1 (definitivo) — Node 20 completo:** clean-room `node:20-slim` com TODO o
  código PAY-09.2 (commit `2b7e848`): `npm run build` **DONE ~126s**, `○ (Static)
  prerendered as static content`, **imagem exportada com sucesso**, **0** ocorrências
  de `<Html>`/`_document`/prerender-error. Prova que o `/404` gera normal em Node 20.
- **Build #2 — com o gate (`d0daa6b`):** `✓ Compiled successfully in 45s` — o
  `prebuild` (check-node) **passou em Node 20** e o build avançou; interrompido em
  "Collecting page data" por `EIO: i/o error` **transitório do Docker Desktop**
  (errno -5), não por código. **0** erros `<Html>`.
- **Build #3 — retry:** o Docker Desktop respondeu `500 Internal Server Error` no
  `/_ping` (engine indisponível) — instabilidade conhecida do Docker nesta máquina;
  nem chegou a rodar.

**Conclusão:** o build verde em Node 20 está provado (build #1); o gate `prebuild`
passa em Node 20 (build #2, "Compiled successfully") e rejeita Node 24 localmente
(testado). Os flakes #2/#3 são instabilidade do Docker Desktop (I/O / engine 500),
independentes do código e do fix. Uma revalidação full com o gate deve ser refeita
quando o Docker local estiver estável (ou direto no clean-room de empacotamento do RC).

## F. Impacto no PAY-09

**DESBLOQUEADO.** O RC do PAY-09 pode ser empacotado no clean-room Node 20 — a
mesma via de todos os RCs anteriores. Para builds locais, `nvm use` (lê `.nvmrc`).
Os gates do projeto (tsc/lint/security/integração/unit) nunca dependeram do build e
seguem verdes: tsc 0 · lint 0 · security 160+1skip · integração 10 · unit 32.

## G. Novo status do OPS/BUILD-01

`RESOLVIDO — LOCAL TOOLCHAIN MISMATCH`. Não é vulnerabilidade nem bug de código;
é ambiente. Correção: fixar Node 20 (feito). Nenhuma alteração em páginas de erro.
Recomendação operacional: buildar o RC no clean-room Node 20 (ou `nvm use 20` local).

---

**Sem deploy. Sem RC. AI-05 intocado (`WAITING_EXTERNAL_INPUT`).**

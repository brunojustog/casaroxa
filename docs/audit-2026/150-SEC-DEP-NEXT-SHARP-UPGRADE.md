# 150 — SEC-DEP-01 · Upgrade de segurança Next.js + sharp (desbloqueio do RC de PAY-13)

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Base:** `6811c53` (runtime PAY-13; HEAD do branch `172cf12` = 6811c53 + testes + docs, src/prisma idênticos) · **Runtime resultante:** **`8a22512`** · **Produção:** ainda `51b2de3`, schema 57 (sem deploy, sem RC neste GO).

## 1. Advisories

| Advisory | Pacote | Faixa vulnerável | Versão atual afetada? | 1ª corrigida | Aplicabilidade nesta app |
|---|---|---|---|---|---|
| GHSA-p293-qw3h-jr36 (CVE-2026-75604, CVSS 9.0) | `next` | ≥13.4.0 <15.5.24; 16.0.0–16.3.2 | **SIM** (15.5.23) | 15.5.24 / 16.3.3 | RCE não autenticada por path traversal **só em servidores Windows**. Produção = container Linux (`node:20-slim`) → não explorável em prod; dev roda em Windows (`next dev` local). Sem workaround. |
| GHSA-2xp9-vwfh-vxw4 (CVSS 9.5) | `next` | ≥10.0.0 <15.5.24; 16.0.0–16.3.2 | **SIM** | 15.5.24 / 16.3.3 | RCE não autenticada na Image Optimization API ao processar AVIF (libheif via sharp). `/_next/image` está ativo (logo e imagens locais; 12 usos com `unoptimized`); `images.formats` não configurado (webp) e sem `remotePatterns` → só fontes locais, mas a rota existe e decodifica pelo sharp. 15.5.24 desliga a otimização AVIF; 15.5.25 só a reativa com sharp ≥0.35.4. |
| GHSA-rgj7-g3m4-5g8c (CVSS v4 8.9) | `sharp` (direta: `dependencies` + `overrides`; também opcional do `next`) | <0.35.4 | **SIM** (0.35.3, libvips 1.3.2) | 0.35.4 (libheif 1.23.2) | `upload.service.ts` passa buffers de upload pelo sharp; a checagem de MIME (jpeg/png/webp) é por cabeçalho declarado, não por conteúdo → HEIF adversarial chegaria ao libheif. Aplicável. |

Fonte: `npm audit --json` (faixas) + páginas GHSA (condições, patched). Residual: `js-yaml` 4.3.1 (high, GHSA-2883-xcg3-v3hh) via `eslint@9.39.5 → @eslint/eslintrc` — **dev-only**, fora do escopo deste GO.

## 2. Versões antes

`next` 15.5.23 (pin exato) · `react` / `react-dom` 19.0.0 · `sharp` ^0.35.3 → 0.35.3 (libvips 1.3.2). `package.json` md5 `8a1b5e48…`, `package-lock.json` md5 `5ba70008…` (último toque `25ec7bb`, 2026-09-08 17:38 −03).

## 3. Versões depois (upgrade mínimo)

`next` **15.5.24** (menor patch corrigido para os dois advisories; mesmo major/minor; `engines` e `peer react` inalterados) · `sharp` **^0.35.4 → 0.35.4** (libvips 1.3.3, libheif 1.23.2) em `dependencies` e `overrides` · `react`/`react-dom` **19.0.0 (inalterados)**. Prisma, Auth.js, Anthropic, Tailwind e demais: **não tocados**.

## 4. Delta package / lock

- `package.json`: 2 linhas semânticas (`next`, `sharp` ×2 ocorrências).
- `package-lock.json`: **37 entradas** com versão alterada, **2 diretas** (`next` 15.5.23→15.5.24, `sharp` 0.35.3→0.35.4) e **35 transitivas**: `@next/env`, `@next/swc-{darwin-arm64,darwin-x64,linux-arm64-gnu,linux-arm64-musl,linux-x64-gnu,linux-x64-musl,win32-arm64-msvc,win32-x64-msvc}` 15.5.23→15.5.24; `@img/sharp-{darwin-arm64,darwin-x64,freebsd-wasm32,linux-arm,linux-arm64,linux-ppc64,linux-riscv64,linux-s390x,linux-x64,linuxmusl-arm64,linuxmusl-x64,wasm32,webcontainers-wasm32,win32-arm64,win32-ia32,win32-x64}` 0.35.3→0.35.4; `@img/sharp-libvips-{darwin-arm64,darwin-x64,linux-arm,linux-arm64,linux-ppc64,linux-riscv64,linux-s390x,linux-x64,linuxmusl-arm64,linuxmusl-x64}` 1.3.2→1.3.3. Nenhuma outra dependência mudou (diff real 161 linhas; o restante do diff bruto é fim de linha LF/CRLF). `npm install` local: "changed 6 packages".

## 5. Delta de runtime

`git diff 6811c53 8a22512 -- src prisma` = **só `src/domain/payable.test.ts`** (teste unitário do commit `6dcd9fc`, anterior a este GO). Runtime/domínio: **0**. `next.config.mjs` inalterado. Nenhum ajuste de compatibilidade foi necessário.

## 6. Audit antes / depois

| | antes (`172cf12`) | depois (`8a22512`) |
|---|---|---|
| `npm audit --omit=dev` | 2 (1 critical `next`, 1 high `sharp`) | **0** |
| `npm audit` (total) | 3 (+ js-yaml high dev) | 1 (js-yaml high, dev-only) |
| Gate RC (prod critical = 0, prod high = 0) | ✘ | **✔** |

## 7. Build (Node 20, clean-room)

Imagem de validação `casa-roxa-gestao:secdep-20260909-8a22512` — `Dockerfile` (`node:20-slim@sha256:2cf067cf…`, `npm ci` → "added 574 packages", `--no-cache`): **BUILD PASS** (Compiled successfully 39,7 s; 52/52 páginas). Image ID `sha256:8cc221c9013ec9a7068ca6b85a4b899b946e6cc47de28492924164e5b5b2063a`; labels revision `8a22512`, lock `5d74a984df5ea03808e1ee5e95a323f83b365783bc3c4c217f49a76198d11444`, created 2026-09-09T12:34:43Z; `/app/COMMIT commit=8a22512`; `node v20.20.2`; no runner: `next` 15.5.24, `sharp` 0.35.4, `@img/sharp-libvips-linux-x64` 1.3.3. Não é artefato de release (sem tar/sha); o RC fará build próprio.

## 8. Regressão PAY-13 / PAY-10

Suítes sobre `8a22512`: `pay-13-stale-pending-charge` 24 GREEN + 1 expected fail (PAY-13a), `pay-10-late-payment`, `data-006`, `data-033/034` — todas verdes na execução alvo e na integração completa final. Comportamento idêntico: stale-high/low e provider↔local não concluem (fato preservado, exceção 1×), matched RECEIVED conclui 1×, PAY-10 precede, matched PENDING reusa, stale PENDING nega, RECEIVED em conferência nega. Marcadores no bundle da imagem: `STALE_CHARGE` 2, `PROVIDER_AMOUNT_MISMATCH` 1, `[PAY-13]` 1, `payment-under-review` (client) 1, `pay13-received-mismatch` (admin) 1; DATA-034 `FOR UPDATE` 3; PAY-10 2; UX-KDS-02 3.

## 9. Regressão Next / App Router (container Node 20 contra o banco de staging)

- Boot: migrations "No pending migrations" (57), seed crítico OK. Rotas públicas `/`, `/cardapio`, `/login`, `/emporio` 200; `/vendas`, `/hoje`, `/produtos`, `/api/health` sem sessão → 307 `/login?callbackUrl=…`.
- **Server Actions**: ação legítima `advanceOperationalOrderAction` (id `40076785…dbd4` extraído do bundle cliente) com JWT de admin → **HTTP 200 `{"ok":false,"error":"Venda não encontrada."}`** (resolução + auth + erro de negócio; sem erro de Server Reference). Sondas fabricadas: sem sessão → 307 (middleware); com sessão e id inexistente → **404 "Server action not found"** e log `The Server Reference ID did not match the expected format` (rejeição esperada, sem 500).
- **Rotas/API**: webhook Asaas sem token 401, token errado 401 (PAY-01 fail-closed); `initiate` cross-origin 403 (PAY-09), same-origin com venda inexistente 404, status de pagamento inexistente 404.
- **Admin (JWT)**: `/vendas`, `/hoje`, `/produtos`, `/pedidos`, `/encomendas`, `/configuracoes`, `/clientes`, `/estoque` → 200.
- **Browser** (container): `/`, `/cardapio`, `/emporio`, `/produtos`, `/vendas` → **0 erros de console / 0 hidratação**; `/_next/image` do logo 200 (w 48/1920) via `next/image`.
- Log do container: nenhum erro além da sonda fabricada.

## 10. sharp / Image Optimization (Linux)

No container: `sharp_native_load=OK vips=8.18.6 heif=1.23.2 platform=linux glibc 2.36`, encode webp OK. `/_next/image?url=/logo.png` → **200 image/webp** para w 256/384/640/1080; `/menu/costela.png` w 640 → 200 webp 86 kB; `Accept: image/avif` → **webp** (AVIF desligado em 15.5.24, esperado); sem `Accept` → png passthrough; largura fora da lista → 400; URL remota → 400 (sem `remotePatterns`). Windows (dev, `next dev` local): páginas públicas e admin já validadas no doc 149 com o mesmo sharp API (upgrade não altera a API usada por `upload.service`).

## 11. Suítes (local, Node 24; container = Node 20)

| Gate | Resultado |
|---|---|
| Alvo (32 arquivos) | 268/270 + 1 expected fail; **1 flake**: `data-019-invariants` §19 (outbox esperado SKIPPED/PENDING) |
| Unit | 132 passed · Components 46 passed · Security 189 passed (PAY-01 incluído) |
| tsc / lint | 0 / 0 |
| Integração completa, 1ª execução | 405/415: 9 falhas, todas da família **outbox** (`opsext-02-outbox` ×8, `data-019-cancel-loyalty` §16) — linhas ficaram `PENDING`: o worker compara `nextAttemptAt` (default `now()` do Postgres) com `Date` do JS; skew entre o relógio da VM Docker e o host torna linhas recém-criadas "futuras". Skew medido logo depois: 1 ms (1ª amostra 129 ms). Nenhum desses testes toca `next`/`sharp`. |
| Os 3 arquivos isolados | 35/35 |
| **Integração completa, execução final (12:33:18Z–12:34:28Z)** | **54 arquivos · 414 passed · 1 expected fail (PAY-13a) · 0 waiver** |

## 12. Schema / EtherHiding / PAY-13a-b-c

- **Schema delta 0 · migrations 0** (57 no repo e na imagem; `last=20260903140000_data057_casa_churrasco_subcategory`).
- **EtherHiding** (scan no container): `bsc-dataseed`/`binance`/`ethers`/`web3`/`atob(unescape`/`currentScript.remove`/`checkUA`/`webdriver+eval`/endereços 0x = 0; `eth_call` 4 e `clearfake` 3 = apenas FAXINEIRO (non_faxineiro 0); `fromCharCode` 2 não-FAXINEIRO = `importar/page.js` e `api/export/pdf` (bibliotecas xlsx/pdf, **mesma assinatura do RC 146**); `isBot` 117 = util `userAgent` do Next (amostra `isBot:function(){return e}`); scripts externos em HTML 0; libs cripto 0 → **malicioso 0**, nenhum artefato novo.
- **PAY-13a = BLOCKED BY SCHEMA DESIGN · PAY-13b = OPEN** (não tocados).
- **PAY-13c (novo, OPEN, não bloqueante)**: a notificação administrativa da exceção PAY-13/PAY-10 é push fire-and-forget (não durável); o fato e a reconciliação seguem deriváveis do banco e visíveis em `/vendas/[id]`. Sem outbox novo neste GO.

## 13. Veredito

**SEC-DEP-01 = FIXED IN STAGING** (`8a22512`): 3 advisories eliminados com o menor upgrade (patch de `next`, patch de `sharp`), `npm audit --omit=dev = 0`, runtime/schema 0, build Node 20 PASS, sharp nativo Linux OK, PAY-13/PAY-10 idênticos, App Router/Server Actions/rotas sem regressão, EtherHiding 0. Produção (`51b2de3`) permanece exposta aos advisories até um RC. **Blocker de RC restante: nenhum técnico** — só a decisão de escopo (RC = PAY-13 + SEC-DEP-01, runtime-only, sem PAY-13a). Próximo GO sugerido: **RC BUILD `release-<data>-pay13secdep-8a22512`** sobre `51b2de3`, com os gates dos docs 141/146.

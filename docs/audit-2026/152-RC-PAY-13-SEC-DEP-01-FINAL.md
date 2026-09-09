# 152 — RC PAY-13 + SEC-DEP-01 FINAL · artefato congelado

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `51b2de3`, schema 57 (reconfirmado 13:24:36Z) · **RC runtime:** **`1b0081f`** · **Artefato:** `casa-roxa-gestao:release-20260909-pay13secdep-1b0081f` · **Sem deploy.**

## 1. Motivo do STOP anterior (doc 151 §5)

A imagem produtiva transporta o toolchain de desenvolvimento (Dockerfile copia `node_modules` inteiro; entrypoint usa `npx tsx` nos seeds) e, com ele, `js-yaml 4.3.1` (GHSA-2883-xcg3-v3hh, high, dev-only). O GO proibiu aceitar "dev-only, logo não está no runtime" e pediu remediação mínima antes de retomar o RC (SEC-DEP-01b).

## 2. Advisory js-yaml

GHSA-2883-xcg3-v3hh · `js-yaml` ≥4.0.0 <4.3.2 (`maxTotalMergeKeys` não limita CPU em merge sources vazios) · **primeira corrigida 4.3.2** · cadeia `eslint@9.39.5 → @eslint/eslintrc@3.3.6 (js-yaml ^4.3.0) → js-yaml@4.3.1` · única dependente de js-yaml no lock (`npm ls js-yaml`).

## 3. Método de correção (ordem de preferência do GO)

1. patch do pacote pai: `@eslint/eslintrc@3.3.7` (declara `js-yaml ^4.3.2`) existe, mas mudaria 2 pacotes;
2. **resolução normal do lock para a versão corrigida — escolhida**: `@eslint/eslintrc@3.3.6` já declara `^4.3.0`, então `npm update js-yaml` resolve 4.3.2 **dentro do range declarado**, sem override, sem `--force`, sem mudança em `package.json`;
3. (não necessário) atualização de eslint/eslintrc.

Comando: `npm update js-yaml --no-audit --no-fund` → "changed 1 package". Commit `1b0081f` (lock-only).

## 4. Delta de pacotes

- `package-lock.json`: **1 entrada transitiva** (`node_modules/js-yaml` 4.3.1 → 4.3.2, `dev: true`); diff real 3+/3−.
- `package.json`: 0 · `src/**`: 0 · `prisma/**`: 0 · `Dockerfile`: 0 (`git diff 8a22512 1b0081f -- src prisma Dockerfile package.json` vazio).
- Contrato preservado: `next` 15.5.24 · `sharp` 0.35.4 · `react` 19.0.0 · `react-dom` 19.0.0 (`npm ls --depth=0` e dentro da imagem).

## 5. Audit

| | 8a22512 | **1b0081f** |
|---|---|---|
| `npm audit` (total) | 1 high (js-yaml, dev) | **0** |
| `npm audit --omit=dev` | 0 | **0** |
| `npm ci` clean-room Node 20 (build) | — | 574 pacotes, **0 vulnerabilidades** |

## 6. SEC-DEP-02 (novo, OPEN / HARDENING)

O container produtivo transporta desnecessariamente o toolchain de desenvolvimento (`eslint`, `@eslint/eslintrc`, `typescript`, `tsx`, etc.). Presente na imagem RC (`eslint=1 tsx=1`) e na imagem de prod `51b2de3`. Escopo futuro: multi-stage/prune de devDependencies, estratégia de seed sem `tsx` (JS compilado ou stage dedicado), remover eslint/typescript/tsx do runner, reduzir superfície de ataque. **Não implementado neste RC.** Nesta release a vulnerabilidade conhecida foi removida (js-yaml 4.3.2 na imagem, §12), o toolchain permanece.

## 7. Identidade das fontes PAY-13

`git diff 6811c53 1b0081f -- src prisma ':(exclude)*.test.ts'` = vazio → os 7 arquivos PAY-13 são byte-idênticos a `6811c53`/`8a22512`. Lineage: `51b2de3` → `6811c53` (PAY-13, 7 arquivos +241/−15) → `8a22512` (next/sharp) → `1b0081f` (js-yaml lock) — todos ancestrais confirmados; merge-base com prod = `51b2de3`.

## 8. Suítes (1ª execução, banco limpo, 13:23:46Z–13:26:23Z)

| Gate | Resultado |
|---|---|
| Targeted (32 arquivos: PAY-13, PAY-10, DATA-006/007/013/018/019/033/033a/034, F1.0/1.1/1.2, DATA-001/003/009/010a, R1, idempotência, UX-KDS, OPORD, B3.1, /hoje, /pedidos, RBAC) | **269 passed · 1 expected fail (PAY-13a) · 0 inesperadas** |
| Full integration | **54 arquivos · 414 passed · 1 expected fail · 0 inesperadas · 0 waiver** (TEST-FLAKE-01 não reapareceu) |
| Unit / Components / Security | 132 / 46 / 189 passed |
| tsc | 0 |
| lint (gate especial após mudar a cadeia eslint → js-yaml) | **0**, sem nova configuração, suppression ou mudança de código |
| audit | 0 total · 0 `--omit=dev` |

PAY-13 (§10 do GO): stale-high, stale-low, provider mismatch 90/110, matched exactly-once, PAY-10 (matched e mismatched), matched PENDING reuso, stale PENDING 409, UNDER_REVIEW 409, idempotência da exceção (replay ×3, concorrente ×3, RECEIVED→CONFIRMED) — GREEN. PAY-13a: único expected fail (providerCalls 2), OPEN / BLOCKED BY SCHEMA DESIGN, não é waiver. PAY-13b OPEN (OVERDUE/FAILED/CANCELLED sem reemissão, teste documenta). PAY-13c OPEN / non-blocking (push não durável; estado derivável). DATA-033/034: payable canônico, cupom, cap, concorrência manual, troco — GREEN.

## 9. Next / Server Actions (container do RC, Node 20, banco de staging)

Ação legítima `advanceOperationalOrderAction` (id `40ad1c32…906d87` do bundle cliente) com JWT admin → 200 `{"ok":false,"error":"Venda não encontrada."}` (resolve); fabricada com sessão → 404 "Server action not found" (log `Server Reference ID did not match`, sem 500); sem sessão → 307 `/login?callbackUrl=…`; admin 8 páginas 200; webhook/initiate fail-closed (doc 150/151).

**Hidratação**: RC e prod comparados no browser (containers `1b0081f` em :3200 e `51b2de3` em :3201, mesmas páginas, mesmos cookies). Um `Minified React error #418` (hydration mismatch, recuperável — a árvore é regenerada no cliente, página funcional) apareceu de forma **intermitente em ambas as imagens**, inclusive na de produção (`/produtos` e páginas seguintes em :3201), e não apareceu em passes isolados do RC (`/vendas/[id]`, `/produtos`, checkout A/B/C/D). Layout/`SaleNotificationBell` (client, texto relativo "há N min" via `Date.now()`) e `/produtos` são byte-idênticos a prod. Classificação: **UX-HYD-01 (pré-existente, intermitente, não bloqueante, fora do RC)**; 0 erros de hidratação atribuíveis ao RC.

## 10. sharp / imagens

Na imagem RC: `sharp_native_load=OK vips=8.18.6 heif=1.23.2`, libvips 1.3.3. Container: `/_next/image` 200 webp (w 256/384/640/1080; `costela.png` w 640 86 kB), `Accept: image/avif` → webp (AVIF desligado em 15.5.24, esperado), sem Accept → png, largura inválida 400, URL remota 400. Browser: home/cardápio/`/produtos`/`/vendas` com `next/image` 200; 0 erro de imagem.

## 11. Recon de produção (read-only, 13:24:36Z)

`51b2de3` (`lock 08bde82c…`), restarts 0, schema 57/0 pendentes. OnlinePayment total 3: RECEIVED 2 (`#37`, `#104`), OVERDUE 1 (`#80`, venda cancelada), PENDING 0, CONFIRMED 0; **stale-high 0 · stale-low 0** (MATCH 3/3); >1 cobrança por venda 0; ABERTA com cobrança 0. **Casos stale reais: 0.** 0 mutações.

## 12. Artefato (um build, um save, 13:26Z–13:46Z)

| Campo | Valor |
|---|---|
| tag | `casa-roxa-gestao:release-20260909-pay13secdep-1b0081f` |
| source production base | `51b2de3` |
| runtime | `1b0081f` (`1b0081f999f7478c6b0b3c3acbbb418e6967e440`), parent `6c4cb63` |
| Image ID | `sha256:b9dca901b8dc60eaf91f8d66fd62d542fc6b640548148213bcd663a4bf07c918` (igual após o save) |
| OCI revision | `1b0081f` · created `2026-09-09T13:26:57Z` · title `casa-roxa-gestao` |
| `/app/COMMIT` | `commit=1b0081f lock_sha256=38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa build_date=2026-09-09T13:26:57Z` |
| Node | v20.20.2 (`node:20-slim@sha256:2cf067cf…`) |
| lock SHA | `38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa` (fonte = label = COMMIT) |
| tar SHA-256 | `b859fc65a8bf092a6270db1ab01afc669df5aa0c1d0b6ff462e007d91688c91d` |
| tar bytes | 417 119 232 (`F:\tmp\rcx-kds-artifacts\casa-roxa-gestao-release-20260909-pay13secdep-1b0081f.tar` + `.sha256`); integridade OK, 27 entradas, 0 `.env` |
| build | `npm ci` 574 pacotes 0 vuln · Compiled successfully 47 s · 52/52 páginas · migrations 57 (`last=20260903140000_data057_casa_churrasco_subcategory`) |
| dentro da imagem | next 15.5.24 · sharp 0.35.4 · libvips 1.3.3 · react 19.0.0 · **js-yaml 4.3.2** (vulnerável ausente; 0 requirers no runtime) · eslint/tsx presentes (SEC-DEP-02) · marcadores PAY-13 (`STALE_CHARGE` 2, `PROVIDER_AMOUNT_MISMATCH` 1, `[PAY-13]` 1, `payment-under-review` 1, banner 1), DATA-034 `FOR UPDATE` 3, PAY-10 2 |

Segurança final da imagem: produção critical 0 / high 0; `npm audit --omit=dev` equivalente 0 (mesmo lock, `npm ci` no build 0); dev toolchain presente → SEC-DEP-02.

## 13. EtherHiding (no artefato)

malicioso **0**. Benignos separados: FAXINEIRO (`eth_call` 4, `clearfake|EtherHiding` 3 — non_faxineiro 0); SheetJS/jsPDF (`fromCharCode` 2: `importar/page.js`, `api/export/pdf/route.js`); Next `isBot` 117 (`userAgent` util); scripts externos em HTML 0; libs cripto 0; endereços 0x 0.

## 14. PAY-13a / 13b / 13c

Inalterados: PAY-13a OPEN / BLOCKED BY SCHEMA DESIGN (expected fail único); PAY-13b OPEN; PAY-13c OPEN / non-blocking. Schema delta 0, migrations 0.

## 15. Veredito

**PAY-13 + SEC-DEP-01 = READY FOR DEPLOY REVIEW.** RC `release-20260909-pay13secdep-1b0081f` sobre `51b2de3`, 0 migrations, rollback = `release-20260908-data033-51b2de3` (imagem no host; DB fica em 57). Deploy só com GO (runbook docs 142/147: identidade local → scp tar → pre/recon/recovery → load → swap → observe). Abertos: SEC-DEP-02 (hardening), UX-HYD-01 (pré-existente), TEST-FLAKE-01 (candidato), PAY-13a/b/c, PAY-11, PAY-12, DATA-030, DATA-033-R.

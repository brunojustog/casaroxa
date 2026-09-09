# 151 — RC PAY-13 + SEC-DEP-01 · Stale charge safety + Next/sharp security patch

**Data:** 2026-09-09 · **Branch:** `fix/data-034-033` · **Produção:** runtime `51b2de3`, schema 57 (reconfirmado 13:01:58Z) · **RC runtime:** `8a22512` · **Sem deploy.**

**Resultado deste GO:** todos os gates funcionais, de regressão, estáticos e de auditoria verdes; **build/freeze NÃO executado — STOP pelo §5 do GO** (a imagem produtiva transporta a árvore dev-only vulnerável `eslint → @eslint/eslintrc → js-yaml 4.3.1`; ver §5). Build script pronto (`rc151-build.sh`) para execução imediata após adjudicação.

## §1 Lineage (hard gate)

```
51b2de3  (prod)                      ← merge-base(51b2de3, 8a22512) = 51b2de3
  ↓ PAY-13 runtime (7 arquivos, +241/−15)
6811c53  (também: testes/docs 143–148 no branch)
  ↓ package.json + package-lock.json (SEC-DEP-01) — 172cf12 = docs/tests intermediários
8a22512  (RC runtime)  → HEAD do branch 13911cc (doc 150), 151 (este)
```
Provas: `git merge-base --is-ancestor` 51b2de3→6811c53→8a22512→HEAD = OK; `git diff --stat 6811c53 8a22512 -- src prisma ':(exclude)*.test.ts'` = **vazio**; fora de `src/prisma/tests/docs` entre 51b2de3 e 8a22512: `package.json`, `package-lock.json` e `vitest.components.config.ts` (config de teste do RC0 `25ec7bb`, ausente no commit runtime-only 51b2de3 — não é runtime). Schema: `prisma/` delta 0, migrations 57 = 57.

## §2 Manifesto PAY-13 (51b2de3 → 6811c53, runtime)

| Arquivo | Δ |
|---|---|
| `src/app/(app)/vendas/[id]/page.tsx` | +31 −? (banners PAY-13) |
| `src/app/api/public/payments/by-id/[paymentId]/status/route.ts` | +5 (`underReview`) |
| `src/app/api/public/payments/initiate/route.ts` | +9 (409 `STALE_CHARGE` / `UNDER_REVIEW`) |
| `src/components/public/checkout/PaymentClient.tsx` | +55 (estados em conferência / cobrança desatualizada) |
| `src/domain/payable.ts` | +34 (`classifyOnlineChargeAmounts`) |
| `src/server/services/payment.service.ts` | +97 (gates do initiate; webhook lock + comparação; exceção) |
| `src/server/services/sales.service.ts` | +25 (`lockSaleForUpdate` export; `readCurrentPayableLocked`) |
| **Total** | **7 arquivos, +241 / −15** (= doc 149 §32) |

Testes/docs no intervalo (não runtime): `src/domain/{kds,operational-capabilities,operational-order,payable}.test.ts`, `tests/**`, `docs/audit-2026/143–148`.

## §3 Manifesto de dependências (6811c53 → 8a22512)

`package.json`: `next` 15.5.23 → **15.5.24**; `sharp` ^0.35.3 → **^0.35.4** (dependência + `overrides`). Lock: 37 entradas (2 diretas + 35 transitivas: `@next/env`, 8 `@next/swc-*`, 16 `@img/sharp-*`, 10 `@img/sharp-libvips-*` 1.3.2 → 1.3.3). **Contrato**: `next` 15.5.24 · `sharp` 0.35.4 · `react` 19.0.0 · `react-dom` 19.0.0 (verificado em `npm ls` local e no container). Nenhum outro upgrade direto (Prisma 5.22, Auth.js beta.32, Anthropic, Tailwind inalterados).

## §4 Advisories

GHSA-p293-qw3h-jr36 (next <15.5.24, RCE Windows) · GHSA-2xp9-vwfh-vxw4 (next <15.5.24, RCE Image Optimization/AVIF) · GHSA-rgj7-g3m4-5g8c (sharp <0.35.4, libheif) — todos eliminados (doc 150 §1). `npm audit --omit=dev` = **0** (lock autoritativo; `npm ci` no build de validação: 574 pacotes, 0 vulnerabilidades de produção).

## §5 Residual dev-only e prova na imagem — **STOP**

- `npm audit` total = 1 high: `js-yaml` 4.3.1 (GHSA-2883-xcg3-v3hh) via `eslint@9.39.5 → @eslint/eslintrc@3.3.6`. `npm ls --omit=dev js-yaml` = **(empty)** → não pertence ao grafo de produção.
- **Conteúdo da imagem final** (validação `secdep-20260909-8a22512`, mesmo Dockerfile do RC) e da **imagem de produção atual** (`release-20260908-data033-51b2de3`): ambas contêm `node_modules/js-yaml@4.3.1`, `eslint`, `@eslint/eslintrc`, `typescript` e `tsx` (453 → 463 pacotes; sem `standalone`). Causa: o `Dockerfile` copia `/app/node_modules` inteiro do builder para o runner e o entrypoint executa `npx tsx prisma/seed-*.ts` no boot (tsx é devDependency).
- **Prova de não-executabilidade**: 0 arquivos em `.next/server`, `server.js`, `node_modules/next/dist/server`, `@prisma`, `.prisma` que façam `require("js-yaml")`; nada do runtime (`next start`, Prisma, seeds) importa eslint/eslintrc/js-yaml. A vulnerabilidade (CPU em merge keys de YAML) exige parsear YAML com js-yaml — não há caminho.
- **Regra do GO**: "se a imagem produtiva transportar essa dependência vulnerável como runtime desnecessário: STOP para avaliar antes do freeze". A imagem transporta (arquivos presentes, não executados) → **STOP antes do build**. Condição **pré-existente e idêntica em prod** (o advisory é de hoje; a imagem de prod já carrega o mesmo js-yaml 4.3.1). Opções para adjudicação: (a) aceitar para este RC (não regressão; exposição nula) e abrir **SEC-DEP-02** para endurecer o Dockerfile (prune de devDependencies + seed sem `tsx`, ou stage `standalone`) — requer mudança de runtime/entrypoint, portanto commit novo e RC novo; (b) `npm audit fix` só de `@eslint/eslintrc`/`js-yaml` (dev-only, patch) antes do build — contraria "não atualizar arbitrariamente", mas é 1 transitiva dev; (c) Dockerfile prune agora (novo runtime ≠ 8a22512).

## §6–§7 PAY-13 invariantes e efeitos (suite `pay-13-stale-pending-charge`, 24 GREEN + 1 expected fail)

| local / current / provider | Resultado |
|---|---|
| 100 / 70 / 100 | sem conclusão · `STALE_HIGH` |
| 100 / 130 / 100 | sem conclusão · `STALE_LOW` |
| 100 / 100 / 90 | sem conclusão · `PROVIDER_AMOUNT_MISMATCH` |
| 100 / 100 / 110 | sem conclusão · `PROVIDER_AMOUNT_MISMATCH` |
| 100 / 100 / 100 | conclusão canônica exactly-once (estoque 1, fidelidade 1, WhatsApp 1; replay/CONFIRMED 0) |

Mismatch: OnlinePayment RECEIVED + `paidAt` + `lastEventRaw` preservados; Sale ABERTA (`closedAt` null); estoque 0; fidelidade 0; SalePayment 0; WhatsApp de sucesso 0; push admin 1; ACK `{processed:true, amountMismatch}`.

## §8 PAY-10 precedência

CANCELADA + pagamento tardio, matched (100/100) e mismatched (100/70): cancelada permanece, 0 efeitos, fato preservado, exceção PAY-10 (não PAY-13), ACK. GREEN (`pay-10-late-payment` + caso no PAY-13 §7).

## §9 Idempotência da exceção

RECEIVED ×3 replay, webhooks concorrentes ×3, RECEIVED → CONFIRMED: exceção 1, estoque 0, fidelidade 0, conclusão 0. GREEN.

## §10 Estado do cliente / §11 initiate

Browser (container Node 20, desktop e mobile 375×812): stale RECEIVED → "Pagamento recebido. Seu pedido está em conferência. … Não realize outro pagamento." (sem "confirmado", sem pedir novo pagamento); matched RECEIVED → "Pagamento confirmado!" inalterado; matched PENDING → QR/copia-e-cola reutilizado (providerCalls 0); stale PENDING → "Cobrança desatualizada" sem QR (409 `STALE_CHARGE`); RECEIVED em conferência → 409 `UNDER_REVIEW`. Testes §13–§15 GREEN (providerCalls 0 em todos, inclusive troca para cartão).

## §12–§14 PAY-13a / 13b / 13c

- PAY-13a: `it.fails` "initiate ×2 concorrente → providerCalls = 1" permanece RED (providerCalls 2 observado). **Único expected fail** das suítes; nenhuma outra falha mascarada. OPEN / BLOCKED BY SCHEMA DESIGN.
- PAY-13b: OVERDUE/FAILED/CANCELLED sem reemissão (teste documenta; `initiate` devolve a linha antiga). OPEN, delta 0.
- PAY-13c: push admin não durável; estado financeiro derivável do banco (banner `/vendas/[id]`). OPEN / non-blocking; sem outbox novo.

## §15 DATA-033/034

`data-033-fix-hardgate-settlement-target` 6/6, `data-033-overpayment-characterization` 16/16 (§11 atualizado para o contrato PAY-13), `data-034-033-payment-invariants` 17/17 (cap, concorrência, cupom, target, troco), `payable` unit 9/9. GREEN.

## §16 Next / Server Actions (container `secdep-20260909-8a22512`, doc 150 §9 — mesmo runtime)

Ação legítima com JWT admin → 200 `{"ok":false,"error":"Venda não encontrada."}`; ação exigindo auth sem sessão → 307 `/login`; id fabricado com sessão → 404 "Server action not found" (log `Server Reference ID did not match`, sem 500); formulários/ações do App Router (`/vendas/[id]` editores, `/pedidos`) renderizam; API `initiate` 403 cross-origin / 404 desconhecido; webhook 401/401; redirects 307. 0 hidratação, 0 Server Reference mismatch em requests legítimos.

## §17 sharp / imagens

Linux glibc 2.36: `sharp_native_load=OK vips=8.18.6 heif=1.23.2`, encode webp OK; `/_next/image` 200 webp para w 256/384/640/1080, `Accept: image/avif` → webp (AVIF desligado em 15.5.24, esperado), largura inválida 400, URL remota 400. Browser: home, cardápio, empório, `/produtos` e `/vendas` com `next/image` 200 e 0 erros de console (desktop e mobile).

## §18 EtherHiding (imagem de validação, mesmo Dockerfile)

malicioso 0. Separação: FAXINEIRO (`eth_call` 4, `clearfake` 3 — non_faxineiro 0); SheetJS/jsPDF (`fromCharCode` 2: `importar/page.js`, `api/export/pdf`); Next `isBot` (117, `userAgent` util); scripts externos 0; libs cripto 0. A ser repetido no artefato RC após o build.

## §19–§22 Regressões (execução final, banco limpo)

| Gate | Resultado |
|---|---|
| Targeted (32 arquivos) | **269 passed · 1 expected fail (PAY-13a) · 0 inesperadas** (13:07:51Z) |
| Full integration | 1ª execução limpa 13:09Z: 413/415 com 1 falha `rc-submission-idempotency` "mixed cart future" (`sale.count()` global = 6 em vez de 0; intermitente, 3 de 6 execuções hoje, sempre a mesma asserção; caminho não tocado pelo RC) → **execução final 13:11:45Z–13:13:00Z: 54 arquivos · 414 passed · 1 expected fail · 0 inesperadas · 0 waiver** |
| Unit / Components / Security | 132 / 46 / 189 passed |
| tsc / lint | 0 / 0 |
| `npm audit --omit=dev` / total | 0 / 1 high dev-only (§5) |

Incidentes ambientais desta sessão (não do RC): (i) os smokes de container (docs 150/151) rodam o `seed-content` no banco de staging e deixaram 48 produtos + 16 combos → `product.deleteMany()` global de DATA-001/007 quebrou por FK de `ComboItem`; corrigido apagando os combos (DELETE) e reexecutando; (ii) flake de skew de relógio Postgres×JS na família outbox (doc 150); (iii) `rc-submission` acima — candidato **TEST-FLAKE-01** (asserção global time/ordem-sensível), a formalizar.

## §23 Recon de produção (read-only, 13:01:58Z)

runtime `51b2de3` (`/app/COMMIT commit=51b2de3 lock 08bde82c…`), restarts 0, schema 57/0 pendentes. OnlinePayment total 3: RECEIVED 2 (`#37` 98,50 MATCH; `#104` 9,90 MATCH), CONFIRMED 0, OVERDUE 1 (`#80` 56,90 MATCH, venda CANCELADA), PENDING 0; **stale-high 0 · stale-low 0**; vendas com >1 cobrança 0; ABERTA com cobrança 0. **Casos stale reais: 0** → sem adjudicação pendente. 0 mutações.

## §24–§25 Artefato

**NÃO construído** (STOP §5). Preparado: `rc151-build.sh` — worktree detached em `8a22512`, `docker build --no-cache` (Node 20, `npm ci`), tag `casa-roxa-gestao:release-<data>-pay13secdep-8a22512`, identidade (`Image ID`, OCI revision, `/app/COMMIT`, Node, lock SHA `5d74a984df5ea03808e1ee5e95a323f83b365783bc3c4c217f49a76198d11444`), `docker save` + SHA-256/bytes, EtherHiding no artefato. Um build, um save.

## §26 Schema

delta 0 · migrations 0 (PAY-13a schema design fora desta release).

## §27 Rollback (implicação)

RC = `51b2de3` + PAY-13 (runtime) + deps. Rollback = swap para `release-20260908-data033-51b2de3` (imagem no host); DB fica em 57 (sem migration); OnlinePayments criados sob PAY-13 são compatíveis com 51b2de3 (colunas iguais). Retorno a 51b2de3 reexpõe os advisories e a conclusão stale silenciosa.

## §28 Veredito

- PAY-13 / SEC-DEP-01 sobre `8a22512`: **todos os gates verdes** (targeted 0 inesperadas, full 0 inesperadas/0 waiver, unit/components/security, tsc/lint, audit prod 0, prod recon sem stale, browser desktop/mobile 0 erros, Server Actions/rotas/imagens OK, EtherHiding 0 na imagem de validação).
- **RC verdict: NOT BUILT — STOP §5 (adjudicação da árvore dev-only na imagem, condição pré-existente idêntica a prod).** Não se declara "READY FOR DEPLOY REVIEW" sem o artefato congelado. Após adjudicação (opção a), executar `rc151-build.sh` e complementar §25/§18 com a identidade do artefato.

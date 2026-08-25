# 09 — Proposta do LOTE 1 (integridade de dados) — entregável D

> **NADA aplicado em produção.** Proposta para aprovação. Princípio: **garantia atômica no banco**, não "mais um `if`". Cada correção já tem teste de reprodução que **falha hoje** e deve **passar depois** (ver `12-REGRESSION-MATRIX.md`).

## Padrão central: "claim" atômico via `updateMany` condicional
Trocar "ler → checar status → escrever" por **uma escrita condicional que reivindica a transição**:
```ts
const claim = await tx.X.updateMany({
  where: { id, status: ESTADO_ESPERADO },   // só casa se ninguém reivindicou antes
  data:  { status: NOVO_ESTADO },
});
if (claim.count === 0) throw new BusinessError("Já processado.");
// só o vencedor da corrida chega aqui → efeitos colaterais 1x
```
Em READ COMMITTED, o `UPDATE ... WHERE status=...` pega lock de linha e **só uma** transação casa a condição. Onde couber, reforçar com **constraint/índice único** (defesa em profundidade).

## Correções por finding
| Finding | Correção atômica proposta | Mudança de schema/migração | Teste (já falha) |
|---|---|---|---|
| **DATA-004** | `openSession`: manter o create, mas **capturar `P2002` → `BusinessError`**; garantia real = índice único parcial | **`CREATE UNIQUE INDEX … ON "CashSession"((status)) WHERE status='ABERTA'`** (raw SQL na migração — Prisma não expressa índice parcial) — **já validado em staging** | `data-004-open-session.test.ts` ✅ verde com índice |
| **DATA-006** | `handlePaymentWebhook`: envolver leitura+conclusão em **`$transaction`** e **reivindicar** o pagamento: `updateMany({where:{id, status:{notIn:[RECEIVED,CONFIRMED]}}, data:{status}})`; só segue com conclusão/notificação se `count===1` | nenhuma (usa `@@unique(asaasPaymentId)` existente) | `data-006-webhook-concurrent.test.ts` (B) |
| **DATA-001** | `concludeSale`: **reivindicar no início da tx** — `updateMany({where:{id,status:ABERTA},data:{status:CONCLUIDA,...}})`; se `count===0` aborta **antes** de baixar estoque | (opcional) `@@unique(referenceType,referenceId,ingredientId,type)` p/ SALE como cinto-e-suspensório | `data-001-conclude-sale.test.ts` |
| **DATA-002** | `confirmPurchase`: mover o check para **dentro** da tx como claim — `updateMany({where:{id,status:'RASCUNHO'},data:{status:'CONFIRMADA'}})`; só cria ENTRADA se `count===1` | — (unique em StockMovement **não** serve: compra pode ter 2 itens do mesmo ingrediente) | `data-002-confirm-purchase.test.ts` |
| **DATA-003** | `approveOrderRequest`: claim no início — `updateMany({where:{id,status:'PENDENTE',saleId:null},data:{status:'APROVADA'}})`; só cria Sale se `count===1` | — | `data-003-approve-order.test.ts` |
| **DATA-005** | `applyCouponInTransaction`: trocar check-then-increment por **incremento condicional** — `updateMany({where:{id,usedCount:{lt:maxUses}},data:{usedCount:{increment:1}}})`; se `count===0` → limite atingido | — | `data-005-coupon-single-use.test.ts` |
| **DATA-007** | Extrair **`concludeSaleCore(tx, saleId, {byUserId?})`** (estoque + fidelidade + totais, `closedById` opcional) e chamá-lo do webhook **dentro de `$transaction`**; guarda de idempotência de estoque por `referenceId=saleId` (fidelidade já tem guarda por `saleId`) | — (refactor de domínio — ver `07-CONCLUDESALE-SIDE-EFFECTS.md`; tratar ramos rifa/encomenda sem regressão) | `data-007-online-no-stock-loyalty.test.ts` |

## Sequência sugerida (menor risco → maior)
1. **DATA-004** (índice parcial — já provado) + **DATA-005** (incremento condicional) + **DATA-006** (claim no webhook) — mudanças pequenas e localizadas.
2. **DATA-002** e **DATA-003** (claim de transição) — localizadas.
3. **DATA-001** (claim no `concludeSale`).
4. **DATA-007** (refactor `concludeSaleCore`) — **o mais sensível**; fazer por último, com o mapa de side-effects em mãos e revisão dedicada.

## Regras de aceite (por finding)
`reproduziu antes ✅ → correção aplicada → teste passa depois → regressões relacionadas (32 unit + integração) passam → evidência registrada`. Só então marcar **FIXED**.

## Fora do LOTE 1 (não incluídos aqui)
- **AI-01** (gate `requiresRole:"ADMIN"` em `cancel_sale`+`register_stock_movement`) e demais AI/AUTH/PAY → **LOTE 2/3** (proposta separada).
- **DATA-009/010** (citados no plano do Bruno) ainda **não reproduzidos** — mapear antes de propor.

## ✅ RESULTADOS — LOTE 1 aplicado e verificado EM STAGING (sem deploy)
Implementado na ordem do Bruno (004, 005, 006, 002, 003, 001, 007). Cada correção usa o **claim atômico**; DATA-001/006/007 compartilham a abstração única `concludeSaleCore`.

| Finding | Correção (arquivo) | Teste individual | Status |
|---|---|---|---|
| DATA-004 | índice único parcial (migração) + P2002→BusinessError (`cash.service.ts`) | verde | **FIXED (staging)** |
| DATA-005 | incremento condicional `updateMany usedCount<maxUses` (`coupon.service.ts`) | verde | **FIXED (staging)** |
| DATA-006 | claim do pagamento em `$transaction` + WhatsApp fora (`payment.service.ts`) | A+B verdes | **FIXED (staging)** |
| DATA-002 | claim RASCUNHO→CONFIRMADA no início da tx (`purchase.service.ts`) | verde | **FIXED (staging)** |
| DATA-003 | claim PENDENTE→APROVADA antes de criar Sale (`order-request.service.ts`) | verde | **FIXED (staging)** |
| DATA-001 | claim ABERTA→CONCLUIDA em `concludeSaleCore` (`sales.service.ts`) | verde | **FIXED (staging)** |
| DATA-007 | webhook chama `concludeSaleCore` (estoque+fidelidade+totais) (`payment.service.ts`) | verde | **FIXED (staging)** |

**Gates de qualidade (staging):**
- `npm run test:integration`: **DATA-001..007 verdes** (7/8 arquivos). *(AI-01 continua vermelho — fora do LOTE 1, é LOTE 3.)*
- `npm run test` (unit): **32/32 verdes.**
- `npx tsc --noEmit`: **0 erros.**
- `npm run lint`: **0 warnings/errors.**

### Abstração única de conclusão de venda (DATA-007)
`concludeSaleCore(tx, saleId, { byUserId? })` em `sales.service.ts` — comportamento explícito: status (claim atômico), `closedById` opcional (balcão=operador, online=null), estoque (SAIDA por ingrediente), totais (`recomputeSaleTotals`), fidelidade (`applyEarnForSale`). **Idempotente** (venda não-ABERTA → no-op). **Sem I/O externo** dentro da transação. `concludeSale` (balcão) e `handlePaymentWebhook` (online) chamam a MESMA função; `PAYMENT_RECEIVED` continua sendo responsabilidade do fluxo de pagamento, disparado **fora** da transação.

## Migrações (revisão)
- `prisma/migrations/20260825000001_data004_cashsession_one_open/migration.sql` — `CREATE UNIQUE INDEX IF NOT EXISTS "ux_cashsession_one_open" ON "CashSession"((status)) WHERE status='ABERTA';`. **Única migração de schema do LOTE 1.** As demais correções são **só código** (sem mudança de schema). Idempotente (`IF NOT EXISTS`).
- Pré-condição: não pode haver 2 caixas ABERTA ao aplicar (senão o índice falha). Verificar `SELECT count(*) FROM "CashSession" WHERE status='ABERTA'` ≤ 1 antes.

## Rollback documentado
- **Código:** as 7 correções estão em commits isolados (a criar) — `git revert` de cada um restaura o comportamento anterior. Sem estado persistente novo além do índice.
- **Migração DATA-004:** `DROP INDEX IF EXISTS "ux_cashsession_one_open";` (reversível, não perde dados).
- **Sem migração de dados destrutiva.** Nenhuma coluna removida/renomeada. `concludeSaleCore` não altera schema. Reverter o código do webhook restaura o comportamento antigo (online voltaria a NÃO baixar estoque — regressão conhecida do DATA-007, aceitável no rollback de emergência).
- **Ordem de rollback:** reverter código → `DROP INDEX` (se o índice causar rejeição indesejada de abertura de caixa).

## Rollout (quando aprovado — GATE de produção separado)
Nenhuma migração/deploy sem nova aprovação. Quando aprovado: aplicar **primeiro no staging** (já feito), depois fluxo manual seguro de produção (git-archive → rebuild2 → `prisma migrate deploy` para a migração do índice → `docker build` com deps do clean-room → `up -d`), com verificação de injeção pós-deploy e faxineiro/vigia mantidos.

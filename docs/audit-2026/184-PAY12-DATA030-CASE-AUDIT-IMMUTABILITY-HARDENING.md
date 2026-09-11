# 184 — PAY-12 / DATA-030 · CASE-ONLY HARDENING — SalePayment lifecycle + reconciliation audit immutability — STAGING

**Data:** 2026-09-11 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59** (read-only, 0 mutação) · **Base:** doc [183](183-PAY12-DATA030-SCHEMA61-CASEONLY-STAGING.md) · **Escopo:** correção CASE-ONLY em STAGING, **schema delta = 0**, **migration = 0**, **sem RC/deploy/PaymentAdjustment/refund/cash**.

## 1. Motivo (§1) — o que estava errado no doc 183

O doc 183 introduziu, em `removeSalePayment`, um **hard-delete de cases ancorados** antes de apagar o SalePayment:

```ts
await tx.paymentReconciliationCase.deleteMany({ where: { anchorSalePaymentId: paymentId } });
await tx.salePayment.delete({ where: { id: paymentId } });
```

Isso torna o FK `RESTRICT` (imutabilidade de auditoria financeira, DATA-016) **ilusório**: a barreira que deveria impedir apagar histórico é contornada por um "apagar case → apagar origem" no próprio runtime. **Proibido** (§1/§5). Este GO caracteriza o lifecycle do SalePayment e corrige em STAGING, sem tocar em schema.

## 2. Caracterização do lifecycle do SalePayment (§1/§2)

Prova a partir do grafo de chamadas (`sales.service.ts`):

- **Criação:** `addSalePayment` — gateada por `ensureEditable` ⇒ Sale **ABERTA**.
- **Remoção:** `removeSalePayment` — gateada por `ensureEditable` ⇒ Sale **ABERTA**.
- **Congelamento:** o SalePayment deixa de ser adicionável/removível assim que a Sale **sai de ABERTA** — conclusão (`concludeSaleCore`: balcão/online/encomenda) ou cancelamento (`cancelSaleCore`).
- **Reabertura:** `reopenSale` (CONCLUIDA→ABERTA, bloqueada se houver NFC-e) reabilita edição; reverte SAÍDA de estoque, **não** toca em SalePayment nem em cases.

**Conclusão:** um SalePayment numa Sale ABERTA é **rascunho corrigível**; a ocorrência financeira só vira **fato durável** na **fronteira de compromisso** = a Sale deixar de ser ABERTA. Criar um case durável em `addSalePayment` (tempo de rascunho) foi o que **forçou** o hard-delete em `removeSalePayment`.

## 3. Decisão (§2) — Option A + fail-safe Option B

- **Option A (escolhida):** enquanto o SalePayment é rascunho (Sale ABERTA), **não** criar case durável. Mover a detecção de `MANUAL_RECEIPT_UNVERIFIED` de `addSalePayment` para a **fronteira de compromisso** (`concludeSaleCore`), onde o recibo manual é aceito como liquidação e o SalePayment congela.
- **Fail-safe (Option B):** `removeSalePayment` **nunca** apaga case. Se existir um case durável ancorado no SalePayment (via reabrir-após-concluir, ou BACKFILL), falha com `BusinessError` explícito em vez de destruir a auditoria — o `RESTRICT` passa a ser real.

Por que ambos: Option A elimina o caminho comum (adicionar/remover recibo rascunho numa venda ABERTA **não** gera case ⇒ nada a apagar); o fail-safe cobre o resíduo legítimo (case durável já existente) sem violar DATA-016.

## 4. Correção (§2/§3), schema delta = 0

`src/server/services/sales.service.ts`:

- **`addSalePayment`:** removido **todo** o bloco de detecção em tempo de rascunho (MANUAL + OVERPAYMENT). Nenhum case é criado ao adicionar pagamento numa venda ABERTA.
- **`concludeSaleCore`** (bloco do vencedor do claim, após `recomputeSaleTotals`): para cada `SalePayment` PIX da Sale, se **não** houver `OnlinePayment` RECEIVED/CONFIRMED (guarda de ambiguidade #37), `ensureManualUnverifiedCase` (âncora = o próprio SalePayment). Idempotente (índice único FULL por âncora + `createMany skipDuplicates`) ⇒ reabrir/reconcluir não duplica.
- **`removeSalePayment`:** substituído o `deleteMany` por uma **checagem**: se `count(cases ancorados) > 0` ⇒ `BusinessError` ("pendência de conciliação… trate em Financeiro › Conciliação"). Caso normal (0 cases) ⇒ apaga o SalePayment e recomputa.

**OVERPAYMENT:** inalcançável ao vivo — `addSalePayment` recusa `amount > remaining` (cap DATA-034) e `assertSaleSettledForCompletion` recusa concluir com `pago > alvo`. Logo **não há caminho de runtime** que o produza ⇒ permanece **BACKFILL-only** (rows históricas; o script já o cobre, âncora = SalePayment histórico concreto). Nenhuma detecção de OVERPAYMENT em runtime.

## 5. Prova: hard-delete de case em runtime = 0 (§5)

`grep paymentReconciliationCase\.(delete|deleteMany)`:

- **runtime (`src/`):** **0 call-sites** (o único, `sales.service.ts:715`, foi eliminado).
- **backfill (`scripts/backfill-reconciliation.ts`):** create-only (usa os `ensure*`); **0** delete.
- **testes:** apenas teardown (`deleteMany` em `afterAll`/`afterEach`) — fora do runtime, permitido (§5).

## 6. Testes (§ testes)

`tests/integration/pay-12-reconciliation-case.test.ts` (**15**, era 11):

- **Fronteira de compromisso:** PIX em ABERTA ⇒ **0 cases**; ao **concluir** ⇒ 1 `MANUAL_RECEIPT_UNVERIFIED` ancorado no SalePayment.
- **#37:** PIX + OnlinePayment RECEIVED, concluída ⇒ **0** MANUAL (ambiguidade).
- **cartão** concluído ⇒ 0 MANUAL (só PIX é não-verificável).
- **idempotência:** concluir → reabrir → reconcluir ⇒ **1** case.
- **remove rascunho** (ABERTA, 0 case) ⇒ some sem erro, 0 cases.
- **remove pós-commit bloqueado:** concluir (cria MANUAL) → reabrir → `removeSalePayment` **rejeita** com `BusinessError`; SalePayment e case **preservados**.
- **FK RESTRICT cru:** `prisma.salePayment.delete` de um SalePayment com case ancorado é **rejeitado** pelo banco (DATA-016).
- Preservados: cancelSaleCore idempotente, PAY-13 mismatch ×10=1, PAY-10 ×10=1, ensure ×10=1, multi-condição MANUAL(conclusão)+OVERPAYMENT(backfill)=2, concorrência ×20 sem P2002, new-money snapshot+provider=2.

| Gate | Resultado |
|---|---|
| targeted PAY-12 | **15 / 15** |
| full integration | **500 / 500** (58 arquivos) |
| unit | **176 / 176** (16) |
| components | **46 / 46** (8) |
| security | **189 / 189** (22) |
| tsc / lint | **0 / 0** |
| npm audit (all / omit dev) | **0 / 0** |

**Flakiness (não-regressão):** as suites de concorrência do worker de notificação (`opsext-02-*`, `data-006/019` concorrência) falham de forma **não-determinística** sob carga de banco (timing de `dispatchOutbound`/`pg_stat_activity`/recovery), com `fileParallelism:false`. Provado **pré-existente**: no commit-pai (560e3d7, sem esta correção) 3 execuções da suite cheia deram 496/496, 496/496 e **8 falhas** — mesmo padrão, sem esta mudança. Nenhuma falha jamais tocou as suites de vendas/conciliação. Pass limpo obtido (500/500) sem alterar as suites flaky (fora do escopo deste GO). Sem resíduo de banco após a execução (0 recon cases, 0 outbound, 0 salepayments órfãos) ⇒ sem poluição por RESTRICT.

## 7. Rollback / imutabilidade (§ rollback)

schema61 permanece aditivo (delta 0 neste GO). Boundary de rollback para runtime antigo **melhora**: o runtime antigo (doc 183) apagava cases em `removeSalePayment`; o novo **não**. Como Option A não cria cases em vendas ABERTAS, a superfície de cases ancorados em SalePayment cai para o resíduo (reabrir-após-concluir/backfill), onde o `RESTRICT` agora é honrado por erro de negócio. Sale/OnlinePayment/SalePayment com case ancorado **não** podem ser apagados destrutivamente (RESTRICT), **sem exceção de runtime**.

## 8. Produção (§23) — read-only, 0 mutação

`casa_roxa`, schema **59**, migrations 59, `PaymentReconciliationCase` **ABSENT** (staging-only — feature não deployada), canário cancelled-with-receipt **2** (candidatos #1/#21, inalterado), imagem `release-20260910-schema59-pay13b1-5466608` (rev `5466608`), restarts **0**, `PAYMENT_UPDATE_VALUE_ENABLED=true`. Idêntico ao doc 183. **Zero mutação** — este GO não tocou em produção.

## 9. Veredito

**PAY-12/DATA-030 CASE-ONLY = FIXED IN STAGING / READY FOR RC.** A imutabilidade de auditoria financeira (DATA-016) deixou de ser ilusória: nenhum caminho de runtime apaga um case durável para permitir editar/remover sua origem. Detecção de `MANUAL_RECEIPT_UNVERIFIED` movida para a fronteira de compromisso (`concludeSaleCore`), idempotente, com guarda #37; `addSalePayment` não cria mais case em tempo de rascunho; `removeSalePayment` falha com erro de negócio se houver case durável (nunca apaga); OVERPAYMENT confirmado backfill-only. schema delta = 0, migration = 0. Gates verdes (15 / 500 / 176 / 46 / 189, tsc/lint/audit 0). Prod read-only, 0 mutação.

**Próximo GO recomendado:** "PAY-12/DATA-030 RC BUILD (schema61)" — artefato com a migration schema61 + runtime (detecção na conclusão + fail-safe de remoção) + Financeiro, **sem** PaymentAdjustment. Depois, o slice `PaymentAdjustment`/refund (requer políticas do Bruno). **PARAR. Não construir RC. Não deployar. Não implementar PaymentAdjustment/refund.**

# 193 — R1 / PAY-13 REMAINING-PAYABLE HARDENING (STAGING) — o payable pré-recibo governa a aceitação do provedor

**Data:** 2026-09-11 · **Branch:** `fix/data-034-033` · **Produção:** runtime `2d11f5c`, schema **61** (read-only, 0 mutação; `SalePayment.source` ABSENT em prod) · **Base:** docs [190](190-R1-ONLINE-RECEIPT-DESIGN.md)–[192](192-R1-ONLINE-RECEIPT-IMPLEMENTATION-STAGING.md) · **Escopo:** correção em **STAGING apenas**. NÃO RC/deploy/prod/backfill#104/link#37/PaymentAdjustment/refund/PAY-13b2. **Schema delta = 0.**

## §1 Canary — PASS (pré-GO)
recon `origin=LIVE` = **0** (total 41 BACKFILL) · PAY-13a natural = **0** · PAY-13b1 natural (`OnlinePaymentOperation` UPDATE_VALUE) = **0**. Staging pg up.

## §27 Nome do achado — **PAY-13-REMAINING**
PAY-13 (e os fluxos irmãos de cobrança/UPDATE_VALUE) validavam o pagamento do provedor contra o **basePayable cheio** (Σ itens − cupom), **não** contra o **remanescente** (basePayable − Σ SalePayment.amount já recebidos).

## §2/§3 Caracterização exata + RED
`sales.service.ts::readCurrentPayableLocked` retornava `computeBasePayable(...)` — o valor **cheio** da venda, ignorando recibos já persistidos. Era a fonte canônica de `currentPayable` em **três** call-sites:
- **webhook PAY-13** (`payment.service.ts:1218`) — decide aceitar/concluir o recibo do provedor;
- **cobrança** (`payment.service::initiateSalePayment`, inline `:318`) — valor de uma nova cobrança online;
- **PAY-13b1** (`payment-operation.service.ts:109`) — alvo do UPDATE_VALUE / stale-check.

**Duas falhas derivam da mesma raiz:**
1. **Integridade (double-receipt):** manual R$100 já recebido numa venda de R$100 → remanescente real = 0. O webhook comparava o recibo do provedor (R$100) contra o **cheio** (R$100) → **match** → concluía e criava um SalePayment PROVIDER → `totalPaid` **200**, dupla cobrança aceita como settlement **normal** (invisível à conciliação).
2. **Split legítimo rejeitado:** manual R$40 + online do restante R$60 → o online comparava 60 contra o cheio 100 → mismatch → venda não concluía.

**Prova RED** (r1-online-receipt, contra o código não corrigido — 3 falhas):
```
FAIL PAY-13-REMAINING §20 (manual 100 + provider 100): expected 1 to be +0   [criou provider SP → double]
FAIL PAY-13-REMAINING §19 (manual 40 + provider 60):   expected 'ABERTA' to be 'CONCLUIDA'  [split negado]
FAIL PAY-13-REMAINING §9  (manual 40 + provider 100):  expected 'CONCLUIDA' to be 'ABERTA'  [stale-full aceito]
```

## §5/§12 Correção canônica — fonte única, sem duplicar fórmula
A fórmula do payable **não** foi duplicada num segundo PAY-13. A função canônica `readCurrentPayableLocked` passou a retornar o **remanescente** sob lock — os três call-sites herdam o comportamento correto sem alteração própria.

`sales.service.ts::readCurrentPayableLocked`:
```ts
const [sale, items, payments] = await Promise.all([
  tx.sale.findUnique({ where: { id: saleId }, select: { status: true, couponDiscount: true } }),
  tx.saleItem.findMany({ where: { saleId }, select: { totalPrice: true } }),
  tx.salePayment.findMany({ where: { saleId }, select: { amount: true } }),  // ← PAY-13-REMAINING
]);
// basePayable = computeBasePayable(Σ itens − cupom)   (fallback: revenue − cupom)
const paid = sumDecimal(payments.map((p) => p.amount));
const currentPayable = basePayable.minus(paid);   // remaining (pode ficar ≤ 0 → callers negam/fail-closed)
```
Mesma semântica de `readPayableState` (fluxo manual/DATA-034) — agora **também** canônica no fluxo online, sob o mesmo lock (`lockSaleForUpdate` + `saleItem`/`salePayment` na mesma leitura, ordem OnlinePayment→Sale preservada).

**Cobrança inline** (`initiateSalePayment`) alinhada à mesma verdade (a inicialização não roda dentro da tx com lock; subtrai `Sale.totalPaid` denormalizado, adicionado ao `select`):
```ts
const currentPayable = computeBasePayable({ totalRevenue: sale.totalRevenue, couponDiscount: sale.couponDiscount })
  .minus(toDecimal(sale.totalPaid ?? 0));
```

## §6 Invariante dura (pós-fix)
No webhook, a aceitação normal do provedor exige `OnlinePayment.value == preReceiptCurrentPayable` (remanescente), com `providerEventAmount == localChargeAmount` quando o evento traz valor. Só então: conclusão → SalePayment PROVIDER (doc 191/192). Caso contrário: fato do provedor preservado, venda intocada, **exceção administrativa**.

## §17 PROVIDER_AMOUNT_MISMATCH grava o remanescente
`ensureProviderMismatchCase(... expected: cur.currentPayable ...)` — como `cur.currentPayable` é agora o remanescente, `expectedAmountAtDetection` passa a registrar o **remanescente pré-recibo** (não o basePayable cheio). Verificado no teste re-caracterizado (`data-033` §2: expected = "0").

## §10/§11 Consistência dos fluxos irmãos
- **Cobrança (initiate):** uma nova cobrança nunca é aberta pelo valor cheio quando já houve recebimento parcial → não induz double.
- **PAY-13b1 (UPDATE_VALUE):** o alvo/stale-check passa a ser o remanescente — coerente com o webhook e a cobrança. (Canário natural = 0; não exercitado ao vivo.)

## §7/§8 Cenários (r1-online-receipt — 14/14 green)
- **§19 full:** venda 50, online 50 → 1 provider SP, CONCLUIDA, totalPaid 50. ✓
- **PAY-13-REMAINING §19 split:** manual 40 + online 60 → **CONCLUIDA**, 1 provider SP (amount 60), totalPaid 100. ✓ (era RED)
- **PAY-13-REMAINING §20 double-receipt:** manual 100 + online 100 → **0 provider SP**, `totalPaid` **NÃO** vira 200 (fica 100), 1 mismatch. ✓ (era RED)
- **PAY-13-REMAINING §9 stale-full:** manual 40 + online 100 (cobrança obsoleta) → **ABERTA**, 0 provider SP, mismatch. ✓ (era RED)
- **§21 wrong amount:** venda 100, online 60 → mismatch, 0 provider SP, ABERTA. ✓
- Suíte antiga **"R1 §18/§20 split-online NÃO suportado"** (que codificava o bug) **REMOVIDA** — o split do remanescente agora é suportado.

## §? data-033 re-caracterizado
`data-033-overpayment-characterization` §2 (antes: manual 9,90 + webhook 9,90 → CONCLUIDA, totalPaid **19,80**, double materializado) → pós-fix: **ABERTA**, totalPaid **9,90**, 0 provider SP, 1 PROVIDER_AMOUNT_MISMATCH com `expectedAmountAtDetection` = 0 (remanescente). O double deixou de ser aceito como settlement normal.

## §26 Schema delta = 0
Nenhuma alteração em `prisma/` (`git status -- prisma/` vazio). Só código de serviço + testes. Nenhuma migration necessária. **Não houve STOP por migration.**

## §28 Bateria de gates — ALL GREEN
| Gate | Resultado |
|---|---|
| `tsc --noEmit` | **0** |
| `next lint` | **0** |
| PAY-13-REMAINING + R1 + PAY-10/12/12a/13/13a/13b1 + DATA-006/033/034 (targeted, 11 suítes) | **172/172** |
| Integração completa (59 arquivos) | **514/514** (sem flake — opsext-02 passou) |
| Unit (16 arquivos) | **176/176** |
| Componentes (8 arquivos) | **46/46** |
| Segurança (22 arquivos) | **189/189** |
| `npm audit --omit=dev` | **0 vulnerabilities** |

**Correções de teste colaterais (mock/teardown, não-produto):**
- `payment.service.test.ts` — mock de `tx` ganhou `salePayment.findMany` (default `[]`); sem SalePayment pré-existente ⇒ remaining == basePayable.
- `tests/security/pay-01-webhook-fail-open.test.ts` — `clearFixtures` agora apaga `SalePayment` antes de `OnlinePayment` (ripple do FK RESTRICT R1/schema62; mesma classe já corrigida em 15 suítes no doc 192).

## §29 Prod read-only recon
**Não re-executado neste GO** — não há credencial de produção no worktree/sessão. Prod é intocado **por construção**: 0 conexão a prod, 0 migration (schema delta 0), 0 deploy. O canário §1 pré-GO estava limpo (LIVE=0, PAY-13a=0, PAY-13b1=0). `SalePayment.source` permanece ABSENT em prod (schema61).

## Arquivos alterados
- `src/server/services/sales.service.ts` — `readCurrentPayableLocked` → remaining.
- `src/server/services/payment.service.ts` — `initiateSalePayment` inline currentPayable = basePayable − totalPaid (+ `totalPaid` no select).
- `src/server/services/payment.service.test.ts` — mock `salePayment.findMany`.
- `tests/integration/r1-online-receipt.test.ts` — 3 testes PAY-13-REMAINING (RED→GREEN); removida a suíte que codificava o bug.
- `tests/integration/data-033-overpayment-characterization.test.ts` — §2 re-caracterizado (double bloqueado).
- `tests/security/pay-01-webhook-fail-open.test.ts` — ordem de teardown FK RESTRICT.

## Veredito
**R1 ONLINE RECEIPT = FIXED IN STAGING / READY FOR RC** — o settlement do provedor é validado contra o **remanescente** antes do recibo. Double-receipt não é mais aceito como conclusão normal (vira exceção de conciliação); split do remanescente conclui corretamente. Schema delta 0, prod intocado. Próximo GO (a critério do Bruno): RC build schema62 (sem PaymentAdjustment/refund/PAY-13b2), ou fatia de conciliação/link #37.

# 181 — PAY-12 / DATA-030 · F2 AMENDMENT — identidade de ocorrência de case + invariantes de subject

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59** · **Base:** [179](179-PAY12-DATA030-FINANCIAL-RECONCILIATION-CHARACTERIZATION.md) / [180](180-PAY12-DATA030-F2-DESIGN.md) · **MODO: DESIGN ONLY** — sem implementação, migration, runtime, dados, refund. **Nada aplicado.** Emenda o doc 180 nos pontos de identidade de ocorrência (o índice de "1 aberto" **não** era idempotência de evento).

## 1. Regra de overpayment corrigida (§1)

Corrigir o doc 180 (que tinha "> R$0,01" na tabela §44, inconsistente com "≥ R$0,01" no corpo). **Regra canônica:**
```
overpayment  ⇔  aggregateRecognizedReceipts − settlementTarget ≥ R$ 0,01   (Decimal exato, centavos)
```
⇒ `target 100.00 ∧ receipts 100.01 → OVERPAYMENT` (diferença de exatamente 1 centavo **é** overpayment). Comparar `amount` (pago pelo cliente), nunca `netAmount` (líquido de taxa). **Regressão obrigatória:** 100.00 vs 100.01 = overpayment.

## 2. "1 aberto" ≠ idempotência de evento (§2)

O índice `(subject, type) WHERE status ∈ {OPEN, UNDER_REVIEW}` resolve **só** "no máximo um case não-resolvido". **NÃO** resolve: *mesmo fato antigo reobservado depois de RESOLVED*. Regressão obrigatória:
```
webhook RECEIVED fato X → case C1 → C1 RESOLVED → mesmo webhook/fato X repetido ×10  ⇒  NENHUM C2
```
Portanto a idempotência precisa ser sobre a **identidade da ocorrência**, não sobre o status.

## 3. Mas dinheiro novo DEVE criar novo case (§3)

```
venda cancelada → recibo X → case C1 → C1 legitimamente RESOLVED → depois: recibo INDEPENDENTE novo Y  ⇒  novo case C2 permitido/exigido
```
⇒ **NÃO** usar `UNIQUE(subject, type)` global cego (bloquearia Y). A chave é a **ocorrência do fato financeiro**, que inclui *qual* dinheiro.

## 4. Definição de "ocorrência de fato financeiro" (§4)

Para cada tipo, a ocorrência é identificada por um **fato imutável concreto** (nunca timestamp arbitrário):

| Tipo | Identidade da ocorrência | Constraint DB (todos os status) |
|---|---|---|
| `MANUAL_RECEIPT_UNVERIFIED` | **`salePaymentId`** (a linha de recibo manual) | `UNIQUE(salePaymentId, type)` |
| `PROVIDER_AMOUNT_MISMATCH` | **`onlinePaymentId`** (a cobrança do provedor; RECEIVED é 1× por DATA-006) | `UNIQUE(onlinePaymentId, type)` |
| `CANCELLED_SALE_WITH_RECEIPT` | **âncora ao fato disparador**: `saleId` para recibos **locais** (SalePayments congelados no cancelamento) **ou** `onlinePaymentId` para recibo **do provedor** (tardio) | `UNIQUE(saleId, type) WHERE onlinePaymentId IS NULL` + `UNIQUE(onlinePaymentId, type) WHERE onlinePaymentId IS NOT NULL` |
| `OVERPAYMENT` | **`(saleId, coveredThroughReceiptId)`** = venda + watermark do recibo mais recente coberto | `UNIQUE(saleId, type, coveredThroughReceiptId)` |

**Ponto-chave:** os constraints são **full (todos os status)**, não parciais-por-aberto. Assim o mesmo fato (mesmo `salePaymentId`/`onlinePaymentId`/watermark) **nunca** gera 2 cases (nem depois de RESOLVED); um fato **novo** (novo id/watermark) gera novo case.

## 5. PROVIDER_AMOUNT_MISMATCH — identidade (§5)

O webhook Asaas entrega `{ event, payment }` — **não** há id de evento durável persistido (doc 154). Identificadores reais: `asaasPaymentId` (via OnlinePayment), `status`, `value`, `paidAt`. Como **não** há event id durável, a ocorrência = a **OnlinePayment** (o RECEIVED é único por DATA-006: `updateMany where status notIn(RECEIVED,CONFIRMED)`). ⇒ **`UNIQUE(onlinePaymentId, type)`** (todos os status). O mesmo provider payment RECEIVED repetido ×N → 1 case. (Se PAY-13b2 multi-attempt: cada attempt é uma OnlinePayment distinta → ocorrência distinta — consistente.)

## 6. MANUAL_RECEIPT_UNVERIFIED — identidade (§6)

Fato concreto = **`SalePayment.id`**. `UNIQUE(salePaymentId, type)`. Mesmo SalePayment relido → mesma ocorrência para sempre (sem novo case). Um **novo** SalePayment manual → nova ocorrência → novo case.

## 7. CANCELLED_SALE_WITH_RECEIPT — mais difícil (§7)

`saleId` sozinho **não** basta (novos recibos podem chegar depois). Fato relevante do modelo real:
- **Recibos LOCAIS** (SalePayments): `addSalePayment` exige Sale **ABERTA** → após cancelamento os SalePayments locais estão **congelados** → o conjunto local é **uma** ocorrência por Sale. Âncora = `saleId` (com `onlinePaymentId NULL`), cobre split. ✓ (cobre #1/#21).
- **Recibo do PROVEDOR tardio** (PAY-10): a `OnlinePayment` vai a RECEIVED após o cancelamento → fato distinto, identificável por `onlinePaymentId`. Âncora = `onlinePaymentId`.

**Solução escolhida (opção A refinada):** o case é **subject Sale** (unidade de resolução, §9), mas com **âncora concreta ao fato disparador** — `saleId` (local, split-safe) **xor** `onlinePaymentId` (provedor). Os dois constraints da §4 garantem: 1 case local por Sale + 1 case por OnlinePayment. Rejeitadas: watermark de conjunto (complexidade desnecessária — local é congelado); sequence/version por Sale (idem).

## 8. Dedupe PAY-10 × PAY-12 (§8)

```
Sale já tem recibo local → cancelamento cria case canônico (âncora saleId, trigger CANCELLATION_WITH_EXISTING_RECEIPT)
↓ depois webhook PAY-10 confirma o MESMO recibo (mesma OnlinePayment)
```
Se o recibo tardio é a **mesma OnlinePayment** já coberta → o constraint `(onlinePaymentId, type)` casa → **ensure/no-op** (não cria novo). Se for **dinheiro genuinamente novo** (OnlinePayment distinta, ou novo recibo após disposição anterior) → nova âncora → novo case. **Trigger diferente NÃO cria novo case** (a identidade é a âncora, não o trigger). Regra provada.

## 9. OVERPAYMENT — ocorrência (§9)

Sale-level agregado. `target 100 · A 60 · B 40.01 → overpayment +0.01 → 1 case` (âncora `(saleId, coveredThroughReceiptId=B)`). Depois RESOLVED e **nenhum** recibo novo → recomputar o mesmo total **não** abre outro (mesmo watermark). Entra `C 10` → recibo mais recente ≠ watermark coberto → **nova ocorrência**. `coveredThroughReceiptId` = id do SalePayment mais recente incluído no cálculo (determinístico, imutável para a ocorrência). Constraint `UNIQUE(saleId, type, coveredThroughReceiptId)`.

## 10. Nada de hash sem semântica (§10)

**Preferir FKs concretas** (`salePaymentId`/`onlinePaymentId`/`coveredThroughReceiptId`) — elas são canônicas, determinísticas e imutáveis para a ocorrência. **Não** usar `occurrenceKey`/`factFingerprint`/`dedupeKey` string montada ad hoc. (Se algum dia um fingerprint for inevitável, exigir: componentes canônicos, determinístico, imutável, semântica de colisão entendida, versionado — mas o modelo relacional acima **dispensa** hash.)

## 11/12. Subject CHECK + exatamente-um subject (§11/§12)

**Invariante duro: cada case tem exatamente UM subject canônico** (nem zero, nem múltiplos). CHECK por tipo:
```sql
CHECK (
  (type IN ('CANCELLED_SALE_WITH_RECEIPT','OVERPAYMENT')  AND saleId IS NOT NULL AND salePaymentId IS NULL)
  OR (type = 'PROVIDER_AMOUNT_MISMATCH'                    AND onlinePaymentId IS NOT NULL AND salePaymentId IS NULL)
  OR (type = 'MANUAL_RECEIPT_UNVERIFIED'                   AND salePaymentId IS NOT NULL AND onlinePaymentId IS NULL)
)
-- + exatamente-um: num_nonnulls(saleId, onlinePaymentId, salePaymentId) ... conforme o tipo
```
Nota: CANCELLED-provider carrega `onlinePaymentId` **e** `saleId` (a Sale é derivável da OnlinePayment; manter `saleId` materializado só se a consulta exigir — **preferência: derivar Sale por relation**, não duplicar FK). `salePaymentId` e `saleId` também: para OVERPAYMENT/MANUAL, o `saleId` é derivável do SalePayment; **não** materializar `saleId` em MANUAL a menos que necessário para índice/consulta.

## 13. detectionTrigger (§13)

`detectionTrigger` = **como a exceção foi detectada pela primeira vez** — NUNCA identidade da ocorrência. Se outro trigger observa o mesmo fato depois: **não** sobrescrever silenciosamente. **v1:** guardar só `firstDetectionTrigger` (imutável). **Não** criar tabela de eventos só para triggers secundários (registrar como extensão futura se necessário).

## 14/15/16. Regressões de ocorrência (§14/§15/§16)

- **§14 (mesmo fato após RESOLVED ×10):** para os 4 tipos → **novos cases = 0** (constraint full na âncora).
- **§15 (novo dinheiro após RESOLVED):** MANUAL (novo SalePayment), MISMATCH (nova OnlinePayment), CANCELLED-provider (nova OnlinePayment), OVERPAYMENT (novo recibo → novo watermark) → **novo case = 1**. Local-receipt de CANCELLED **não** admite dinheiro novo (Sale congelada).
- **§16 lifecycle preservado:** `OPEN→UNDER_REVIEW→RESOLVED`, sem reopen destrutivo; mesmo fato repetido não reabre nem duplica; fato novo pode criar nova ocorrência.

## 17. Primeiro slice (§17) — S2 (Case-only)

**Concordo: S2 (só `PaymentReconciliationCase`).** v1: persistir exceções + listar/admin + idempotência (constraints §4) + integrar PAY-10/PAY-12/PAY-13. **NÃO** no v1: refund, `PaymentAdjustment`, movimentar caixa, resolver por mutação financeira. (Menor superfície segura; a arquitetura F2 final permanece — §24.)

## 18. Resolução no slice case-only (§18)

Permitir `OPEN → UNDER_REVIEW` e `RESOLVED` **apenas** com `resolutionOutcome = NO_FINANCIAL_ACTION_REQUIRED` (semanticamente seguro: "revisado, nada a fazer") **ou** `ACCEPTED_AS_PAYMENT` **quando não exigir mutação** (ex.: aceitar dinheiro retido em venda cancelada = decisão de não-refund, sem mexer em dinheiro). Outcomes que dependem de `PaymentAdjustment` (`REFUNDED`, `OFFSET_CREDIT_APPLIED`) **indisponíveis** no v1. Recomendação de menor superfície: v1 pode até ficar **detection + OPEN/UNDER_REVIEW/RESOLVED-sem-dinheiro**, adiando qualquer aceitação com efeito.

## 19. UI não "resolve" dinheiro (§19)

Enquanto `PaymentAdjustment` não existir, **nenhum botão** pode sugerir "dinheiro devolvido / crédito aplicado / pagamento aceito com efeito" apenas mudando `case.status`. Rótulos v1: "Marcar como verificado", "Marcar sem ação necessária" — nunca "Devolver".

## 20/21/22/23. Backfill + multi-condição (§20–§23)

- **§20:** #1/#21/#127 revalidados com a identidade de ocorrência proposta (âncoras concretas que a runtime reproduz). **Não** usar chave especial de backfill irreproduzível — a mesma lógica canônica reconhece depois "esta ocorrência já tem case" (via os constraints §4).
- **§21 #1/#21:** backfill = `source fact exists · refund evidence UNKNOWN · requiredAction REVIEW · status OPEN · origin BACKFILL`. **Falta de resposta histórica de estorno NÃO bloqueia a implementação case-only** (confirmado). Não fabricar disposição.
- **§22/§23 #127 multi-condição:** um mesmo dinheiro pode ser `MANUAL_RECEIPT_UNVERIFIED` **e** `OVERPAYMENT`. **Recomendação: UM case com múltiplos `reasons[]`** (não dois cases) — a unidade de resolução é o dinheiro; forçar o ADMIN a "resolver o mesmo dinheiro duas vezes" é ruim. Modelo: `type` = problema-raiz por prioridade documentada; `reasons: PaymentReconciliationReason[]` = todas as condições detectadas. Para **#127**: um case, âncora = SalePayment (o PIX concreto), `type = OVERPAYMENT` (o delta +3.00 é a ação financeira), `reasons = {OVERPAYMENT, MANUAL_RECEIPT_UNVERIFIED}`. Prioridade sugerida: `CANCELLED_SALE_WITH_RECEIPT > PROVIDER_AMOUNT_MISMATCH > OVERPAYMENT > MANUAL_RECEIPT_UNVERIFIED`. **Consequência de identidade:** quando MANUAL co-ocorre com um tipo mais forte, ele vira `reason` (não abre case MANUAL separado) → a idempotência MANUAL (`salePaymentId`) precisa considerar "já coberto por outro case sobre o mesmo SalePayment". Regra: **≤1 case por SalePayment como âncora ou como reason** — na detecção, se já existe case sobre aquele SalePayment, apenas **adicionar reason**, não criar novo.

## 24. Fronteira F2 (§24)

Mesmo com v1 case-only, manter a arquitetura final `PaymentReconciliationCase + PaymentAdjustment` (docs 179/180). **Não** deformar o case em ledger temporário (nada de campos de "valor devolvido" no case — isso é do `PaymentAdjustment` futuro).

## 25. Canários (§25) — read-only

`PAY-13a natural CREATE canary = 0` · `PAY-13b1 UPDATE_VALUE canary = 0` → nenhum disponível. 0 mutação.

## 26. Decisões finais (§26)

```
overpayment exact rule            = aggregateRecognizedReceipts − settlementTarget ≥ R$0,01 (comparar amount; 100.00 vs 100.01 = overpayment)
open-case uniqueness              = partial (subject,type) WHERE OPEN/UNDER_REVIEW → "≤1 não-resolvido" (NÃO é idempotência de evento)
occurrence idempotency            = constraint FULL (todos status) na identidade da ocorrência (âncora concreta)
occurrence identity CANCELLED     = âncora ao fato: saleId (recibos locais congelados; UNIQUE(saleId,type) WHERE onlinePaymentId NULL) xor onlinePaymentId (provedor; UNIQUE(onlinePaymentId,type))
occurrence identity MISMATCH      = onlinePaymentId (UNIQUE(onlinePaymentId,type)); sem event id durável no webhook Asaas
occurrence identity MANUAL        = salePaymentId (UNIQUE(salePaymentId,type))
occurrence identity OVERPAYMENT   = (saleId, coveredThroughReceiptId) watermark (UNIQUE(saleId,type,coveredThroughReceiptId))
same fact after resolved          = novos cases = 0 (constraint full)
new money after resolved          = novo case = 1 (nova âncora/watermark; exceto local-receipt de CANCELLED, Sale congelada)
canonical subject                 = exatamente um por case (CHECK por tipo)
subject CHECK                     = SIM (CANCELLED/OVERPAYMENT→sale; MISMATCH→onlinePayment; MANUAL→salePayment; num_nonnulls conforme tipo)
detectionTrigger meaning          = como foi detectado primeiro (firstDetectionTrigger imutável); NÃO é identidade; sem tabela de eventos no v1
#127 multi-condition policy       = UM case com reasons[] (type=OVERPAYMENT, reasons={OVERPAYMENT,MANUAL_RECEIPT_UNVERIFIED}); ≤1 case por SalePayment (co-ocorrência vira reason)
first implementation slice        = S2 (Case-only): detection + persist + admin list + idempotência + PAY-10/12/13; sem refund/adjustment/cash
terminal resolution in first slice= só NO_FINANCIAL_ACTION_REQUIRED (e ACCEPTED_AS_PAYMENT sem efeito, ex.: retido em cancelada); REFUNDED/OFFSET indisponíveis até PaymentAdjustment
#1/#21 policy blocker             = NENHUM (refund histórico UNKNOWN não bloqueia case-only; requiredAction=REVIEW, status=OPEN, origin=BACKFILL)
PaymentAdjustment included first slice = NÃO
implementation authorized         = NO (mas o design fica PRONTO para implementação após esta emenda)
```

## 27. Veredito

**F2 case-identity AMENDMENT COMPLETO — design PRONTO para implementação (slice S2 case-only) após esta emenda; implementação NÃO autorizada neste GO.** Correções: overpayment = diferença ≥ R$0,01 (100.01 vs 100.00 é overpayment); "1 aberto" (parcial) ≠ idempotência de evento (full na âncora). **Identidade de ocorrência por tipo** com FKs concretas (salePaymentId / onlinePaymentId / (saleId,coveredThroughReceiptId)) — sem hash — garante: mesmo fato após RESOLVED → 0 novos cases; dinheiro novo → 1 novo case. CANCELLED âncora ao fato disparador (local congelado = 1/Sale; provedor = 1/OnlinePayment). Subject único por CHECK. detectionTrigger só documenta a 1ª detecção. #127 = 1 case multi-reason (OVERPAYMENT + MANUAL_UNVERIFIED). Primeiro slice = **S2 case-only** (sem PaymentAdjustment/refund/cash); resolução terminal v1 = NO_FINANCIAL_ACTION_REQUIRED/ACCEPTED-sem-efeito; #1/#21 sem bloqueador. Fronteira F2 preservada. Prod read-only: canários 0, 0 mutação.

**Próximo GO recomendado:** decidir com o Bruno as políticas pendentes (fonte de e2e/txid do PIX manual; #1/#21 estorno real vs aceitar retido; tolerância de overpayment; refund em dinheiro — do doc 180 §44); depois "PAY-12/DATA-030 IMPLEMENTATION (schema61) — STAGING · SLICE S2 (Case-only)". Se surgir cobrança online natural → canário PAY-13a; se surgir 1º UPDATE_VALUE natural → canário PAY-13b1. **PARAR. Não implementar. Não criar migration.**

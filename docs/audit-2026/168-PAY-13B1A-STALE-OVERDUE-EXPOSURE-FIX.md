# 168 — PAY-13b1a · Bloquear exposição de cobrança OVERDUE obsoleta (fix runtime-only, staging)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Commit:** `e26a7f8` · **Produção:** runtime `adafcc5`, schema 58 · **PAY-13a:** DEPLOYED / CANARY PENDING · **Runtime delta 4 arquivos (+64/−7) · Schema delta 0 · Migrations 0 · Mutações em produção 0 · Nenhuma chamada ao Asaas · Sem RC, sem deploy.**

Fecha **apenas** a exposição de cobranças **OVERDUE obsoletas** (subfinding PAY-13b1a). **Não** sincroniza nem altera a cobrança no Asaas (isso é PAY-13b1/schema59), não implementa PUT/DELETE, não cria cobrança, não toca PAY-12/PAY-13b2.

## 1. Invariante de domínio (§1) — helper canônico

`isStalePayableCharge` (`src/domain/payable.ts`, puro, Decimal exato):
```
ACTIVE  ∧  providerStatus ∈ {PENDING, OVERDUE}  ∧  value ≠ currentPayable
```
Fonte única — usado pelo `initiate` (bloqueio) e pela rota de status (sinal `stale`). RECEIVED/CONFIRMED nunca entram (recebimento → PAY-13/PAY-12); REFUNDED/CANCELLED/FAILED não são pagáveis; `initiationState ≠ ACTIVE` → false. 7 testes unit (matriz PENDING/OVERDUE alto/baixo, matched, RECEIVED/CONFIRMED, REFUNDED/CANCELLED/FAILED, não-ACTIVE, `99,99 vs 100,00`).

## 2. Antes → depois (§2–§4)

| Caso | Antes (adafcc5) | Depois |
|---|---|---|
| PENDING stale (100 vs 70 / 100 vs 130) | `StaleChargeError`, 0 provider calls, QR não exposto | inalterado (regressão verde) |
| **OVERDUE stale (100 vs 70)** | **`return toInitiateResult` → devolve valor 100 + QR antigo (RED)** | **`StaleChargeError`, 0 provider calls, QR/link não retornado** |
| OVERDUE stale (100 vs 130) | exposto | `StaleChargeError` |
| OVERDUE matched (70 vs 70) | reuso | reuso (preservado; não regride) |
| RECEIVED/CONFIRMED + ABERTA (mismatch) | `PaymentUnderReviewError` | inalterado (PAY-13) |

Mudança no `initiate` (`payment.service.ts`): a guarda `p.status === PENDING && !eq` virou `isStalePayableCharge({...})` — cobre PENDING **e** OVERDUE, antes de qualquer chamada ao provedor.

## 3. Superfícies de exposição auditadas (§5) — HARD GATE

| Superfície | Retorna QR/payload/link? | Ação |
|---|---|---|
| `initiate` (`/api/public/payments/initiate` → `initiateOnlinePayment`) | **SIM** (único que devolve QR) | agora **lança** `STALE_CHARGE` (409) para OVERDUE stale — 0 QR |
| status (`/api/public/payments/by-id/[id]/status`) | **NÃO** (só status/underReview) | adicionado `stale: boolean` (defense-in-depth §6); QR nunca retornado |
| `PaymentClient` (checkout) | consome initiate + status | já tratava `STALE_CHARGE` (tela "Cobrança desatualizada", sem QR); agora também reage a `stale` do poller (retira QR em tela) |
| `/vendas/[id]` admin | lê OnlinePayment | banner futuro (§8) — **este slice não adiciona botão** "Atualizar cobrança" |
| encomenda deposit (`order-request/[id]/pay` → `initiateOrderRequestDepositPayment`) | SIM (fluxo distinto: sinal fixo `depositRequiredCents`) | **fora de escopo** PAY-13b1a (não é cobrança do payable da Sale; não sujeita a edição de itens) — registrado, não alterado |

**stale QR exposure possible = NÃO** dentro dos readers de cobrança de Sale: o único que devolvia QR (`initiate`) agora bloqueia PENDING/OVERDUE stale; o poller nunca devolveu QR e passou a sinalizar `stale`; o `PaymentClient` retira o QR em ambos os caminhos.

## 4. UX (§7–§8)

- **Cliente:** `PaymentClient` mostra "Cobrança desatualizada" (tela `payment-stale-charge`) tanto no `STALE_CHARGE` do `initiate` quanto no `stale` do poller; copy: "Esta cobrança ficou desatualizada porque o pedido foi alterado. Não pague por ela — fale com a Casa Roxa…". **Não** promete atualização automática.
- **Admin:** este slice não adiciona botão funcional de "Atualizar cobrança" (pertence a PAY-13b1/schema59). O banner distinto PENDING/OVERDUE stale em `/vendas/[id]` fica para o slice de UI admin do PAY-13b1.

## 5. Fronteiras

- **RECEIVED/CONFIRMED (§9):** não recebem `STALE_CHARGE`; seguem `UNDER_REVIEW`/PAY-13. **#80 (§10):** OVERDUE + Sale CANCELADA → não é candidato (a reutilização ACTIVE só ocorre para Sale ABERTA/não-cancelada); não alterado; PAY-10/PAY-12/PAY-13b2 preservados.
- **Webhook (§11):** delta 0; se o cliente pagar uma cobrança stale por fora, PAY-13 preserva o fato e impede conclusão em valor errado.
- **PAY-13a (§12):** delta 0 (`asaas.service`/initiate-claim/recovery/classifier/kill switch intocados). **PAY-13b1 (§13):** continua SCHEMA59 REQUIRED (sincronização in-place não feita). **PAY-13b2:** OPEN / não implementado.
- Experiência deliberada pós-fix: pedido editado → cobrança stale → **bloqueada** → aguarda sincronização futura (PAY-13b1). Segurança antes de conveniência.

## 6. Produção (§14) — read-only

Candidatos (Sale não-CANCELADA): active_pending_stale **0**, active_overdue_stale **0**, active_pending_matching 0, active_overdue_matching 0. #80 (OVERDUE/CANCELADA) excluído. Nenhuma cobrança obsoleta hoje → o fix é **preventivo**. Canário 0, runtime adafcc5/58, restarts 0.

## 7. Gates (§18–§20)

| Gate | Resultado |
|---|---|
| PAY-13 (inclui PAY-13b1a) | 29/29 |
| unit (inclui 7 `isStalePayableCharge`) | 14 arquivos / 155 |
| components / security | 8/46 · 22/189 |
| full integration | 56 / 449 (0 falhas; PAY-10, PAY-12a, PAY-13, PAY-13a, DATA-006, DATA-033/034, checkout, raffle, UX-KDS verdes) |
| tsc / lint | 0 / 0 |
| npm audit (prod e dev) | 0 / 0 · next 15.5.24 / sharp 0.35.4 / js-yaml 4.3.2 |
| expected fails / waiver | 0 / 0 |
| runtime files / schema delta / migrations / prod mutations | 4 (+64/−7) / 0 / 0 / 0 |

Runtime: `payable.ts` (helper), `payment.service.ts` (guarda), `status/route.ts` (`stale`), `PaymentClient.tsx` (poller).

## 8. Segurança (§17)

Propriedade explícita coberta: **nenhuma cobrança obsoleta ainda pagável expõe QR/link de pagamento por rota pública** — `initiate` lança antes de devolver (teste "segurança: initiate de stale OVERDUE nunca retorna pixPayload/invoiceUrl"), e a rota de status não devolve QR (só `stale`).

## 9. Veredito

- **PAY-13a natural canary available** = NO (op desde enable 0; total 3). **PAY-13a status** = DEPLOYED / CANARY PENDING.
- **PAY-13b1a verdict** = **FIXED IN STAGING** — OVERDUE stale deixa de expor QR/valor antigo; contrato unificado com PENDING via `isStalePayableCharge`; RECEIVED/CONFIRMED e #80 intactos; PAY-13/PAY-13a preservados; schema 0.
- **RC recommended** = SIM (runtime-only sobre `adafcc5`, schema já 58, sem migration; delta 4 arquivos; gates verdes; prod 0 stale). Rollback do slice = imagem atual `release-20260910-pay12a-adafcc5`.
- **recommended next GO** = "PAY-13b1a RC BUILD" (clean-room, artefato único sobre o novo runtime SHA, sem migration) → deploy sob GO. Depois: PAY-13b1 DESIGN (schema59, sincronização in-place). **PARAR. Não construir RC. Não deployar.**

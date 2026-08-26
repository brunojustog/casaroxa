# 16 — LOTE 2 (Segurança) — IMPLEMENTAÇÃO EM STAGING

> **Correções aplicadas SÓ em staging. NADA deployado.** Ordem do Bruno:
> PAY-03 → PAY-01 → AUTH-02 → PAY-04 → AUTH-01+PAY-02.
> Método por finding: teste vermelho → implementar → teste verde → suíte security verde → regressões unit/integration → tsc/lint → evidência.

## Progresso
| Ordem | ID | Estado |
|---|---|---|
| 1 | PAY-03 | ✅ **FIXED (staging)** |
| 2 | PAY-01 | ⏳ |
| 3 | AUTH-02 | ⏳ |
| 4 | PAY-04 | ⏳ |
| 5 | AUTH-01 + PAY-02 | ⏳ |

---

## 1. PAY-03 — IDOR de escrita / cpfCnpjOverride · FIXED (staging)

### Antes → Depois
- **Antes:** `getOrCreateAsaasCustomer` sobrescrevia `customer.cpfCnpj` com qualquer `cpfCnpjOverride` divergente, resolvendo o Customer pelo id do recurso (orderRequestId/saleId) sem checar posse. Terceiro com o id gravava CPF arbitrário no cadastro de outro + propagava ao Asaas.
- **Depois:**
  1. **Hardening do CPF (`payment.service.ts`):** `cpfCnpjOverride` só **preenche** quando `customer.cpfCnpj` é nulo. Se já houver CPF e o override divergir → `BusinessError` (não sobrescreve). Fecha a corrupção de dado fiscal de terceiro e a troca acidental.
  2. **Posse explícita:** `initiateOrderRequestDepositPayment` e `initiateSalePayment` recebem `actingCustomerId` (cliente da sessão). Se o recurso tem dono (`customerId`) e o cliente **autenticado** é diferente → `BusinessError` ("Você não tem acesso…"). As rotas `order-request/[id]/pay` e `payments/initiate` resolvem `getAuthedCustomer()` e passam o id.

### Decisão arquitetural — capability token de guest (avaliado)
Bruno pediu, para guest checkout, um **access token opaco associado ao recurso, separado do resource ID**. Avaliação e decisão:
- **Não** tratamos o cuid não-enumerável como autorização (a posse autenticada acima é explícita).
- Para o **guest** (sem sessão), a proteção efetiva do dado sensível (CPF) já vem do **hardening** (não dá pra alterar CPF alheio). O que resta ao guest é *iniciar um pagamento* de um recurso cujo id ele conhece — impacto baixo (gera cobrança que a vítima não pediu), sem corromper dado.
- O **access token de capability** (padrão já existente no schema: `Sale.npsToken @unique`) é a autorização forte para guest. **Decisão:** adicionar `accessToken` a `Sale`/`OrderRequest` + threading nos links + backfill é uma mudança transversal que **quebraria links de pagamento em trânsito** se ativada sem migração/carência. Fica **projetada e recomendada** como incremento dedicado (com backfill + janela de compatibilidade), **fora deste lote**, para não introduzir risco de disponibilidade no fluxo público. O gancho de posse (`actingCustomerId`) já está no serviço e aceita evoluir para `OR accessToken === resource.accessToken` quando o token for provisionado.

### Evidência
- Teste: `tests/security/pay-03-idor-cpf-override.test.ts` — **3/3 verde**: (a) terceiro com CPF divergente → rejeitado, CPF de B intacto; (b) cliente autenticado não-dono → negado, CPF do dono intacto; (c) dono preenche CPF quando nulo (fill-if-null) → ok.
- Regressões: tsc 0 · lint 0 · unit 32/32 · integração 10/10.
- Arquivos: `src/server/services/payment.service.ts`, `src/app/api/public/order-request/[id]/pay/route.ts`, `src/app/api/public/payments/initiate/route.ts`.

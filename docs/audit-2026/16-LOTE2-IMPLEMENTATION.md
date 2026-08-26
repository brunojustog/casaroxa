# 16 — LOTE 2 (Segurança) — IMPLEMENTAÇÃO EM STAGING

> **Correções aplicadas SÓ em staging. NADA deployado.** Ordem do Bruno:
> PAY-03 → PAY-01 → AUTH-02 → PAY-04 → AUTH-01+PAY-02.
> Método por finding: teste vermelho → implementar → teste verde → suíte security verde → regressões unit/integration → tsc/lint → evidência.

## Progresso
| Ordem | ID | Estado |
|---|---|---|
| 1 | PAY-03 | ✅ **FIXED (staging)** |
| 2 | PAY-01 | ✅ **FIXED (staging)** |
| 3 | AUTH-02 | ✅ **FIXED (staging)** |
| 4 | PAY-04 | ✅ **FIXED (staging)** |
| 5 | AUTH-01 + PAY-02 | ✅ **FIXED (staging)** |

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

---

## 2. PAY-01 — Webhook Asaas fail-open + compare · FIXED (staging)

### Antes → Depois
- **Antes:** validação dentro de `if (expectedToken)` → sem env, qualquer POST era aceito; compare `!==` (não timing-safe). POST forjado `PAYMENT_CONFIRMED` concluía a venda.
- **Depois (`webhook/asaas/route.ts`), FAIL-CLOSED:**
  - env ausente/vazia → **503** (não processa; sem "modo dev" em prod), com log de erro.
  - header/token ausente → **401**; token errado → **401**; token correto → processa.
  - Comparação **timing-safe**: `crypto.timingSafeEqual` sobre **digests SHA-256** (tamanho fixo → constante no tempo, sem vazar comprimento).
  - Idempotência concorrente do **DATA-006** intacta (`handlePaymentWebhook` não alterado).

### Decisão arquitetural — reconsulta obrigatória ao Asaas (avaliada, NÃO adicionada agora)
Bruno pediu para avaliar o impacto de disponibilidade antes de tornar a reconsulta ao Asaas obrigatória em todo webhook. **Decisão: NÃO tornar obrigatória agora.** Motivos:
- **Disponibilidade/retry:** consultar o Asaas de forma síncrona em cada webhook acopla a conclusão da venda à latência/uptime da API deles. Se o Asaas estiver lento/instável, o webhook falharia → vendas legítimas não confirmadas → Asaas re-tentando → risco operacional.
- **Já mitigado:** o token **fail-closed** impede POST forjado; a **idempotência DATA-006** impede efeito duplicado. O ganho marginal da reconsulta é defesa-em-profundidade, não correção de um furo aberto.
- **Recomendação:** adicionar a reconsulta como verificação **assíncrona/best-effort** (confirmar `getAsaasPayment` fora do caminho crítico e sinalizar divergências) ou atrás de um flag, num incremento dedicado — sem bloquear a conclusão. Fica documentado como próximo passo, fora deste lote.

### Evidência
- Teste: `tests/security/pay-01-webhook-fail-open.test.ts` — **6/6 verde**: sem env → 503 + venda ABERTA + sendText 0; env vazia → 503; sem env com token → 503; env+token errado → 401; env+token certo → conclui 1x; replay → conclui/notifica 1x.
- Regressões: tsc 0 · lint 0 · unit 32/32 · integração 10/10.
- Arquivo: `src/app/api/public/webhook/asaas/route.ts`.

---

## 3. AUTH-02 — Sessão obsoleta (autorização pelo JWT) · FIXED (staging)

### Antes → Depois
- **Antes:** `requireAuth`/`requireRole` (`auth-helpers.ts`) liam identidade/`role` do JWT (`session.user`) sem tocar o banco → desativar (`active=false`) ou rebaixar `role` não tinha efeito por até 30 dias.
- **Depois (central, backend):** `requireAuth` revalida no banco a CADA action privilegiada — usuário existe, `active===true`, e retorna o **`role` atual do banco**. `requireRole` usa esse role fresco. Não é correção de UI nem só do callback JWT: é o **ponto central de autorização** de todas as server actions. Custo: 1 query por action privilegiada (aceito).

### Decisão arquitetural — tokenVersion/sessionVersion (avaliado)
- A revalidação no banco já cobre **revogação por desativação e rebaixamento imediatos** (os dois cenários obrigatórios). 
- **`tokenVersion`/`sessionValidFrom`** (coluna no User, comparada no callback/`requireAuth`) acrescentaria **revogação explícita de TODAS as sessões sob demanda** (ex.: troca de senha, "sair de todos os dispositivos") sem esperar expiração. **Recomendado** como incremento; não é necessário para fechar o AUTH-02 (a revalidação por action já invalida acesso na hora). Reduzir `session.maxAge` é paliativo complementar opcional.

### Evidência (testes obrigatórios do Bruno)
- Teste: `tests/security/auth-02-stale-session.test.ts` — **3/3 verde**:
  1. login ADMIN → `active=false` no banco → `requireAuth`/`requireRole('ADMIN')` → **UnauthorizedError**.
  2. login ADMIN → `role=OPERADOR` no banco → `requireRole('ADMIN')` → **ForbiddenError imediato**; `requireRole('OPERADOR')` passa (role atual).
  3. baseline: ADMIN ativo passa.
- Regressões: tsc 0 · lint 0 · unit 32/32 · integração 10/10.
- Arquivo: `src/server/auth-helpers.ts`.

---

## 4. PAY-04 — IDOR de leitura no tracking público · FIXED (staging)

### Antes → Depois
- **Antes:** `getPublicSaleTracking` retornava `customerName` (PII) + itens + total; a rota `sale/[id]` expunha tudo sem checar posse.
- **Depois:**
  1. **Data minimization:** `customerName` **removido** do `select` do serviço e do payload da rota **e da página** `/pedido/[id]` (+ tipo do `OrderTrackingClient`). O tracking mostra só número, status, progresso, itens e total. `customerId` é selecionado apenas para a checagem de posse, nunca exposto.
  2. **Posse:** a rota resolve `getAuthedCustomer()`; se há sessão de cliente e ela **não é a dona** do pedido → **404** (não vaza pedido de terceiro a cliente autenticado diferente). Guest (sem sessão) segue vendo o tracking minimizado.

### Nota
`reorder/[saleId]` e `payments/[saleId]/status` compartilham o padrão IDOR e o mesmo endurecimento (posse + data-min) é recomendado — mesma abordagem, incremento subsequente. O capability token de guest (ver PAY-03) é a autorização forte para o caso guest e vale para estes três endpoints.

### Evidência
- Teste: `tests/security/pay-04-idor-read.test.ts` — **3/3 verde**: guest → 200 sem `customerName`; dono autenticado → 200; terceiro autenticado → 404 (sem vazar payload).
- Regressões: tsc 0 · lint 0 · unit 32/32 · integração 10/10.
- Arquivos: `src/server/services/sales.service.ts`, `src/app/api/public/sale/[id]/route.ts`, `src/app/(site)/pedido/[id]/page.tsx`, `src/components/public/OrderTrackingClient.tsx`.

---

## 5. AUTH-01 + PAY-02 — camada compartilhada de anti-abuso · FIXED (staging)

### Mecanismo comum (persistente, não em memória)
- **Nova tabela `RateLimitHit`** (Postgres) → janela deslizante **sobrevive a restart**. Migração `20260826000001_add_rate_limit_hit`.
- **`rate-limit.service.ts`**: `checkRateLimit({ scope, key, limit, windowSeconds })` conta tentativas recentes de `(scope,key)` e bloqueia com `retryAfter`; `clearRateLimit` zera após sucesso; `ipFromRequest` extrai o IP (proxy-aware). A **chave inclui IP + alvo** (não a conta) → **não permite DoS de um alvo legítimo por outro IP**.
- Proteção por **IP + identidade/alvo + janela + cooldown** (o cooldown é natural: bloqueado até as tentativas envelhecerem na janela).

### Aplicação
- **LOGIN (AUTH-01):** `verifyLoginCredentials(raw, ip)` (`auth-credentials.ts`) — rate-limit por **IP+email** (8/15min), `bcrypt.compare` sempre executa (hash dummy quando o usuário não existe → não vaza existência), sucesso zera o contador. `auth.ts` `authorize` chama isso com o IP do request; estouro → login falha (null). **Não trava a conta** → sem DoS ao usuário legítimo.
- **OTP (PAY-02):** `otp/request/route.ts` — limite por **IP** (5/10min) além do limite por telefone já existente no `otp.service` → impede um IP disparar WhatsApp p/ muitos telefones. `429 + Retry-After` no excesso.
- **CARTÃO (PAY-02):** `payments/pay-card/route.ts` — cap por **IP+saleId** (3/10min) → impede card-testing na mesma venda pela conta Asaas da loja. `429` no excesso.

### Evidência
- `tests/security/auth-01-login-rate-limit.test.ts` — **3/3**: bloqueia após o limite (IP+email); outro IP com senha certa passa (**sem DoS ao legítimo**); login válido zera o contador.
- `tests/security/pay-02-rate-limit.test.ts` — **2/2**: OTP 10 do mesmo IP → 5 aceitas / 5 × 429 / 5 WhatsApp; pay-card 10 na mesma venda → 3 ao processador / 7 × 429.
- **Suíte security completa: 6 arquivos, 20 testes verdes.** Regressões: tsc 0 · lint 0 · unit 32/32 · integração 10/10.
- Arquivos: `rate-limit.service.ts` (novo), `auth-credentials.ts` (novo), `auth.ts`, `otp/request/route.ts`, `pay-card/route.ts`, `schema.prisma` (+ migração), `RateLimitHit`.

> **Limpeza/TTL:** a `RateLimitHit` cresce com o tráfego; recomendo um cron de limpeza (`DELETE WHERE createdAt < now()-1d`) — mesma infra dos crons existentes. Documentado como operação pós-deploy.

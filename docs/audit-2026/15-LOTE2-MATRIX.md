# 15 — LOTE 2 (Segurança) — MATRIZ CONSOLIDADA DE REPRODUÇÃO

> **Fase: REPRODUÇÃO concluída em staging. NADA corrigido, NADA deployado.**
> Suíte separada `tests/security/` (fora do gate de release). Rodar: `npx vitest run --config vitest.security.config.ts`.
> Resultado: **6 arquivos, 11 falhas (reproduções vermelhas) + 3 verdes (controles intencionais)** — todos os 6 findings reproduzidos contra Postgres real de staging (porta 5544), externos mockados, sem tocar produção.

| ID | Sev | Superfície | Reprodução (teste) | Estado |
|---|---|---|---|---|
| AUTH-01 | **P1 / Alta** | `auth.ts:35-56` | `auth-01-login-rate-limit.test.ts` (2 red) | REPRODUZIDO |
| AUTH-02 | **P1 / Alta** | `auth.config.ts:11,15-27` + `auth.ts:44` | `auth-02-stale-session.test.ts` (2 red + 1 prova) | REPRODUZIDO |
| PAY-01 | **Alta by-design / Média-op** | `webhook/asaas/route.ts:15-24` | `pay-01-webhook-fail-open.test.ts` (3 red + 2 controle) | REPRODUZIDO |
| PAY-02 | **Alta** | `payments/pay-card/route.ts`, `otp/request` + `otp.service.ts:69-104` | `pay-02-rate-limit.test.ts` (2 red) | REPRODUZIDO |
| PAY-03 | **Alta** | `payment.service.ts:97-102` (via pay/initiate) | `pay-03-idor-cpf-override.test.ts` (1 red) | REPRODUZIDO |
| PAY-04 | **Média** | `public/sale/[id]/route.ts` + `sales.service.ts:1016-1046` | `pay-04-idor-read.test.ts` (1 red) | REPRODUZIDO |

---

## AUTH-01 — Login sem rate-limit / lockout
- **Superfície:** `src/server/auth.ts:35-56` (`authorize()`: Zod → `findUnique` → `active` → `bcrypt.compare`; sem contador/lockout/backoff/captcha). `auth.config.ts:9-29` (Edge) só redireciona. Painel admin público em gestao.casaroxa.com.br.
- **Reprodução:** `tests/security/auth-01-login-rate-limit.test.ts` — replica o `authorize()` (Prisma+bcrypt reais), dispara 15 falhas p/ o mesmo e-mail: 10 além do limiar desejado (5) são processadas e a senha correta pós-rajada é aceita. **Red:** `expected 10 to be 0` + conta não bloqueada.
- **Impacto real:** brute force / credential stuffing ilimitado no painel admin; sem 2FA, 1 credencial comprometida = takeover total (preços, estoque, vendas, tools de escrita da IA).
- **Severidade:** **P1** — superfície pública, ataque trivial/automatizável, sem pré-condição, takeover total.
- **Correção pretendida:** rate-limit por IP+e-mail (janela deslizante) + lockout após N falhas (`failedLoginCount`/`lockedUntil`) + resposta genérica de tempo constante + 2FA obrigatório p/ ADMIN + alerta de rajada.
- **Teste de regressão:** após N falhas → próxima barrada antes do bcrypt; senha correta dentro do lockout → rejeitada; login válido dentro do limite passa; após `lockedUntil` → volta a aceitar.

## AUTH-02 — Sessão mantida após desativar/rebaixar usuário (JWT irrevogável ~30d)
- **Superfície:** `src/server/auth.config.ts:11` (`strategy:"jwt"` sem `maxAge` curto → 30d), `:15-22` (callback `jwt` só grava role no login), `:23-27` (callback `session` copia role do token, sem tocar o banco); `src/server/auth.ts:44` (`active` só checado no login).
- **Reprodução:** `tests/security/auth-02-stale-session.test.ts` — invoca os callbacks reais com token `{id, role:"ADMIN"}` já emitido; muda o banco p/ `active=false` / `role="OPERADOR"`; a sessão continua ADMIN. **Prova (verde):** `findUnique` NÃO é chamado. **Red:** role desativado/rebaixado não reflete.
- **Impacto real:** não dá pra cortar acesso de ex-funcionário nem rebaixar admin por até 30 dias; sem logout forçado/revogação/`tokenVersion`.
- **Severidade:** **P1 / Alta** — broken access control persistente; explorável só mantendo o cookie; janela de 30d; alvo = ex-admin.
- **Correção pretendida:** revalidar `active`/`role` no callback `jwt` (buscar `User` por `token.id`) no config full (`auth.ts`, não no Edge) → derrubar/rebaixar; ou `tokenVersion`; reduzir `maxAge` como paliativo.
- **Teste de regressão:** desativar logado → próxima sessão negada; rebaixar ADMIN→OPERADOR → próxima sessão OPERADOR (as 2 asserções red viram verde).

## PAY-01 — Webhook Asaas fail-open + compare não timing-safe
- **Superfície:** `src/app/api/public/webhook/asaas/route.ts:15-24` — validação **dentro** de `if (expectedToken)` (sem env → gate pulado) + compare `!==` (não constante). Consome `payment.service.ts:747`.
- **Reprodução:** `tests/security/pay-01-webhook-fail-open.test.ts` — 3 red: (1) sem env, POST forjado `PAYMENT_CONFIRMED` **conclui a venda** (200); (2) env `""` idem; (3) sem env, token errado passa. 2 verdes de controle: env presente → token errado 401, token certo conclui 1x.
- **Impacto real:** se a env cair (rollback, reescrita de `.env`, erro de provisionamento), POST forjado marca Sale CONCLUIDA (baixa estoque + fidelidade + "pago" no WhatsApp) sem receber; `asaasPaymentId` não é segredo.
- **Severidade:** **Alta by-design, mitigada p/ Média-operacional hoje** (token presente em prod). Risco residual = fragilidade de config (ausência silenciosa reabre o buraco).
- **Correção pretendida:** fail-closed (sem token → 401/503); `crypto.timingSafeEqual`; reconsultar `getAsaasPayment` antes de concluir (defesa em profundidade); manter idempotência atômica do DATA-006.
- **Teste de regressão:** sem env/env vazia → 401/503, Sale ABERTA, `sendText` 0x; token errado → 401; certo → 1x; replay → no-op.

## PAY-02 — Sem rate-limit por IP nos endpoints públicos
- **Superfície:** `src/app/api/public/payments/pay-card/route.ts` (sem cap; IP só vai pro antifraude), `otp/request/route.ts` + `otp.service.ts:69-104` (cooldown/limite só por **telefone**; IP só gravado, nunca em `where`). Grep `rateLimit|throttle|429` em `src/` = **zero**. Idem `/order`,`/order-request`,`/abandoned-cart`.
- **Reprodução:** `tests/security/pay-02-rate-limit.test.ts` — 10 `otp/request` do mesmo IP variando telefone → **10 aceitas / 0 bloqueadas / 10 WhatsApp** (mockado); 10 `pay-card` na mesma Sale/IP variando cartão → **10 repassadas ao Asaas / 0 cap**. **Red:** `expected 0 to be greater than 0`.
- **Impacto real:** card-testing pela conta Asaas da loja (fraude + reputação/chargeback); WhatsApp-bombing (custo + ban de instância + abuso contra terceiros); spam de painel (DoS operacional + push aos admins).
- **Severidade:** **Alta** — público, sem auth, atinge pagamento (dinheiro) e mensageria (custo); exploração trivial.
- **Correção pretendida:** rate-limit por IP em todos os `api/public/*` (429 + Retry-After); cap de `pay-card` por saleId/IP; limite por IP no `otp/request` (usar a coluna `ip` já gravada); throttle + dedupe de notificações em `/order*`.
- **Teste de regressão:** N acima do limite por IP → `429` no excesso; `accepted <= limite`; `whatsapp/processor <= limite`.

## PAY-03 — IDOR de escrita: sobrescreve CPF de cliente alheio (cpfCnpjOverride)
- **Superfície:** `src/server/services/payment.service.ts:97-102` (`getOrCreateAsaasCustomer`: `customer.update` do CPF resolvido pelo id do recurso, sem checar posse); chamadores `initiateOrderRequestDepositPayment` (:492-566) e `initiateSalePayment` (:195-292); routes públicas `order-request/[id]/pay` e `payments/initiate` (só validam DV do CPF, sem sessão/posse).
- **Reprodução:** `tests/security/pay-03-idor-cpf-override.test.ts` — terceiro sem sessão de B, com só o `orderRequestId` de B, chama initiate com CPF arbitrário → **CPF de B 52998224725 → 11144477735** e propagado ao Asaas de B (`createAsaasCustomer` com o CPF do atacante). **Red:** `expected '11144477735' to be '52998224725'`.
- **Impacto real:** corrupção de dado fiscal (CPF) de terceiro + cobrança/nota em nome de CPF alheio + sequestro do vínculo Asaas da vítima.
- **Severidade:** **Alta** — escrita não autorizada em PII/dado fiscal regulado, público, com efeito em sistema de cobrança externo. Atrito parcial: id não-enumerável + DV do CPF.
- **Correção pretendida:** exigir sessão dona (`CustomerSession.customerId === recurso.customerId`) antes de qualquer escrita (no **serviço**, não só na route); nunca sobrescrever `cpfCnpj` não-nulo divergente silenciosamente (negar/re-auth); override só em campo nulo com posse comprovada.
- **Teste de regressão:** A chamando recurso de B sem sessão de B → 403; CPF de B intacto; sem chamada Asaas com CPF do atacante.

## PAY-04 — IDOR de leitura: tracking público expõe PII/pedido de terceiros
- **Superfície:** `src/app/api/public/sale/[id]/route.ts:16,30` + `sales.service.ts:1016-1046` (`getPublicSaleTracking` devolve `customerName`+itens+total, `findUnique` por id de rota, sem posse). Mesmo padrão em `reorder/[saleId]` e `payments/[saleId]/status`.
- **Reprodução:** `tests/security/pay-04-idor-read.test.ts` — GET `public/sale/[id]` sem sessão/posse retorna **200** com `customerName` ('pay04-Maria Vitima...'), itens e total. **Red:** payload público não deveria conter `customerName`.
- **Impacto real:** com um id (que vaza em link/WhatsApp/Referer/print), qualquer um lê nome do cliente + itens + total de terceiros, sem auth.
- **Severidade:** **Média** — vazamento de PII + pedido, sem auth, **mitigado** por id `cuid` não-enumerável (não dá varredura em massa; exposição individual quando o id vaza).
- **Correção pretendida:** gate por posse quando houver sessão; remover `customerName` do payload público (tracking não precisa do nome); opcional: token de tracking separado do id + expiração; mesmo endurecimento em `reorder`/`payments/status`.
- **Teste de regressão:** terceiro sem posse → negado ou payload sem PII; payload de tracking nunca contém `customerName`.

---

## Causa-raiz por grupo
- **AUTH-01 / PAY-02:** ausência de rate-limit/controle de abuso em superfícies públicas.
- **AUTH-02:** confiança total no JWT sem revalidação de estado no banco.
- **PAY-01:** validação fail-open + não-timing-safe (config-frágil).
- **PAY-03 / PAY-04:** ausência de verificação de posse (IDOR) em recursos endereçados por id — escrita (CPF) e leitura (PII).

## Próximo passo (aguardando decisão do Bruno)
Reprodução completa. **Não implementar ainda.** Ordem de correção sugerida quando aprovado: PAY-01 (fail-closed, barato) → AUTH-02 (revalidação) → PAY-03/PAY-04 (posse) → AUTH-01/PAY-02 (rate-limit, precisa de store). Cada correção: teste vermelho → fix em staging → teste verde → regressões → evidência. **AI-02 fica para o LOTE 3.**

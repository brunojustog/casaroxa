# 17 — LOTE 2.1 (Hardening) — staging, NÃO deployado

> Escopo fechado (só estes itens). Suíte `tests/security/` = **10 arquivos / 29 testes verdes** · unit 32 · integração 10 · tsc 0 · lint 0.

## 1. IP real / trust proxy — auditoria + spoofing test
**Como o IP é obtido:** `ipFromRequest` (`rate-limit.service.ts`), usado por login (via authorize), OTP e pay-card.
- **Header usado:** `X-Forwarded-For` (fallback `X-Real-Ip` só sem XFF).
- **Quem escreve:** o proxy reverso **Traefik v2.11** (`edge-traefik-1`), que termina TLS (80/443) e roteia por Host. A app (`casaroxa-app-1`) está **só** na rede `edge`+`internal` e **não publica porta** — é inalcançável exceto via Traefik. Logo, toda conexão à app chega do Traefik, que **ANEXA** o IP que viu (o cliente real) ao final do XFF.
- **Proxies confiáveis:** exatamente **1 hop** (Traefik). Configurável via `TRUSTED_PROXY_HOPS` (default 1). O Traefik não tem `forwardedHeaders.trustedIPs` setado → não confia em XFF de cliente para efeitos internos; e, de qualquer forma, a app só confia na entrada anexada pelo proxy.
- **Cadeia de proxies:** o IP real é a **`TRUSTED_PROXY_HOPS`-ésima entrada a partir da DIREITA**. Entradas à esquerda são controláveis pelo cliente e ignoradas.

**Correção:** `ipFromRequest` passou a ler a entrada à direita (não a primeira). **Antes** pegava `XFF.split(",")[0]` (a forjável) → um cliente escapava do rate-limit trocando o prefixo.

**Teste adversarial:** `tests/security/ip-spoof.test.ts` (5 testes) — forjar `X-Forwarded-For`/`X-Real-Ip` à esquerda **não** muda o IP derivado (mesma chave sempre); sem XFF usa a entrada anexada; respeita `TRUSTED_PROXY_HOPS`.

## 2. Concorrência do rate-limiter — garantia atômica
**Antes:** `count` seguido de `insert` → corrida (N concorrentes leem count<limit e todos inserem).
**Depois:** `checkRateLimit` roda em `prisma.$transaction` com **`pg_advisory_xact_lock(hashtextextended(scope|key))`** — serializa os concorrentes da **mesma** chave (chaves distintas não se bloqueiam). No máximo `limit` passam.
**Teste concorrente (Postgres real):** `tests/security/rate-limit-concurrency.test.ts` — CARD 20 simultâneos, mesmo IP+saleId, limite 3 → **exatamente 3** aceitas (e 3 persistidas); OTP 20 simultâneos, mesmo IP+telefone, limite 5 → **exatamente 5**.

## 3. actingCustomerId server-side
`actingCustomerId` é **sempre** derivado de `getAuthedCustomer()` (cookie de sessão, server-side) nas rotas; o Zod das rotas **não aceita** `actingCustomerId`/`customerId` do body. Nenhum identificador de identidade/autorização vem do body/query.
**Teste:** `tests/security/acting-customer-server-side.test.ts` — Cliente A (sessão) tenta pagar o recurso de B **forjando `actingCustomerId: B` no body** → **negado** (servidor usa A ≠ dono B), CPF de B intacto.

## 4. RateLimitHit TTL / cleanup
- `cleanupRateLimitHits(retentionHours = 24)` — `deleteMany WHERE createdAt < cutoff`. **Idempotente**, usa o índice `createdAt`.
- **Retenção 24h** — compatível com todas as janelas atuais (login 15min, OTP 10min, pay-card 10min): um hit de 24h está muito fora de qualquer janela.
- **Não bloqueia login/pagamento:** roda como **cron separado** (`/api/cron/cleanup-rate-limit`, guardado por `CRON_TOKEN`, 1x/hora). Não está no caminho crítico; uma falha aqui não afeta autenticação/cobrança.
- **Teste:** `tests/security/rate-limit-cleanup.test.ts` — remove os antigos, mantém os recentes, idempotente.

## 5. Guest authorization — risco residual (NÃO corrigido)
Registrado como **PAY-09** (OPEN) em `FINDINGS.md`. Capability token de guest **não** implementado neste lote (risco de quebrar pedidos/links em trânsito). Solução futura documentada: **`accessToken` opaco por recurso, separado do resource ID**, exigido no fluxo guest, com backfill + janela de compatibilidade. **Não marcado como corrigido.**

## Migrations / config
- Sem migração de schema nova neste lote (a `RateLimitHit` veio do LOTE 2, migração `20260826000001`). O cleanup usa o índice `createdAt` já existente.
- Nova config: `TRUSTED_PROXY_HOPS` (env, default 1); novo cron `/api/cron/cleanup-rate-limit`.

## Riscos residuais
- **PAY-09** (guest authz por conhecimento do id) — aberto.
- `TRUSTED_PROXY_HOPS` deve refletir a topologia real (1 para o Traefik atual); se um dia adicionar outro proxy na frente, ajustar.
- Advisory lock serializa por chave — custo desprezível; sob altíssima concorrência na MESMA chave há espera (esperado — é o ponto).
- Cron de limpeza precisa ser agendado no crontab do manager no deploy.

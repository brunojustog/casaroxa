# FINDINGS — Auditoria Casa Roxa Gestão (2026)

> Registro-mestre. Status: OPEN | MITIGATED | FIXED | ACCEPTED RISK | NEEDS BUSINESS DECISION.
> **Fase: DESCOBERTA** — nenhum código de produção alterado (por metodologia). Findings baseados em leitura de código com `arquivo:linha`; testes dinâmicos aguardam ambiente de staging (ver ENV-001).

## Contagem por severidade (parcial — investigador de dados/concorrência ainda rodando)
| Sev | IDs |
|---|---|
| **P0** | nenhum **confirmado** ainda. Candidato: SUPPLY-01 (vírus EtherHiding, raiz não identificada) — investigação Fase 0 aberta (ver `03-SUPPLY-CHAIN-INCIDENT.md`). |
| **P1** | AUTH-01 (sem rate-limit no login) · PAY-02 (sem rate-limit → card-testing/OTP-bombing) · AI-01 (tools destrutivas sem ADMIN) · AI-02 (prompt injection → ação destrutiva) · **SUPPLY-05 (lock do git ≠ lock do build; o commitado é o envenenado)** · **SUPPLY-04 (13 CVEs conhecidas nas deps — 4 críticas)** |
| **P2** | **PAY-01 (webhook Asaas — REBAIXADO: token PRESENTE em prod, não é fail-open agora; falta fail-closed defensivo)** · AUTH-02 (sessão irrevogável 30d) · AUTH-03 (open redirect) · PAY-03 (IDOR escrita — sobrescreve CPF alheio) · PAY-04 (IDOR leitura — PII/pedido) · INFRA-01 (CRON_TOKEN em query) · AI-03 (webhook WA replay/spoof) · AI-04 (aprovação humana desconectada) · AI-05 (sem teto de custo IA) · SUPPLY-02 (xlsx de CDN não-npm) · **SUPPLY-03 (build sem proveniência/commit)** |
| **P3** | AUTH-05 (enum por timing) · AUTH-06 (OPERADOR faz NFC-e/deleta cliente/fecha loja) · AUTH-07 (senha fraca) · AUTH-08 (host-routing incompleto) · PAY-06 (OTP com Math.random) · PAY-08 (oráculo de referral) · AI-06 (anti-loop frágil) · AI-07 (vazamento de conversas entre operadores) · ENV-01 (sem staging) |

## 🔬 Reproduzidos por teste em staging (falham primeiro — ver `12-REGRESSION-MATRIX.md`)
DATA-001, DATA-002, DATA-003, DATA-004 (corrigido só em staging), DATA-005, DATA-006 (só concorrente; sequencial é idempotente), DATA-007 e AI-01 estão **reproduzidos** por teste de integração contra Postgres real (`tests/integration/`, `npm run test:integration`). Nenhuma correção em produção. Proposta de remediação atômica em `09-LOTE1-PROPOSAL.md`. Mapa de domínio do `concludeSale` em `07-CONCLUDESALE-SIDE-EFFECTS.md`. Clean-room em `08-CLEANROOM-PRELIMINARY.md`.

## ✅ Verificado e CORRETO (ceticamente confirmado — reduz risco)
- **Manipulação de preço pelo cliente: BLOQUEADA.** O total é 100% reconstruído no servidor (`public-order.service.ts:40-186`) a partir de `Product/Combo.salePrice`/`ComboAddon.priceDelta` do banco; cliente só manda `id`+`quantity`+seleção. Cupom aplicado na mesma transação. Cobrança Asaas usa `sale.totalRevenue` (server-side). **Não há P0 de manipulação de valor.**
- **Idempotência do webhook de pagamento: CORRETA.** `handlePaymentWebhook` (`payment.service.ts:768-771`) tem guarda `wasReceived`/`isReceivedNow` → evento duplicado de PAYMENT_CONFIRMED é no-op (não conclui a venda 2x). Associação `payment→sale` por `asaasPaymentId` único.
- **Escalonamento OPERADOR→ADMIN por action direta: BLOQUEADO.** Todas as ~30 actions admin de mutação têm `requireRole("ADMIN")` (verificado arquivo a arquivo). `role` vem do JWT assinado (não spoofável sem `AUTH_SECRET`).
- **Host spoofing NÃO concede acesso admin** — o gate é o cookie JWT, não o host (`AUTH-08` é só superfície/indexação).
- **Dados de cartão nunca são persistidos nem logados** (`payment.service.ts:712-714`). Cartão transparente via Asaas.
- **Atendente do WhatsApp não expõe tool alguma ao cliente** — mensagem de cliente não invoca tool privilegiada pelo WhatsApp.
- **`AUTH_SECRET` e `.env` NÃO estão no git** (`.gitignore` ok).

---

# P1 — Alto

### AUTH-01 · Security · Sem rate-limit no login → brute force / credential stuffing · OPEN
`src/app/(auth)/login/LoginForm.tsx:29` + `src/server/auth.ts:35-56`. `authorize()` sem limite de tentativas, lockout, captcha ou backoff (`grep rateLimit` vazio). Painel admin exposto em `gestao.casaroxa.com.br`. **Agravado por** AUTH-07 (senha fraca) e AUTH-02 (sessão 30d). **Correção:** rate-limit por IP+e-mail + lockout após 5-10 falhas; 2FA p/ ADMIN. **Regressão:** 10 logins falhos → bloqueio; login válido passa dentro do limite.

### PAY-01 · Security · Webhook Asaas fail-open em misconfig + compare não timing-safe · MITIGATED (rebaixado P1→P2)
`src/app/api/public/webhook/asaas/route.ts:9,14-24`. **VERIFICADO EM PROD (23/08, read-only, valor não exibido):** `ASAAS_WEBHOOK_TOKEN` **PRESENTE** (len=49) no processo do container → o webhook **NÃO está fail-open hoje**; POST sem/errado token é rejeitado. Rebaixado a **P2**. Risco residual: o código ainda é *fail-open by design* — se alguém apagar/esvaziar a env, qualquer POST forjado `PAYMENT_CONFIRMED` marcaria Sale CONCLUIDA sem pagamento; compare por `!==` (não timing-safe). **Correção (defensiva):** `!token → 401/503` (fail-closed, como o whatsapp-webhook já faz); `crypto.timingSafeEqual`; re-consultar `getAsaasPayment` antes de confirmar (o webhook hoje não compara `payload.value` com o local). **Regressão:** env do token vazia → 401 (não aceitar); token errado → 401; certo → efeito 1x; replay do mesmo evento → no-op.

### PAY-02 · Security/Reliability · Ausência de rate-limit global → card-testing, OTP-bombing, spam · OPEN
Todo `src/app/api/public/*` sem throttle por IP. Vetores: (1) **card testing** — `payments/pay-card` sem auth e sem limite; atacante cria a própria Sale e testa N cartões roubados pela conta Asaas da loja (chargeback/bloqueio). (2) **OTP/WhatsApp bombing** — `otp/request` limita por telefone (3/h) mas **não por IP**; iterando telefones, dispara WhatsApp em massa (custo/reputação). (3) **spam** de `/order`,`/order-request`,`/abandoned-cart` → inunda `/vendas`,`/encomendas` + push a todos os admins. **Correção:** rate-limit por IP nos handlers públicos; cap de tentativas de `pay-card` por saleId/IP; limite por IP no `otp/request`. **Regressão:** N acima do limite → 429.

### AI-01 · Security (Broken Access Control) · `cancel_sale`/`register_stock_movement` sem ADMIN · OPEN
`src/server/ai/tools.write.ts`; gate `chat.service.ts:212-223`. As duas tools têm `destructive:true` mas **não definem `requiresRole`**; chat usa `requireAuth()` e `/assistente` não restringe role (default de usuário = OPERADOR, `schema.prisma:252`). OPERADOR cancela venda e lança PERDA de estoque via chat. **Correção:** `requiresRole:"ADMIN"` nas duas. **Regressão:** `executeToolUse` com `userRole="OPERADOR"` → erro "requer ADMIN".

### AI-02 · Security (Prompt Injection) · Confirmação de ação destrutiva só no LLM · **FIXED / PROD VALIDATED (2026-08-26)**
**PROD VALIDATED:** deploy `09dabf4` (2026-08-26T19:37:05Z) + smoke E2E contra o banco de produção (código deployado, autoridade ADMIN, proposta real de alteração de preço): read-tool executou direto, destructive-tool criou PENDING, preço NÃO mudou, proposta correta na fila, rejeição limpa, domínio inalterado. Ver `24-LOTE3-RELEASE-CANDIDATE.md`.
**FIX (LOTE 3, `21-LOTE3-AI-02-04-IMPLEMENTATION.md`):** protocolo de aprovação em duas etapas estendendo o `AiActionApproval`. `executeToolUse` para tool `destructive` NÃO chama `tool.run` — cria proposta PENDING vinculada (toolName+argsHash+nonce+requestedById+expiresAt). Execução só por `approveAction` (server action `requireRole ADMIN`) com claim atômico (`updateMany` PENDING→APPROVED, uso único/concorrência: 10 concorrentes → 1 efeito) + revalidação (toolName/argsHash/role/active/não-expirada). Tool-results de leitura embrulhados como `dados_consultados` (defesa em profundidade). **Hardening 3.1 (`22-LOTE3.1-HARDENING.md`):** TTL curto (`APPROVAL_TTL_MINUTES`=10), estado `EXECUTING` explícito (claim PENDING→EXECUTING), política de crash/incerto (FAILED conhecido / NEEDS_REVIEW incerto / sweep de travadas, sem reexecução), ownership pessoal (`requestedById===approver.id`), auditoria (`approvedById`/`executingAt`/`failedAt`). **Execution semantics 3.2 (`23-LOTE3.2-EXECUTION-SEMANTICS.md`):** as 10 destrutivas classificadas (TRANSACTIONAL_DB/IDEMPOTENT/EXTERNAL_SIDE_EFFECT/UNKNOWN); `{ok:false}`→FAILED só com rollback comprovado (classes de banco); externo/ambíguo e todo throw/timeout→NEEDS_REVIEW; `send_whatsapp_message`=EXTERNAL, `draw_raffle`=UNKNOWN. Nunca retry automático. Cron sweep deve rodar `*/5` (config de deploy). Testes: +`ai-02-hardening.test.ts` (7) +`ai-02-execution-semantics.test.ts` (9). Cenários 1–13 em `ai-02-destructive-no-confirm.test.ts` + `ai-02-approval-binding.test.ts`. Histórico da reprodução abaixo. ⤵

### AI-02 (reprodução original) · REPRODUZIDO (staging)
`tools.ts` (`destructive` = "não é gate técnico — é orientação ao modelo"), `chat.service.ts::executeToolUse` (~197-247: só gate de role+sessão, depois `tool.run` direto). A confirmação existe só como texto no system prompt; nenhum código exige 2º turno nem token vinculado. `tool_result` devolve dados de origem pública crus (canal de injeção 2ª ordem). **REPRODUZIDO** em `tests/security/ai-02-destructive-no-confirm.test.ts` — **8 testes RED**: `cancel_sale` (destrutiva/ADMIN) aplica CANCELADA no banco em execução direta, "confirmo" textual, replay, confirmação de outra ação/outro usuário/expirada; tool_result carrega instrução do atacante verbatim; nenhuma destrutiva declara `confirmToken`. Matriz completa das 33 tools + fluxo + proposta arquitetural (two-phase commit + neutralização de tool-result) em `19-LOTE3-AI-02.md`. **Correção:** `confirmToken` determinístico no backend p/ destructive; delimitar/sanitizar `tool_result`; rotear write tools por `AiActionApproval` (AI-04). **NÃO corrigido, NÃO deployado.**

---

# P2 — Médio

### AUTH-02 · Security · Sessão JWT irrevogável por 30 dias · OPEN
`auth.config.ts:11` — `strategy:"jwt"` sem `maxAge` (default 30d); callback `jwt` não revalida no banco; `user.active` só checado no login. **Desativar usuário ou rebaixar papel NÃO invalida a sessão** por até 30 dias. Crítico p/ cortar acesso de ex-funcionário. **Correção:** revalidar `active`/`role` no callback `jwt` (buscar User por `token.id`); ou `tokenVersion`; reduzir `maxAge`. **Regressão:** desativar usuário logado → 401 na próxima action.

### AUTH-03 · Security · Open redirect via `callbackUrl` · OPEN
`login/page.tsx:14`, `LoginForm.tsx:38` usam `callbackUrl` cru. `/login?callbackUrl=https://evil` redireciona pra externo. **Correção:** só aceitar se `startsWith("/") && !startsWith("//")`.

### PAY-03 · Security (IDOR escrita) · `pay`/`initiate` sobrescrevem CPF do cliente alheio · OPEN
`payment.service.ts:96-121` (`cpfCnpjOverride` → `customer.update`), via `order-request/[id]/pay` e `payments/initiate` — **sem validar posse** do recurso. Com um `orderRequestId`/`saleId` (vaza em links), grava CPF arbitrário no Customer de outro e propaga ao Asaas dele + gera cobrança no nome dele. **Correção:** exigir sessão dona; nunca sobrescrever `cpfCnpj` não-nulo divergente sem re-auth.

### PAY-04 · Security (IDOR leitura) · status/tracking sem posse · FIXED (staging, escopo abaixo)
`public/sale/[id]` (expunha `customerName`+itens+total), `reorder/[saleId]`, `payments/[saleId]/status`. `findUnique` direto pelo ID de rota sem checar sessão. **CORRIGIDO em staging (LOTE 2):** (a) **IDOR autenticado** — cliente autenticado que não é dono → **404** (`sale/[id]`); (b) **exposição de PII** — `customerName` removido do payload/serviço/página (**data minimization**). Reproduções verdes em `tests/security/pay-04-idor-read.test.ts` (guest sem PII, dono ok, terceiro autenticado negado). **Escopo do FIX:** IDOR autenticado + exposição de PII. **NÃO cobre** o modelo **guest** (autorização por conhecimento do resource id) → esse risco residual segue em **PAY-09 (OPEN)**. `reorder`/`payments-status` pedem o mesmo endurecimento (recomendado).

### INFRA-01 · Security · `CRON_TOKEN` aceito via query string + GET mutante · OPEN
`cron/{cleanup-reservations,recover-abandoned-carts,expire-ai-actions}/route.ts`. `header('x-cron-token') ?? searchParams.get('token')` e `GET → POST`. Token vaza em access logs/proxy/Referer. (Positivo: fail-closed quando env ausente — 503.) **Correção:** só header; `crypto.timingSafeEqual`; só POST.

### AI-03 · Security · Webhook WhatsApp sem dedup/idempotência, token em query, comparação não timing-safe · CORRIGIDO (staging, LOTE 3B) — não deployado
**FIX (`26-LOTE3B-AI-03-IMPLEMENTATION.md`):** `processWaWebhook` (auth→parse→claim/dedup→rate-limit→Anthropic→WhatsApp). Dedup `WaWebhookEvent(instance, providerMessageId)` UNIQUE INSERT-first (replay seq+concorrente=0 reprocesso; 20 concorrentes→1 IA). Auth: HMAC-SHA256 do raw body quando `WA_WEBHOOK_HMAC_SECRET` setado (fail-closed), senão token por header timing-safe (`timingSafeEqual`); `?token=` só em compat (estado final sem query). Sem messageId→QUARENTENA (0 IA). Rate-limit por remetente+global (reusa LOTE 2). Estados PROCESSING/PROCESSED/NEEDS_REVIEW/QUARANTINED + sweep de travados. Migration `20260826160000`. Investigação FZAP (HMAC nativo 404) + cutover em `26`. **Hardening 3B.1 (`27`):** instance server-side (`resolveInstance`, fecha bypass de dedup) · estado terminal `RATE_LIMITED` · retenção `cleanupWaWebhookEvents` (90d, só terminais seguros, no cron) · `WA_WEBHOOK_ALLOW_QUERY_TOKEN` default seguro `false` · HMAC documentado INATIVO (FZAP não assina) · **header custom no FZAP CONFIRMADO (doc)**; **payload real PENDENTE de captura** (0 tráfego) → RC não preparado até confirmar. **21 testes verdes**. **Não deployado.** Reprodução histórica abaixo. ⤵

### AI-03 (reprodução original) · REPRODUZIDO (staging)
**REPRODUZIDO** em `tests/security/ai-03-webhook-replay.test.ts` (11 testes: 6 controle verdes + 5 reprodução vermelhos): replay sequencial/concorrente e 3 replays → **N chamadas Anthropic + N envios + N WaMessage** (sem `Info.Id`/idempotência); spoof (token + `{phone:vítima}`) → envia WhatsApp à vítima; `!==` não timing-safe. Auth fail-closed (503) e guardas (>2000, fromMe/grupo) funcionam. Entrega A–H + investigação dos 12 pontos em `25-LOTE3B-AI-03.md`. **Correção proposta (não implementada):** `providerMessageId` único + claim INSERT-first (dedup/concorrência); header/HMAC + `timingSafeEqual`; rate-limit por phone/instância reusando `rate-limit.service.ts`. **Não corrigido, não deployado.**
`whatsapp-webhook/route.ts:145-193`. **Fail-closed sem secret (503) ✓**, mas: token aceito **na URL** (`?token=`, vaza em logs/Referer); comparação `token !== secret` **não** timing-safe (≠ PAY-01); **sem message-ID/idempotência** → replay reprocessa + nova chamada Anthropic + envio duplicado. Detalhe em `20-LOTE3-AI-03-04-05.md`. **Correção:** `UNIQUE(providerMessageId)`; header/HMAC; `timingSafeEqual`; rate-limit por telefone. **Não implementado.**

### AI-04 · Architecture · Fila de aprovação humana desconectada das write tools do chat · **FIXED / PROD VALIDATED (2026-08-26)**
**FIX (LOTE 3, junto com AI-02):** as 10 tools destrutivas do chat agora passam pelo `AiActionApproval` (kind=`CHAT_TOOL`) via `proposeToolApproval`/`approveAction`, executadas pelo MESMO `tool.run` do registro (sem sistema paralelo). A fila `/aprovacoes-ia` deixou de ser fachada — é o único caminho de execução destrutiva. Ver `21-LOTE3-AI-02-04-IMPLEMENTATION.md`.

### AI-05 · Reliability · Sem teto de custo/rate-limit na IA (chat + atendente WhatsApp) · CONFIRMADO (staging) — não corrigido
`attendant.service.ts` + `chat.service.ts`. **Confirmado**: `getMonthlyAiSpendUsd` só é **exibido** (`/assistente`), nunca é gate; sem `checkRateLimit`/cooldown no chat ou por telefone no atendente. Centenas de mensagens (ou replays via AI-03) → custo ilimitado + envios em massa. Ver `20-LOTE3-AI-03-04-05.md`. **Correção:** cap mensal como gate + rate-limit reusando `rate-limit.service.ts` (LOTE 2). **Não implementado.**

### OPS/DATA-MIGRATION-01 · Ops/Reliability · Histórico de migrations não reconstrói banco vazio (lacuna da `CashSession`) · OPEN
Descoberto no smoke do RC LOTE 3 (2026-08-26). `prisma migrate deploy` a partir de um banco **VAZIO** falha em `20260825000001_data004_cashsession_one_open` (`relation "CashSession" does not exist`): a tabela `CashSession` foi criada por `db push` na feature de caixa (2026-08) **sem uma migration de criação** correspondente, então a cadeia histórica não é auto-consistente do zero. **Impacto:** afeta apenas provisionamento de um banco novo do zero (dev/staging/DR); **não** afeta produção nem deploys incrementais — prod já tem o schema + histórico e aplica só as migrations pendentes (o deploy do LOTE 3 aplicou as 2 aditivas normalmente). **NÃO corrigir nesta janela; NÃO editar migrations históricas já aplicadas.** Correção futura (fora de janela de deploy): adicionar uma migration de baseline/criação de `CashSession` marcada como já aplicada em prod (`migrate resolve --applied`), ou um script de bootstrap `db push`+`resolve` para bancos novos.

### PAY-09 · Security (Broken Access Control) · Autorização de guest baseada em conhecimento do resource ID · OPEN
**Risco residual do LOTE 2** (NÃO corrigido). Após PAY-03/PAY-04, o acesso **autenticado** exige posse (`getAuthedCustomer` == dono) e a PII foi minimizada. Mas o fluxo **guest** (sem sessão) ainda autoriza a *iniciar pagamento* / *ver tracking* de um recurso **apenas por conhecer o id** (cuid). O id não é enumerável, mas vaza em link/WhatsApp/Referer/print. Impacto residual: um guest com o id pode iniciar cobrança de um pedido alheio (sem corromper dado — o CPF já é protegido pelo hardening do PAY-03) e ver o tracking minimizado (sem PII). Superfícies: `order-request/[id]/pay`, `payments/initiate`, `public/sale/[id]`, `reorder/[saleId]`, `payments/[saleId]/status`. **Solução futura (documentada, fora deste lote — risco de quebrar pedidos/links em trânsito):** **capability/access token opaco por recurso** (`Sale.accessToken`/`OrderRequest.accessToken`, padrão do `Sale.npsToken` já existente), **separado do resource ID**, exigido no fluxo guest — com **backfill** dos recursos existentes + **janela de compatibilidade** dos links antigos. O gancho de posse (`actingCustomerId`) já aceita evoluir para `OR providedToken === resource.accessToken`. **NÃO marcar como corrigido.**

### SUPPLY-02 · Security (Supply-chain provenance) · `xlsx` de CDN de terceiro · OPEN
`package-lock.json` → `xlsx` resolvido de `https://cdn.sheetjs.com/...tgz` (não npmjs). Prática oficial do SheetJS, mas tarball fora do registro burla controles do npm. Relevante no contexto do incidente. **Correção:** fixar `integrity` verificado; espelhar interno; SBOM com proveniência.

### SUPPLY-03 · Security/Observability (Supply-chain provenance) · Build sem proveniência (sem commit/label) · OPEN · **P2**
A imagem em execução (`casa-roxa-gestao:vendas-pgto`, imageID `sha256:36312699c614…`, criada 2026-08-23T16:17Z) **não carimba commit git nem labels** (`.Config.Labels = null`, sem `/app/COMMIT`). Impossível amarrar uma imagem rodando ao commit-fonte → forense de incidente e reprodutibilidade de build prejudicadas. **Correção:** injetar `ARG GIT_COMMIT` → `LABEL org.opencontainers.image.revision` + escrever `/app/COMMIT` no Dockerfile; expor em rota de health. **Regressão:** `docker inspect` mostra o commit; `/api/health` retorna o mesmo SHA.

---

# P1 — Supply-chain (Fase 0)

### SUPPLY-05 · Security (Supply-chain integrity) · Lock do git ≠ lock do build — o commitado é o ENVENENADO · OPEN · **P1**
`package-lock.json` **commitado no git** = sha256 `0f799e28c570756b…` (a linhagem **envenenada**, idêntica ao antigo `package-lock.OLD.json` do servidor). O build de produção usa outro lock, `e35158d2181b097e…` ("limpo" manual em `/opt/casaroxa/rebuild2`), que **não está no git**. Deploys extraem só `src/` e preservam o lock do rebuild2. **Impacto:** (1) build a partir do git (CI, dev novo, clone) reinstala deps envenenadas → reinfecção — é por isso que o **CI está congelado**; (2) fonte-de-verdade divergente (git ≠ build de prod). **Correção:** clean-room rebuild → commitar o lock NOVO/limpo no git substituindo o `0f799e`; reunificar git = build; só então reativar CI. **Regressão:** `sha256(git package-lock.json) == sha256(lock do build)`; build limpo de CI não injeta por N dias.

### SUPPLY-04 · Security (Vulnerable dependencies) · 13 CVEs conhecidas nas deps (4 críticas, 7 altas) · OPEN · **P1**
`npm audit`: **CRÍTICAS** — `@auth/core` (bypass @ por homoglyph), `next-auth`, `next` (DoS via Server Actions), `jspdf` (ReDoS). **ALTAS** — `postcss` (XSS via `</style>`), `sharp`/libvips (CVE-2026-33327/33328/35590/35591), `brace-expansion`, `js-yaml`, `jspdf-autotable`, `nanoid`, `vite`. As de `next-auth/@auth/core` reforçam AUTH-01/02 (superfície de auth). **Correção:** atualizar no clean-room rebuild até `npm audit` = 0 high/critical; priorizar next/next-auth/@auth/core/sharp. **Regressão:** `npm audit --audit-level=high` sai limpo no CI.

---

# P3 — Baixo
- **AUTH-05** · Enumeração de usuário por timing (`auth.ts:39-46` — sem `bcrypt.compare` dummy quando e-mail não existe). Ajuda AUTH-01.
- **AUTH-06** · Least-privilege: OPERADOR pode `toggleCardapio`, `emitNfce`, **hard-delete de cliente** (`settings.ts:23`, `fiscal.ts:24`, `customers.ts:73` — só `requireAuth`). Decisão de negócio + preferir soft-delete.
- **AUTH-07** · Senha fraca (`min(8)`, sem complexidade/hibp).
- **AUTH-08** · Host-routing incompleto: `caixa`,`cozinha`,`fiscal`,`metricas`,`pdv`,`atendente` fora de `ADMIN_PREFIXES`; `noindex` só no admin host. Superfície/indexação (protegido por login). **Correção:** default-deny (tudo não-público = admin).
- **AUTH-09** · `AUTH_URL` interno vazando (`/api/auth/providers` retorna `signinUrl`/`callbackUrl` com `https://0.0.0.0:3000/...` em vez do domínio público). Observado no deploy 2026-08-25 (não é regressão — pré-existente). Login pela origem do navegador funciona; impacto é cosmético/limpeza de metadados de auth. **Correção (depois):** setar `AUTH_URL`/`NEXTAUTH_URL` para `https://gestao.casaroxa.com.br` no `app.env`. **Prioridade baixa/média. NÃO corrigir agora.**
- **PAY-06** · OTP com `Math.random()` (`otp.service.ts:31-37`) — trocar por `crypto.randomInt`. Mitigado por bcrypt+5 tentativas+TTL.
- **PAY-08** · `referral/set-cookie` é oráculo de existência de Customer — resposta genérica.
- **AI-06** · Anti-loop do WhatsApp depende só de `fromMe` (parser tolerante). Ignorar também self-phone.
- **AI-07** · `/assistente` lista conversas de todos os usuários (`page.tsx:17` sem `userId`) — OPERADOR vê histórico do admin. Escopar por dono.
- **ENV-01** · **Sem ambiente de staging** (banco = produção). Bloqueia testes dinâmicos (concorrência, IDOR, replay, carga). **NEEDS BUSINESS DECISION** — provisionar staging (Postgres isolado + Asaas sandbox + WhatsApp de teste) é pré-requisito das próximas fases.

---

# SUPPLY-01 · P0-candidato · Incidente EtherHiding — raiz não identificada · MITIGATED / UNDER OBSERVATION
Ver `03-SUPPLY-CHAIN-INCIDENT.md`. Estado: **build limpo (deps auditadas + lock limpo + proveniência) no ar em produção desde 2026-08-25T19:34:30Z** (imagem `release-20260825-322e573`, deps sem CVE, `.next`/`node_modules`/resposta pública sem assinatura do injetor). Contido por faxineiro + vigia. **A raiz do injetor runtime continua NÃO localizada (fileless/obfuscado) — NÃO marcar FIXED.** Critério de cura: **N dias sem detecção do rastreador**. Qualquer nova detecção → protocolo P0 de preservação (HTML cru, timestamp, stack, logs, `require.cache`, container, Image ID, commit, lock hash) ANTES de qualquer limpeza/rollback.

---

# PAY-13-REMAINING · Integridade · Aceitação do provedor validada contra o valor CHEIO, não o remanescente · FIXED IN STAGING (doc 193)
`sales.service.ts::readCurrentPayableLocked`. Antes retornava `basePayable` (Σ itens − cupom) **cheio** — a fonte canônica do payable no fluxo online (webhook PAY-13, cobrança em `payment.service::initiateSalePayment`, alvo do UPDATE_VALUE em PAY-13b1). Consequência: um recibo do provedor liquidava a venda comparando contra o valor cheio, **ignorando SalePayments já recebidos**. Com um manual de R$100 já registrado numa venda de R$100, o webhook aceitava mais R$100 do provedor como settlement normal → `totalPaid` 200, **double-receipt** invisível à conciliação. Também rejeitava o split legítimo (manual parcial + online do restante). **Correção (STAGING, schema delta 0):** `readCurrentPayableLocked` agora retorna **remaining = basePayable − Σ SalePayment.amount** sob lock (mesma semântica de `readPayableState`/DATA-034), fonte única para os três call-sites; a cobrança inline em `initiateSalePayment` subtrai `Sale.totalPaid` do basePayable de forma consistente. Double-receipt agora vira **PROVIDER_AMOUNT_MISMATCH** (§17: `expectedAmountAtDetection` = remaining, não basePayable), 0 SalePayment PROVIDER; split do remanescente conclui corretamente. Resolve o "achado" registrado no doc 192 §6/§20 (split-online). **Cobertura:** `r1-online-receipt` §19/§20/§9 (RED→GREEN), `data-033` §? (double-receipt re-caracterizado). Gates: tsc/lint/audit 0; integração 514, unit 176, componentes 46, segurança 189. **NÃO deploy/RC/prod-mutation.**

**Canonicalização (doc 194):** os 3 fluxos online (initiate/webhook-PAY-13/PAY-13b1) usam a MESMA definição de `currentPayable` via `readCurrentPayableLocked` → `computeRemaining` (`basePayable − Σ SalePayment.amount`, sob lock, a partir dos facts). Fórmula única (initiate inline e readCurrentPayableLocked agora passam pelo helper `computeRemaining` já usado por readPayableState). `Sale.totalPaid` PROVADO consistente com Σ SalePayment.amount (recomputeSaleTotals único writer, roda na mesma tx dos 3 mutadores). Schema delta 0.

# PAY-13-EXPLICIT-DISCOUNT-ONLINE · UX/Financeiro · Desconto explícito não é honrado em venda paga online · NEEDS BUSINESS DECISION (doc 194)
`domain/payable.ts:8-9` (explicitDiscount "NÃO é persistida"); consumido só por `assertSaleSettledForCompletion` (conclusão MANUAL). O desconto explícito é cortesia de fechamento no PDV/`/vendas`: exige que `settlementTarget = basePayable − desconto` já esteja pago. **NÃO existe caminho para dar desconto explícito numa venda paga online** — a cobrança online usa `basePayable` cheio (cupom é honrado; desconto explícito não, por não ser persistido nem propagado a initiate/webhook/PAY-13b1). Não é bug de fórmula (o `basePayable` cobrado é correto); é capacidade ausente. **Fechar exige** persistir `explicitDiscount` na Sale + propagá-lo aos 3 fluxos online (schema change + feature) → **GO futuro dedicado**; decisão de negócio do Bruno (quando/quem pode descontar online; interação com cupom). NÃO implementado. Caracterizado em `tests/integration/pay-13-explicit-discount-canonical.test.ts`.

---

# INTEGRIDADE DE DADOS / CONCORRÊNCIA / IDEMPOTÊNCIA

**Causa raiz sistêmica:** o código **não usa** `isolationLevel`, `SELECT … FOR UPDATE` nem advisory locks (grep vazio). Tudo roda em READ COMMITTED com o padrão **"ler estado → checar em JS → escrever"**, que **não é atômico**: duas transações concorrentes leem o mesmo "antes", ambas passam na checagem e ambas escrevem. Só as invariantes com **constraint no banco (`@@unique`)** estão realmente protegidas. Gatilhos reais mesmo com 1 operador: **duplo-clique** em Concluir/Confirmar/Aprovar, **retry at-least-once do webhook Asaas**, duas abas, e as **write tools do chat IA** (mesmos services).

> ⚠️ **Reconciliação com PAY (endpoints):** a idempotência do webhook é OK para duplicatas **sequenciais** (guarda `wasReceived`), mas **NÃO** para retries **concorrentes** (ambos leem PENDING) — ver DATA-006.

### P1
- **DATA-001** · `sales.service.ts:628` `concludeSale` — sem guarda no `update` de status. Duplo-clique → **estoque baixado 2× + pontos 2×**. Fix: `updateMany({where:{id,status:"ABERTA"}})` e abortar se `count===0`.
- **DATA-002** · `purchase.service.ts:133` `confirmPurchase` — checagem de status **fora** da transação. Duplo-clique → **estoque somado 2× + cascata 2×**. Fix: mover leitura pra dentro da tx + guarda condicional.
- **DATA-003** · `order-request.service.ts:594` `approveOrderRequest` — sem guarda. Duplo-clique → **2 Sales para 1 encomenda** (sale órfã, receita fantasma). Fix: `updateMany({where:{id,status:"PENDENTE",saleId:null}})`.
- **DATA-004** · `cash.service.ts:122` `openSession` — sem constraint. 2 cliques → **2 caixas abertos** (conferência furada). Fix: índice único parcial `CREATE UNIQUE INDEX … ON "CashSession"(status) WHERE status='ABERTA'`.
- **DATA-005** · `coupon.service.ts:187` — TOCTOU: cupom de uso único (fidelidade `FID_`) aplicado **2×**. Fix: incremento atômico `updateMany({where:{id, usedCount:{lt:maxUses}}, data:{usedCount:{increment:1}}})`.
- **DATA-006** · `payment.service.ts:746` webhook — sem transação/event-id; retries concorrentes → **WhatsApp duplicado + dupla conclusão**. Fix: guarda condicional de transição + dedup por event-id.
- **DATA-007** · `payment.service.ts:786-806` — **venda paga online NÃO baixa estoque nem dá fidelidade** (fecha com `update` direto, sem `concludeSale`). Divergente do fechamento manual → **saldo de estoque superestimado em todo pedido online**. Fix: chamar `concludeSale` (ou lógica compartilhada) no ramo online.
- **DATA-008** · `sales-event.service.ts:302` — "1 evento OPEN" só aplicacional. Fix: índice único parcial `WHERE status='OPEN'`.

### P2
- **DATA-009** · `loyalty.service.ts:56` — EARN por venda sem `@@unique`. Fix: índice único parcial `("saleId") WHERE type='EARN'` (torna duplo-crédito impossível).
- **DATA-010** · `cash.service.ts:174` `closeSession` e `order-request.service.ts:790` `setOrderRequestStatus` — transições sem guarda condicional (fechamento duplo corrompe conferência; transições concorrentes de encomenda podem cancelar Sale **e** avançar produção).
- **DATA-011** · `schema.prisma:1025` StockMovement — falta índice `(referenceType, referenceId)` (usado em cancelSale/reopenSale/cancelPurchase) → full scan.
- **DATA-012** · `stock.service.ts:30,42` — saldo carrega **todos** os movimentos em JS (não `groupBy` SQL). O(n) por request; dashboard/estoque degradam com histórico.
- **DATA-015** · **MITIGATED (verificado em prod 23/08):** container roda `TZ=America/Sao_Paulo` (offset 180) → fronteiras de "dia" batem hoje. Filtros de período usam `setHours` em horário **local do servidor** vs `occurredAt` UTC. Risco residual: depende da env `TZ` continuar setada (não há normalização explícita no código). Fix defensivo: normalizar no fuso do negócio em código, não confiar só na env.

### P3
- **DATA-013** · Sem proteção de oversell (saldo fica negativo silenciosamente) — provavelmente **intencional**; documentar como decisão.
- **DATA-014** · Concorrência de rifa/cliente protegida por `@@unique`, mas devolve **P2002 cru** (aborta cesta/pedido). Fix: capturar P2002 → `BusinessError` amigável; `upsert` por phone.
- **DATA-016** · `schema.prisma:1715` `OnlinePayment.saleId/raffleId/orderRequestId` são `onDelete: Cascade` — deletar a entidade apaga o **registro financeiro** junto. Fix: `Restrict`/`SetNull`.
- **DATA-017** · Precisão financeira: **OK** — `decimal.js`/`Prisma.Decimal` respeitados; grep de `parseFloat`/`Number()` antes de cálculo monetário em `src/domain` vazio. Sem correção.

**Correções priorizadas (dados):** (1) guardas condicionais de transição em concludeSale/confirmPurchase/approveOrderRequest/closeSession/setOrderRequestStatus; (2) incremento atômico de cupom + índice único de EARN; (3) idempotência do webhook + unificar conclusão online com concludeSale; (4) índices únicos parciais (CashSession/SalesEvent) via migration raw; (5) índice StockMovement + agregação de saldo em SQL.

---

## Pendente (próximas fases)
Performance (medição real) · UX (tarefas: cliente/operador/cozinha/admin) · UI/Design System · Observabilidade/Resiliência · Docker/Infra/reverse-proxy · Backup/Restore (validar restore) · Testes existentes/cobertura de risco · **Fase 0 forense profunda do injetor** (clean-room rebuild + SBOM) · Security headers/CSP.

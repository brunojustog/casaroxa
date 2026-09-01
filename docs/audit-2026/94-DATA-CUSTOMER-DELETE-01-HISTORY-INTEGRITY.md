# 94 — DATA/CUSTOMER-DELETE-01 · INTEGRIDADE DE HISTÓRICO DO CUSTOMER

**Data:** 2026-09-01 · **Branch:** `ux/target-architecture` (base `4018236`) · **Escopo:** impedir, no nível do BANCO, que o hard delete de um Customer apague histórico por cascade. Migration escopada só a FKs de Customer. **Sem soft-delete (fase posterior). Sem alterar comportamento de outras entidades.**

---

## ENTREGA (resumo)
```
Customer relations total = 13
historical relations     = 8  (Sale · OrderRequest · OnlinePayment · LoyaltyTransaction · RaffleReferral×2 · RaffleEntry · CustomerReview)
ephemeral cascades       = 5  (CustomerSession[Cascade] · CampaignDelivery[Cascade] · CustomerPushSubscription/WaConversation/AbandonedCart[SetNull])

Cascade→Restrict   = 4  (RaffleReferral×2, RaffleEntry, LoyaltyTransaction)
SetNull→Restrict   = 3  (Sale, OrderRequest, CustomerReview)
default→Restrict   = 1  (OnlinePayment — já era RESTRICT no DB; anotação explícita, 0 SQL)
unchanged Cascade  = 2  (CustomerSession, CampaignDelivery)
unchanged SetNull  = 3  (PushSubscription, WaConversation, AbandonedCart)

unused delete      = SUCEDE (cadastro por engano, sem histórico)
loyalty delete     = DENIED (service amigável + DB-direct FK)
referral delete    = DENIED
DB-direct delete   = FK REFUSED (P2003) — integridade não depende do service
concurrency        = sem perda silenciosa de histórico

migration          = 20260901120000_customer_history_integrity  (7 ALTER FK; sem backfill, sem delete de dados)
migration count    = 55
gates              = tsc 0 · lint 0 · unit 52 · security 169 · component 37 · integration 186 · npm audit 0 · build Node 20 OK (52/52 SSG)
soft-delete deferred = YES (Archive/Deactivate · Merge duplicates · Admin correction · PII anonymization)
schema delta = 8 linhas (onDelete) · migration delta = +1 · dependency delta = 0 · package/lock delta = 0
```

## 1. GRAFO COMPLETO DE RELAÇÕES → Customer
| Modelo | FK | nullable | onDelete (antes) | classe | onDelete (depois) |
|---|---|---|---|---|---|
| Sale | customerId | sim | SetNull | HISTORY | **Restrict** |
| OrderRequest | customerId | sim | SetNull | HISTORY | **Restrict** |
| OnlinePayment | customerId | não | default(≈Restrict) | HISTORY (financeiro) | **Restrict** (explícito; 0 SQL) |
| LoyaltyTransaction | customerId | não | **Cascade** | HISTORY (ledger) | **Restrict** |
| RaffleReferral | referrerCustomerId | não | **Cascade** | HISTORY | **Restrict** |
| RaffleReferral | referredCustomerId | não | **Cascade** | HISTORY | **Restrict** |
| RaffleEntry | customerId | não | **Cascade** | HISTORY | **Restrict** |
| CustomerReview | customerId | sim | SetNull | HISTORY | **Restrict** |
| CustomerSession | customerId | não | Cascade | EPHEMERAL (sessão/token) | Cascade (mantido) |
| CampaignDelivery | customerId | não | Cascade | EPHEMERAL (log de disparo de marketing) | Cascade (mantido) |
| CustomerPushSubscription | customerId | sim | SetNull | EPHEMERAL (push) | SetNull (mantido, preserva desvinculado) |
| WaConversation | customerId | sim | SetNull | EPHEMERAL/op (preservado desvinculado) | SetNull (mantido) |
| AbandonedCart | customerId | sim | SetNull | EPHEMERAL (carrinho transitório) | SetNull (mantido) |

**Justificativa efêmeros (ponto 4, individual):** `CustomerSession` = token/estado de sessão, descartável. `CampaignDelivery` = telemetria de envio de marketing, não é ledger/financeiro/compromisso operacional; Restrict-á-la bloquearia deletar qualquer cliente já alvo de campanha (audiência ampla) — mantida Cascade. `PushSubscription`/`AbandonedCart` = transitórios; `WaConversation` = SetNull preserva a conversa desvinculada (sem perda). Nenhum troca de Cascade mecânico.

## 2. PROTEÇÃO NO BANCO (não só preflight — ponto 2)
Migration `20260901120000_customer_history_integrity`: DROP + ADD de 7 FK constraints com `ON DELETE RESTRICT ON UPDATE CASCADE`. Verificado no banco recém-migrado (`pg_constraint.confdeltype`): as 8 relações históricas = `r` (RESTRICT), efêmeras = `c`/`n`. A race "checa zero → cria histórico → cascade apaga" é eliminada: o FK recusa a exclusão do pai enquanto houver filho.

## 3. SERVICE UX (ponto 5 — só mensagem amigável)
`customer.service.deleteCustomer` faz preflight contando vendas/encomendas/pagamentos/fidelidade/indicações/sorteios/avaliações e lança `BusinessError` listando as categorias ("Este cliente possui histórico (…) e não pode ser excluído. Inative em vez de excluir."). **A proteção real é o FK** — se houver corrida, o FK recusa (erro cru). `deleteCustomer` permanece **ADMIN ONLY** (UX-RBAC-02, não reaberto).

## 4. MIGRATION — compat / rollback / dados
- **Forward:** 7 ALTER FK (Cascade/SetNull → Restrict). **Sem backfill, sem delete de registros, sem alterar conteúdo histórico.**
- **Dados existentes:** trocar para Restrict é apenas mais estrito — nenhum dado atual viola (Restrict não exige integridade adicional além da já existente). Provado: clean-DB `migrate deploy` 0→55 sucesso.
- **Rollback:** reverter = reafrouxar (voltar Cascade/SetNull) — seguro, sem tocar dados. (Rollback de app → baseline `4018236` deixaria o DB em 55; o FK Restrict extra é inócuo p/ o código antigo — ele não deleta customers com histórico de qualquer forma; sem rollback de banco necessário.)
- **Prod-like:** staging (db-push, dados reais de teste) sincronizado com Restrict; **toda a suíte integration (186) verde** sob os novos FKs (após ajuste de ORDEM de cleanup dos testes — ver §5).

## 5. IMPACTO EM TESTES (test-only)
Restrict revelou 3 arquivos cujo **cleanup** deletava `Customer` antes dos filhos (dependiam do antigo Cascade/SetNull): `data-006-webhook-concurrent`, `data-010a-semantics`, `data-013-late-payment`. Corrigido **só a ordem de limpeza** (apagar filhos antes do Customer) — **nenhuma mudança de fluxo/asserção de produto**. Confirma que a integridade agora é do banco, não da disciplina de cleanup.

## 6. TESTES (`tests/integration/data-customer-delete-01.test.ts`, 6)
- Customer sem histórico → hard delete **sucede**.
- Customer + Sale → **recusado** (service + DB-direct).
- Customer + LoyaltyTransaction SEM Sale → **recusado** (reproduz o finding) + ledger intacto.
- Customer + OrderRequest → **recusado**.
- Customer + RaffleReferral → **recusado** + referral intacto.
- Concorrência (criar histórico × deletar) → **nunca** histórico criado E customer apagado.
- DB-direct `prisma.customer.delete` com histórico → **FK refused** (P2003).
Authz (OPERADOR/no-session → DENIED) já provado em `uxrbac-02-authz.test.ts` (deleteCustomer). Demais relações históricas (OnlinePayment/RaffleEntry/CustomerReview) protegidas pelo mesmo `confdeltype=r` verificado.

## 7. INVARIANTES / ESCOPO
Zero alteração em Sale/OrderRequest workflow, payment, stock, loyalty calc, raffle logic, outbox, WhatsApp, OperationalOrder. Só política referencial de Customer + preflight amigável. `dependency/package/lock` delta 0.

## 8. RC POSTURE (ponto 19 — NÃO deployado)
```
migration          = 20260901120000_customer_history_integrity (aditiva, FK-tightening)
compatibility      = clean-DB deploy 0→55 OK; prod-like (staging + 186 integration verdes)
rollback           = reverter migration = reafrouxar FKs (seguro, sem dado); app→4018236 deixa DB em 55 (inócuo)
artifact identity  = seria buildada do commit ux/target-architecture no momento do deploy (não construída agora)
gates              = tsc/lint/unit/security/component/integration/audit/build Node 20 (ver §Entrega)
```
**Não deployar automaticamente.** Este é um fix de integridade prod-worthy que pode ser deployado standalone (cherry-pick p/ RC de prod) OU junto do release de UX — **decisão do Bruno**. Aguardando GO para produção.

## 9. DEFERRED (fase de correção/admin)
Archive/Deactivate Customer · Merge de clientes duplicados · Correção administrativa · Anonimização de PII (LGPD). Não implementado agora.

## Classificação
```
DATA/CUSTOMER-DELETE-01 — FIXED / STAGING VALIDATED
```

## STOP GATE
Concluído. **Não deployado. Não iniciar B2.** Migration validada em clean-DB + prod-like (staging); FK RESTRICT confirmado (confdeltype=r); testes de integridade + DB-direct + concorrência verdes; soft-delete deferido. Aguardando GO de deploy e/ou GO para **B2 — Pedidos/Agenda**.

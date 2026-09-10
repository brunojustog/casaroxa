# 177 — PAY-13b2 · Substituição/reemissão segura de cobrança + semântica de pagamento tardio da antiga (CARACTERIZAÇÃO)

**Data:** 2026-09-10 · **Branch:** `fix/data-034-033` · **Produção:** runtime `5466608`, schema **59**, `PAYMENT_UPDATE_VALUE_ENABLED=true`, `asaasEnabled=true` · **MODO: CARACTERIZAÇÃO / DESIGN INPUT ONLY** — sem implementação, sem schema, sem migration, sem DELETE/CREATE no Asaas, sem chave de produção, 0 mutação em produção.

## 1. Definição precisa (§1)

**PAY-13b2 = a cobrança existente no provedor NÃO pode ou NÃO deve ser sincronizada in-place com segurança → pode ser necessária uma substituição/reemissão (novo provider charge).** Distinto de:
- **PAY-13b1** = MESMO `asaasPaymentId`, `value` atualizado in-place (PUT) — já em produção.
- **PAY-12** = dinheiro **já recebido** e devolução/reconciliação contábil.

## 2. Quando a substituição é realmente necessária? (§2)

| Cenário | update in-place? | ainda pagável? | restaurável? | replacement necessário? | semântica do provedor |
|---|---|---|---|---|---|
| provider CANCELLED (=deleted local) | não | **UNKNOWN** (QR emitido pode pagar) | sim (restore) | talvez | UNKNOWN |
| provider deleted (`deleted:true`) | não | **UNKNOWN** | **sim** (POST /restore, mesmo id) | talvez | soft delete documentado |
| provedor recusa PUT value | não | sim | — | sim (se update impossível) | UNKNOWN por código de erro |
| billing type deve mudar (PIX↔cartão) | parcial (`updateAsaasPaymentBillingType` existe p/ PENDING) | sim | — | não (update de billingType, não replacement) | documentado p/ pending |
| customer/identity deve mudar | não (PUT não troca customer) | sim | — | **sim** | não documentado |
| cobrança estruturalmente corrompida | não | ? | ? | sim | UNKNOWN |
| OVERDUE / expirada | **sim** (PUT permitido; QR 12 meses) | **sim** | — | **não por si só** | documentado |
| FAILED (local = CHARGEBACK/DUNNING) | n/a (já paga+contestada) | n/a | — | **nunca** | documentado |
| replacement administrativo manual | — | depende | — | sim (com gate) | — |

**UNKNOWN** onde não há prova documental. O caso comum e seguro (**stale value**) já é resolvido por **PAY-13b1 (UPDATE_VALUE)** — replacement fica para os casos onde o update é impossível.

## 3. Semântica do provedor — fontes oficiais (§3) [doc 154, consultado 2026-09-09]

| Pergunta | Resposta documentada | Classe |
|---|---|---|
| `DELETE /v3/payments/{id}` | `deleted:true`; "não deve mais ser apresentada como cobrança ativa"; "não é reversal/refund" | **documentado (soft delete)** |
| cobrança deletada pode virar RECEIVED depois? | doc: o link não deve mais ser enviado; **NÃO afirma** impossibilidade de pagar o QR já emitido; `POST /v3/payments/{id}/restore` reativa com o **mesmo id** | **UNKNOWN** |
| OVERDUE pagável? | QR Pix "expira 12 meses após o vencimento"; `OVERDUE→RECEIVED` já observado; PUT permitido | **SIM** |
| FAILED pagável? | local FAILED = CHARGEBACK_*/DUNNING_* (já paga, contestada) | **N/A** (nunca gate) |
| webhook deletada/restaurada | eventos `PAYMENT_DELETED`/`PAYMENT_RESTORED`/`PAYMENT_UPDATED` existem; **hoje ignorados** (`mapAsaasStatus` default→PENDING) | **documentado (não tratado)** |

**Pergunta central (§3):** *O Asaas fornece um estado/ação documentado que garanta que a cobrança antiga NÃO pode mais receber fundos?* → **NÃO / UNKNOWN.** DELETE é soft e restaurável; a documentação não garante que o QR/copia-e-cola já emitido deixe de ser pagável. `observação local` (doc 148) e `assumption` não bastam. Prova definitiva exigiria **validação em sandbox** (indisponível — sem chave).

## 4. DELETE não é REFUND, nem impagabilidade (§4)

Princípio duro: `DELETE != REFUND` **e** `DELETE != irrevogavelmente não-pagável` sem contrato documentado. Marcar `deleted:true` no provedor **não** prova que o QR emitido não será pago.

## 5. Limitação do modelo atual (§5)

`OnlinePayment`: `saleId @unique`, `orderRequestId @unique`, `asaasPaymentId @unique`. O **`saleId @unique`** (e `orderRequestId @unique`) é o que **impede 2 tentativas de provider charge para a mesma Sale/OrderRequest** — no máximo uma `OnlinePayment` por venda. `sale` relation `onDelete: Cascade`.

## 6. O que é OnlinePayment semanticamente? (§6)

Pelos campos e writers reais: tem `asaasPaymentId` (1 id de provedor), `initiationState` (ciclo CLAIMED→ACTIVE), `externalReference = próprio id`, `lastEventRaw` de UM payment, e roteamento de webhook por `asaasPaymentId`. É **(B) uma cobrança/tentativa concreta do provedor** — mas **artificialmente limitada a 1 por Sale** pelo `saleId @unique`. Não é um "payment intent" abstrato. **Consequência de design:** relaxar o 1:1 para 1:N (cada linha continua sendo uma tentativa concreta) é o caminho mais natural — **não** é preciso inventar uma entidade de intent separada.

## 7. Opções de modelo (§7)

| | Descrição | migration blast | webhook identity | PAY-13a | journal PAY-13b1 | migração histórica | rotas públicas |
|---|---|---|---|---|---|---|---|
| **M1** | `OnlinePayment` vira **1:N com Sale**; cada linha = tentativa concreta; `saleId @unique` → invariante de "tentativa corrente" | **menor** (aditivo: dropar unique + índice parcial + lineage) | inalterado (por `asaasPaymentId`) | quase inalterado | **inalterado** (journal já é 1:N por OnlinePayment) | 3 linhas viram cada uma "tentativa única corrente" | ajuste do `findUnique({saleId})` → "tentativa corrente" |
| M2 | `OnlinePayment` = intent lógico + novo `OnlinePaymentAttempt` 1:N | **maior** | move para attempt | reescrita do CREATE | journal migra p/ attempt | reinterpretação das 3 | reescrita ampla |
| M3 | ponteiro `currentPaymentAttemptId` na Sale + attempts | médio | move para attempt | reescrita parcial | journal migra | média | média |

**Modelo preferido = M1.** Motivo: `OnlinePayment` **já é** uma tentativa concreta (§6); M1 preserva webhook (`asaasPaymentId`), PAY-13a (externalReference já = id da tentativa) e o journal schema59 (fica 1:N por OnlinePayment) — evita reescrever fluxos produtivos estabilizados **sem** manter arquitetura errada (o erro atual é só o `@unique` restritivo).

## 8. Custo de migração PAY-13a (§8)

Em **M1**: `createProviderChargeForClaim`/`recoverOrGateClaim`/durable claim **não** mudam de lógica; `externalReference = OnlinePayment.id` já é **único por tentativa**. A única mudança estrutural: remover `saleId @unique` e substituir por um **índice único parcial de "tentativa corrente"** (§11) — o claim TX1 passa a inserir uma nova linha em vez de reusar a única. Isso é uma mudança contida, não uma reescrita. **Não preservar o `@unique` errado só por byte-identity.**

## 9. Relação com o journal PAY-13b1 (§9)

`OnlinePayment 1:N OnlinePaymentOperation`. Em **M1**, cada `OnlinePayment` continua sendo uma tentativa concreta → o journal de `UPDATE_VALUE` permanece naturalmente ligado à tentativa; **nenhuma migração do journal**. (Em M2/M3 seria preciso `OnlinePaymentAttemptOperation` — argumento adicional contra M2/M3.)

## 10. Lineage de substituição (§10)

Mínimo auditável (M1): `replacesPaymentId` (aponta A a partir de B) **ou** `supersededByPaymentId` (aponta B a partir de A) — **um** ponteiro direcional basta; `attemptNumber` (ordinal), `replacementReason` (enum curto), `supersededAt` (timestamp). **Não** duplicar `logicalPaymentId` se `saleId` já agrupa as tentativas. Recomendação: `saleId` (grupo) + `attemptNumber` + `supersededByPaymentId` + `replacementReason` + `supersededAt`.

## 11. Invariante "tentativa corrente/pagável" (§11/§37)

No máximo **uma** tentativa exposta como cobrança corrente pagável por Sale/OrderRequest. **Invariante de banco preferível** — índice único parcial:
```
UNIQUE (saleId) WHERE <estado corrente/pagável>   -- ex.: initiationState='ACTIVE' AND status IN (PENDING,OVERDUE) AND supersededAt IS NULL
```
Rejeitadas como fonte única: `ORDER BY createdAt DESC` (frágil), ponteiro `currentPaymentAttemptId` sem invariante DB. Um `lifecycle state` explícito (`SUPERSEDED`) + índice parcial é a combinação forte.

## 12. A tentativa antiga pode continuar pagável (§12) — RISCO CENTRAL

`A` = cobrança antiga → sistema cria `B` → cliente ainda tem o QR/link de `A`. Se `A` continuar pagável, existem **dois instrumentos externamente pagáveis** mesmo que a UI mostre só `B`. **Esse risco NÃO pode ser escondido por UI** — é uma propriedade do provedor, não do nosso estado local.

## 13. Gate de substituição segura (§13)

| Política | Descrição | Veredito |
|---|---|---|
| R1 | só quando o provedor prova A irrevogavelmente não-pagável | **impossível hoje** (§3 UNKNOWN) |
| R2 | permitir quando A é deleted/cancelled, aceitando risco residual de duplo pagamento | inseguro sem consciência explícita |
| R3 | nunca automático; exige **ADMIN acknowledgement** do risco residual | **modelo de interação recomendado** |
| R4 | sem replacement até a impagabilidade ser **validada externamente** | **postura de deploy recomendada** |

**Recomendação: R4 (postura de deploy) + R3 (modelo de interação quando habilitado).** Segurança financeira > conveniência: como §3 = UNKNOWN, não há substituição *automática* segura; quando habilitada (após verificação sandbox), cada replacement exige ADMIN reconhecer o risco residual do QR antigo.

## 14. Supersessão local ≠ impagabilidade no provedor (§14)

**Princípio duro:** marcar `SUPERSEDED` localmente **não** torna a cobrança do provedor não-pagável. Toda a lógica de exposição/conclusão deve tratar o QR de A como potencialmente pagável até prova externa em contrário.

## 15–18. Journal de replacement e fluxo distribuído (§15–§18)

- **§15:** o `OnlinePaymentOperation` (schema59) poderia ganhar tipos `DELETE` e (conceitualmente) `REPLACE` — mas **separar** a *mutação DELETE no provedor* da *criação de nova tentativa B*. `REPLACE` **não** é uma chamada atômica.
- **§16 fluxo distribuído:** `A → (talvez DELETE/cancel) → verify A → create B` = **≥2 mutações externas → sem atomicidade real.** Matriz: delete-A-ok/create-B-fail; delete-A-ambíguo/B-não-iniciado; delete-A-ambíguo/B-criado-acidentalmente; A-continua-pagável+B-criado; B-criado/finalize-local-falha.
- **§17 sem encadeamento cego:** nunca `DELETE A` → imediatamente `CREATE B`. Se DELETE for usado: exigir **autorização durável + verificação por GET + decisão semântica** antes do CREATE B.
- **§18 lição PAY-13a:** o CREATE de B deve manter claim durável antes do POST, `externalReference` local único, sem retry cego, recovery por GET após ambiguidade. O **core do PAY-13a é reutilizável** por tentativa (M1 favorece isso).

## 19–23. Pagamento tardio da antiga (§19–§23)

- **§19:** `A superseded, B current, webhook A=RECEIVED` → preservar o fato (RECEIVED/paidAt/lastEventRaw), preservar a identidade `asaasPaymentId` de A, reconhecer A como superseded. **Nunca perder o webhook.**
- **§20 auto-conclusão de superseded?** `A superseded ∧ A.value==payable ∧ B não pago ∧ A vira RECEIVED`. Recomendação: **L2 fail-closed** — nunca auto-concluir um recebimento superseded; exige revisão financeira (porque B pode continuar pagável e gerar 2º recebimento).
- **§21 double receipt** (A RECEIVED **e** B RECEIVED): **ambos os fatos preservados; sem estoque/fidelidade duplicados; sem colapso silencioso de receita; exceção financeira explícita.** Relaciona **PAY-12** (refund ledger) e **DATA-030**. Não refundar automaticamente.
- **§22 A recebe enquanto B PENDING:** bloquear exposição de B + exigir reconciliação (reduz risco de 2º pagamento) — **sem fingir** que esconder B o cancela no provedor.
- **§23 B recebe primeiro, A tarde:** A vira **recebimento superseded tardio / exceção financeira**, sem novos efeitos operacionais (Sale já concluída por B).

## 24–25. Webhook routing e externalReference (§24/§25)

- **§24:** webhook resolve por `asaasPaymentId` (`findUnique`). Em M1 (1:N), **invariante duro: todo provider id histórico permanece resolvível**; **nunca** sobrescrever o `asaasPaymentId` de A pelo de B (são linhas distintas). `findUnique({asaasPaymentId})` continua funcionando (ainda `@unique` global entre não-nulos).
- **§25:** `externalReference` **único e imutável por tentativa** (já é `OnlinePayment.id` no PAY-13a). **Nunca reusar** o de A em B.

## 26–28. Concorrência e corridas (§26–§28)

- **§26:** `Replace A ‖ Replace A` não pode criar `B + C`. Exige **claim durável de replacement + invariante DB** (como PAY-13a/PAY-13b1: índice único parcial de "replacement em voo" ou de "tentativa corrente").
- **§27 Sale edit durante replacement:** target=70 → Sale vira 90 → B criado a 70 → B fica **stale** imediatamente; PAY-13b1 pode sincronizar B depois. **Não encadear** replacement+update automaticamente.
- **§28 Sale cancel durante replacement:** após o cancelamento tornar-se autoritativo, **nenhuma nova cobrança** é criada; se a mutação do provedor já ocorreu, preservar/reconciliar.

## 29. Feature gating (§29)

**Gate separado `PAYMENT_REPLACEMENT_ENABLED`** (≠ `PAYMENT_UPDATE_VALUE_ENABLED`). Habilitar UPDATE_VALUE **não** pode habilitar DELETE/REPLACE. Default false; composto com `asaasEnabled`.

## 30–33. UX e reporting (§30–§33)

- **§30 admin:** **não** mostrar "Reemitir cobrança" só porque o UPDATE_VALUE falhou; reemissão depende de estado explicitamente elegível. Em estado incerto → "Cobrança requer verificação", **não** "Reemitir".
- **§31 cliente:** durante replacement/reconciliação → QR/pagamento indisponível; nunca A e B ao mesmo tempo; após B corrente → só B. **Documentar** que o QR de A já compartilhado continua um risco externo.
- **§32 histórico:** admin deve distinguir "Cobrança 1 — superseded / Cobrança 2 — current / Cobrança 1 — paga depois" sem depender de logs → exige os campos de lineage (§10).
- **§33 reporting:** múltiplas tentativas **≠** múltiplas receitas; só `provider receipt fact` é financeiro. Separar `attempt created` / `payment received` / `SalePayment (accounting)`.

## 34. Fronteira de refund (§34)

Double receipt → **não** refundar automaticamente; PAY-13b2 produz uma condição explícita de reconciliação/refund-required; **PAY-12** resolve contabilização/refund no futuro.

## 35–36. Matrizes de falha (§35/§36)

- **§35 DELETE** (se candidato): before-HTTP / rejeição estruturada / timeout / 4xx / 5xx / success / GET confirma deleted / GET diz ativo / GET unknown / webhook RECEIVED depois → para cada: create-B permitido? retry DELETE? ambiguidade? exposição de pagamento? **Conservador:** qualquer ambiguidade → RECONCILE, sem create-B, sem retry cego.
- **§36 CREATE-B** (após A "seguro"): claim durável → POST → timeout/duplicate-protection/bind-fail/QR-fail/Sale-changes/Sale-cancels → reutilizar lições PAY-13a.

## 37–42. Invariante, cascade, migração, rollback (§37–§42)

- **§37:** invariante DB de "no máximo 1 tentativa corrente não-terminal pagável por Sale/intent" (índice único parcial forte; não `ORDER BY createdAt`).
- **§38:** histórico de attempts + operations = **dado financeiro de auditoria**; não pode sumir por cascade administrativa (relaciona **DATA-016**; FK RESTRICT no journal já protege).
- **§39/§40 migração:** se PAY-13b2 exigir **schema60**, aditivo onde possível (dropar `saleId @unique` **é** uma alteração de constraint — caracterizar o lock; adicionar lineage cols + índice parcial). As 3 OnlinePayments (#37, #80, #104) migram como **cada uma a tentativa única corrente** da sua Sale, **sem alterar fatos** (status/value/asaasPaymentId/paidAt intactos); `attemptNumber=1`, `supersededAt=NULL`. **#80 não é usada como teste de replacement.**
- **§41:** schema60 não pode quebrar `OnlinePaymentOperation`; deve funcionar mesmo com journal>0 (hoje 0). O journal fica 1:N por OnlinePayment em M1 → preservado.
- **§42 rollback boundary:** antes da 1ª multi-attempt/replacement, o runtime 1:1 anterior pode ser compatível se o índice parcial de "corrente" garantir ≤1 linha ativa por Sale (o runtime antigo lê `findUnique({saleId})` — que **quebra** se houver >1 linha por saleId). ⇒ **depois de existir >1 tentativa por Sale, o runtime 1:1 antigo é quase certamente inseguro** (o `findUnique({saleId})` lançaria/entregaria a errada). Gate: rollback 1:1 só enquanto cada Sale tiver ≤1 OnlinePayment.

## 43. Canários (§43) — read-only

`pay13a_create_canary = 0` · `pay13b1_update_canary = 0` → **nenhum canário natural disponível.** Não adjudicados neste GO.

## 44. Prod recon (§44) — read-only, 0 mutação

op_count 3 (RECEIVED 2, OVERDUE 1), journal 0, nonterminal_ops 0. As 3: **#37** RECEIVED/CONCLUIDA/ACTIVE · **#80** OVERDUE/CANCELADA/ACTIVE · **#104** RECEIVED/CONCLUIDA/ACTIVE. stale_pending 0, stale_overdue 0. cancelled_sale_with_charge **1** (=#80). Nenhuma mutação.

## 45. Decisões finais (§45)

```
provider guarantees old charge non-payable  = NÃO / UNKNOWN (DELETE soft+restaurável; QR emitido não provado impagável)
safe automatic replacement possible         = NÃO (decorre do UNKNOWN acima)
preferred data model                        = M1 (OnlinePayment 1:N Sale; cada linha = tentativa concreta)
OnlinePayment semantic                      = tentativa concreta de provider charge, hoje limitada 1:1 pelo saleId @unique
schema60 required                           = SIM (dropar saleId/orderRequestId @unique + índice parcial de tentativa corrente + lineage cols); aditivo onde possível
old attempt retained                        = SIM (auditoria; nunca cascade-delete; RESTRICT)
unique externalReference per attempt        = SIM (já = OnlinePayment.id; nunca reusar de A em B)
one-current-attempt DB invariant            = SIM (índice único parcial por saleId no estado corrente/pagável)
superseded late payment auto-concludes      = NÃO (L2 fail-closed; revisão financeira)
double receipt behavior                     = ambos os fatos preservados; sem estoque/fidelidade dup; exceção financeira explícita; sem refund automático
current attempt behavior after old receipt  = bloquear exposição de B + reconciliar (não cancela B no provedor)
DELETE required                             = NÃO obrigatório; opcional e insuficiente como gate (soft/restaurável) — preferir UPDATE_VALUE (PAY-13b1) para stale; replacement só p/ casos onde update é impossível
replacement feature flag                    = PAYMENT_REPLACEMENT_ENABLED dedicado (default false; ≠ UPDATE_VALUE)
PAY-13a reuse                               = SIM (durable claim / externalReference / GET recovery reutilizáveis por tentativa)
PAY-13b1 journal migration needed           = NÃO em M1 (journal fica 1:N por OnlinePayment)
```

## 46. Caminho recomendado (§46)

**B — PAY-13b2/schema60 PODE ser desenhado, mas a substituição via provedor deve permanecer DESABILITADA até a impagabilidade da cobrança antiga ser verificada externamente (sandbox).**

Justificativa: o caminho **A** (implementar já com a semântica conhecida) está descartado porque §3 = UNKNOWN — não há substituição automática segura. O caminho **C** (nunca usar DELETE/replacement) é forte demais: replacement é genuinamente necessário em casos onde o UPDATE_VALUE é impossível (billing/identity/corrupção). **B** é honesto: modelar schema60 (M1 + lineage + invariante de tentativa corrente), manter `PAYMENT_REPLACEMENT_ENABLED=false`, tratar DELETE como *não-garantia* de impagabilidade, exigir ADMIN acknowledgement do risco residual (R3) e só habilitar após validação sandbox das semânticas de deleção/restauração/pagamento-tardio (R4). O caso comum (stale value) permanece coberto por **PAY-13b1** já em produção.

## 47. Veredito

**PAY-13b2 = CHARACTERIZED / DESIGN INPUT — NOT SAFE TO IMPLEMENT AS AUTOMATIC REPLACEMENT.** Semântica de impagabilidade da cobrança antiga = **UNKNOWN** (DELETE soft/restaurável; QR emitido possivelmente pagável). Modelo preferido **M1** (OnlinePayment 1:N Sale) exige **schema60** (dropar unique + índice parcial de tentativa corrente + lineage), preserva webhook/PAY-13a/journal. Pagamento tardio da antiga = **L2 fail-closed**; double receipt = exceção financeira explícita (liga PAY-12/DATA-030), sem refund automático. Gate próprio `PAYMENT_REPLACEMENT_ENABLED`. Produção read-only: 3 pagamentos (RECEIVED 2/OVERDUE 1), journal 0, canários 0, 0 mutação.

**Evidência externa do provedor:** DELETE=soft+restore documentados; **impagabilidade do QR emitido NÃO documentada** → não usar como garantia. **Questões não resolvidas do provedor (exigem sandbox):** (1) QR/copia-e-cola de cobrança `deleted` ainda paga? (2) restore reabre para pagamento? (3) contrato de erro do PUT que recuse value (para distinguir "não-atualizável" de ambíguo)?

**PAY-13b2 adjudication** = CHARACTERIZED, replacement automático NÃO seguro hoje. **Recommended path = B.** **Próximo GO recomendado:** ou (a) "PAY-13b2 DESIGN schema60" (modelar M1 + lineage + invariante + gate `PAYMENT_REPLACEMENT_ENABLED`, replacement desabilitado, sem implementar); ou (b) aguardar chave sandbox Asaas para verificar as 3 questões de impagabilidade antes de qualquer replacement. Se surgir cobrança online natural → adjudicar canário PAY-13a; se surgir 1º UPDATE_VALUE natural → adjudicar canário PAY-13b1. **PARAR. Não implementar. Não alterar schema. Não executar DELETE. Não criar replacement.**

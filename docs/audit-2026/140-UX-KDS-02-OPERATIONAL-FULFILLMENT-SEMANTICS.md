# 140 — UX-KDS-02 + UX-KDS-02b · Semântica de fulfillment operacional (economia ≠ operação)

**Data:** 2026-09-08 · **Branch:** `fix/ux-kds-02` (worktree `F:\tmp\rcx-kds2`) · **Runtime candidato:** `ee312f1` (filho direto de prod `9a71988`; 7 arquivos, +219/−29; schema 57 inalterado) · **Modo:** caracterização read-only → RED → fix de projeção/ação → GREEN → recon read-only de prod → browser staging · **Prod:** intocada (0 mutações, 0 deploy) · **Veredito:** §17.

Nenhum nome/telefone de cliente neste documento; registros só por número interno (`#` venda, `ER-` encomenda).

## 1. Baseline de produção (read-only, 18:20:34Z)

| Campo | Valor |
|---|---|
| Container `casaroxa-app-1` | `casa-roxa-gestao:release-20260908-kds01-9a71988`, restarts 0, started 17:49:11Z |
| `/app/COMMIT` | `commit=9a71988 lock_sha256=08bde82c…d275 build_date=2026-09-08T17:04:33Z` |
| Migrations | 57 aplicadas (última `20260903140000_data057_casa_churrasco_subcategory`), pending 0 |
| Mutações desde o swap 17:49:10Z | `Sale.updatedAt` 0 · `OrderRequest.updatedAt` 0 |
| KDS 24 h (H2A) | 0 registros (sem tráfego hoje: 0 vendas / 0 encomendas de 08/09) |
| `/hoje` hoje (regra atual) | ativos 0 · atrasados 0 · concluídos-hoje 0 · **revisão 4** (3 R2 `OR PRONTA + Sale CONCLUIDA` + 1 `CANCEL_MISMATCH`, todas vinculadas — doc 135) |

Tudo o que segue foi lido; nada foi escrito em prod.

## 2. Três eixos — econômico × operacional (venda pura) × operacional (vinculada)

| Eixo | Campo persistido | Valores | Efeitos / escritor |
|---|---|---|---|
| ECONÔMICO | `Sale.status` | ABERTA · CONCLUIDA · CANCELADA | CONCLUIDA = `concludeSaleCore` (SAIDA de estoque, EARN de fidelidade, `closedAt`/`closedById`). Escritores: PDV checkout, `completeSaleManually` (atendimento), webhook Asaas (PAY-10), `OrderRequest → ENTREGUE` (DATA-018), `setSaleProgress(ENTREGUE)` em venda pura (F1.1). |
| OPERACIONAL — venda pura | `Sale.progress` | NOVO · CONFIRMADO · PREPARANDO · PRONTO · SAIU_ENTREGA · ENTREGUE | `setSaleProgress` (KDS, orquestrador em venda pura). ENTREGUE é o único terminal; em CONCLUIDA só alinha o progress (efeitos 0). |
| OPERACIONAL — vinculada | `OrderRequest.status` | PENDENTE · APROVADA · EM_PRODUCAO · PRONTA · ENTREGUE · CANCELADA · RECUSADA | `approveOrderRequest`/`setOrderRequestStatus` (encomendas, orquestrador). ENTREGUE conclui a Sale vinculada (DATA-018). A Sale vinculada NÃO é fonte (`Sale.progress` = tracking secundário; guard F1.2 nega `setSaleProgress(ENTREGUE)`). |

**Prova de que os eixos são independentes (prod, doc 137 §1, inalterada):** `#104` (site, PIX RECEIVED → CONCLUIDA pelo webhook no mesmo segundo, `progress=NOVO`, `closedById` nulo, `progressUpdatedAt` nulo) e `#37` (CONCLUIDA 14:26, ENTREGUE pelo KDS 15:53). Conclusão econômica **não** é entrega. O read model `deriveOperationalStatus` (prod `9a71988`) ainda fazia `Sale pura CONCLUIDA → ok("ENTREGUE")` para qualquer `progress` — este é o **root cause do UX-KDS-02**.

## 3. Venda pura por origem — o que os dados persistidos permitem afirmar

Recon all-time (prod, read-only): vendas puras `CONCLUIDA` com `progress ≠ ENTREGUE` e `openedInPdv=false` = **29**.

| Classe (só dados persistidos) | progress | n | Fulfillment |
|---|---|---|---|
| `SITE_ONLINE_PAID` (OnlinePayment RECEIVED/CONFIRMED) | NOVO | 1 (`#104`) | **PENDÊNCIA CONHECIDA** — concluída pelo webhook antes de qualquer trabalho |
| `MANUAL_SITE` (site, sem pagamento online, concluída por operador) | NOVO | 1 (`#137`) | AMBÍGUO |
| `MANUAL_WHATSAPP` | CONFIRMADO 13 · NOVO 5 | 18 | AMBÍGUO |
| `MANUAL_LOJA` (balcão sem PDV) | CONFIRMADO 1 · NOVO 8 | 9 | AMBÍGUO |
| `PDV` (`openedInPdv=true`) | qualquer | (excluídas: 0/80 jamais avançaram etapa; mediana 41 s até concluir) | **TERMINAL por construção** |

Critérios **rejeitados** como heurística de fulfillment (GO §7): idade, `closedById`, texto/notes, operador, hora do dia, `requiresKitchen` (é horário de cozinha, não entrega). Nenhum deles entrou no código.

## 4. SITE (pedido imediato, pago online)

`public-order.service` rejeita item `requiresKitchen` no pedido imediato → o pedido SITE imediato é pronta-entrega (empório/congelados) **mas ainda exige separação e entrega/retirada**. O webhook (`payment.service → concludeSaleCore`) conclui a venda **antes** desse trabalho (PAY-10). Portanto `SITE + OnlinePayment ∈ {RECEIVED, CONFIRMED} + progress ≠ ENTREGUE` é pendência **conhecida**, não ambígua: status operacional = `progress` (RECEBIDO/…), consistência OK, capabilities normais. Ao registrar a entrega (`progress=ENTREGUE`, KDS "Entregue" ou orquestrador COMPLETE) vira terminal — como `#37` fez em prod.

## 5. PDV (`openedInPdv=true`)

Só o `PdvClient` escreve `openedInPdv=true`; o checkout do PDV é pagamento + entrega no ato (venda de balcão); `progress` nunca é usado (0/80). **CONCLUIDA no PDV = terminal operacional**, com qualquer `progress`. Já fora do KDS pelo H2A; agora também "Concluído" no `/hoje`.

## 6. Ambiguidade manual (WhatsApp / LOJA sem PDV / site concluído por operador)

`completeSaleManually` conclui a venda (status, `closedById`) **sem** registrar se a entrega já ocorreu. Com `progress` pendente e sem pagamento online, os dados persistidos **não distinguem** "concluí no atendimento depois de entregar" de "concluí antes, ainda vou preparar/entregar" (evidência: os 13 pedidos WhatsApp criados já `CONFIRMADO`, `progressUpdatedAt` nulo, writer não-KDS — doc 137 §8). Decisão (GO §8): **nem ENTREGUE nem ativo** → **REVISÃO** pelo mecanismo existente (`consistency=DIVERGENT`, novo kind `SALE_CONCLUDED_FULFILLMENT_UNRECORDED`, `reviewRequired=true`, `autoRepair=false`), capabilities `[]`, orquestrador nega, **nenhuma mutação automática**. Mensagem humana: *"A venda foi concluída no atendimento, mas a entrega não foi registrada. Se o pedido já foi entregue, registre a entrega na Cozinha; caso contrário, o preparo/entrega continua pendente. Nenhuma ação automática."*

**Resolução pela superfície existente:** o KDS continua mostrando essas vendas (H2A) com a etapa seguinte; "Entregue" no KDS = `setSaleProgress(ENTREGUE)` em venda CONCLUIDA = só alinha o `progress` (estoque/fidelidade delta 0, F1.1) → o registro sai da revisão para concluído. É o único caminho de resolução e já existia.

**Resolvível sem schema? NÃO** para a *distinção* (a ambiguidade é real — §13). **Classificável sem schema? SIM** (revisão), que é o que este slice implementa.

## 7. Vinculada — a fonte é a encomenda (inalterado)

`OrderRequest.status` continua sendo o eixo operacional; `Sale.progress` da vinculada é tracking secundário (não invariante de igualdade); A07 (`OR ENTREGUE + Sale CONCLUIDA/NOVO`) = ENTREGUE OK; R2 (`OR PRONTA + Sale CONCLUIDA`) = DIVERGENT `SALE_CONCLUDED_ORDER_OPEN`, revisão, `[]`; `CANCEL_MISMATCH` idem; bridge B3.1 (`OR PRONTA + Sale SAIU_ENTREGA`) = EM_ENTREGA OK. **Nenhum branch de vinculada foi alterado** (`operational-order.ts` diff = só o branch de venda pura + `StatusInput`).

## 8. UX-KDS-02b — o desencontro de ação no KDS (prod `9a71988`)

| Antes (`9a71988`) | Problema |
|---|---|
| Card de venda vinculada colocado na coluna pela `Sale.progress` (normalmente NOVO) | A encomenda pode estar EM_PRODUCAO/PRONTA — coluna errada; a cozinha não vê o estado real |
| Único botão: `setSaleProgressAction(next)` | "Entregue" (SAIU_ENTREGA→ENTREGUE) em vinculada é **sempre negado** pelo guard F1.2 ("Esta venda pertence a uma encomenda…") — botão que nunca funciona; as etapas intermediárias mexiam só no tracking secundário, não na encomenda |
| Sem noção de revisão | Registros divergentes recebiam botões normais |

Matriz de ações do KDS (após `ee312f1`):

| Card | Coluna | Botão | Executor | Sempre aceito pelo servidor? |
|---|---|---|---|---|
| Venda pura ABERTA/CONCLUIDA-paga-online, progress NOVO/CONFIRMADO/PREPARANDO/PRONTO/SAIU_ENTREGA | = `progress` | Confirmar / Iniciar produção / Marcar pronto / Saiu pra entrega / Entregue | `setSaleProgressAction` (inalterado) | sim (F1.1: ENTREGUE conclui; em CONCLUIDA alinha) |
| Venda pura CONCLUIDA manual (ambígua) | = `progress` | idem + nota "⚠ Em revisão — sem ação automática" | `setSaleProgressAction` | sim (é a resolução) |
| Vinculada OR PENDENTE / APROVADA / EM_PRODUCAO | NOVO / CONFIRMADO / PREPARANDO | Confirmar / Iniciar produção / Marcar pronto (capability canônica) + badge "📦 Encomenda" | `advanceOperationalOrderAction({canonicalId:"orderRequest:<id>", action})` | sim (orquestrador, DB-current) |
| Vinculada OR PRONTA retirada | PRONTO | Entregar (COMPLETE → OR ENTREGUE → `concludeSaleCore`, DATA-018) | orquestrador | sim |
| Vinculada OR PRONTA entrega | PRONTO | Saiu para entrega (START_DELIVERY, bridge B3.1) | orquestrador | sim |
| Vinculada OR PRONTA + Sale SAIU_ENTREGA | SAIU_ENTREGA | Entregar (COMPLETE) | orquestrador | sim |
| Vinculada DIVERGENT (R2 na janela) | pela encomenda | **nenhum** + nota de revisão | — | n/a |
| Vinculada com OR terminal | — (não renderizada; já excluída por H2A) | — | — | — |

Elegibilidade (`getKdsOrders`, H2A) **inalterada**; o `select` ganhou `openedInPdv` e `orderRequest {id,status,deliveryMode}`.

## 9. Semântica candidata implementada (`deriveOperationalStatus`, venda pura)

```
CONCLUIDA:
  progress = ENTREGUE           → ENTREGUE · OK        (entrega registrada)
  openedInPdv = true            → ENTREGUE · OK        (PDV: entrega no ato)
  concludedByPayment = true     → PROGRESS_MAP[progress] · OK   (pago online: pendência conhecida)
  senão                         → PROGRESS_MAP[progress] · DIVERGENT SALE_CONCLUDED_FULFILLMENT_UNRECORDED
ABERTA / CANCELADA / vinculadas → inalterado (DATA-031 ABERTA×ENTREGUE segue DIVERGENT)
```

`StatusInput` ganhou `openedInPdv?` e `concludedByPayment?` — **omitidos = false** (nenhum chamador conclui por omissão). Alimentados por: `mapStandaloneSale`/`mapOrderRequest` (`operational-order.service.ts`, selects já traziam `openedInPdv` e `onlinePayment.status`), `assertNotDivergent` (orquestrador, para `sale:` e para a Sale da `orderRequest:`), `projectKdsRow` (`src/domain/kds.ts`).

## 10. Capabilities

`deriveCapabilities` **não mudou**: terminal → `[]`; DIVERGENT → `[]` + `blockedByDivergence`; demais por status/kind/deliveryMode. Consequências: SITE pago pendente → capabilities normais (CONFIRM…); manual ambígua → `[]` (não há COMPLETE "porque deixou de ser Concluído" — GO §11); PDV → terminal `[]`; vinculada → como antes. O KDS de venda pura usa a etapa seguinte do `progress` (contrato pré-existente), não `deriveCapabilities`; o KDS de vinculada usa `deriveCapabilities(kind=orderRequest)`.

## 11. Autoridade do servidor (R-b preservado)

Capabilities/botões são advisory. `advanceOperationalOrder` reavalia DB-current em `assertNotDivergent` **com a mesma projeção** (`openedInPdv`/`concludedByPayment`) → manual ambígua fabricada (START_PRODUCTION/MARK_READY/COMPLETE, ADMIN e OPERADOR) = **DENY**, DB inalterado (teste §14). R2/CANCEL_MISMATCH continuam DENY (`opord-divergence-deny` 6/6 verde). `setSaleProgressAction` (KDS venda pura) mantém seus guards (cancelada, vinculada, quitação em ENTREGUE). Nenhuma primitive de lifecycle/pagamento foi tocada: `concludeSaleCore` delta 0, `completeSaleManually` delta 0, `payment.service` delta 0, `setSaleProgress`/`setOrderRequestStatus` delta 0.

## 12. `/hoje` — buckets por classe (um registro, um bucket)

| Classe | Antes (`9a71988`) | Candidato (`ee312f1`) |
|---|---|---|
| PDV CONCLUIDA (qualquer progress) | concluído | concluído |
| SITE pago online CONCLUIDA + progress pendente | concluído | **ativo** (hoje/atrasado) com ações |
| SITE/qualquer CONCLUIDA + progress ENTREGUE | concluído | concluído |
| Manual (WhatsApp/LOJA/site-operador) CONCLUIDA + progress pendente | concluído | **revisão** (sem ação) |
| Venda pura ABERTA | ativo | ativo |
| Venda pura ABERTA × ENTREGUE (DATA-031 histórico) | revisão | revisão |
| Vinculada canônica (OR fonte) | ativo/concluído | idem |
| Vinculada divergente (R2, cancel mismatch) | revisão | revisão |

`listToday` inalterado no bucketing (`DIVERGENT → review; terminal → completedTodayCount se hoje; else fila`); contagens derivadas do mesmo conjunto; teste "um id, um bucket" §14.

## 13. Decisão de schema e desenho do atributo futuro (não implementado)

**Implementado sem schema (GO §17):** online pago → pendência conhecida; manual → revisão; PDV → terminal; vinculada → encomenda. **Não resolvível sem schema:** *distinguir* na conclusão manual "já entregue" de "ainda pendente" — o dado não existe (§6). Nenhum STOP necessário: o slice entrega classificação + revisão + resolução pelo KDS; a distinção fica para F2.

**Atributo explícito proposto (conceitual, sem migration, sem código):**

| Aspecto | Proposta |
|---|---|
| Campo | `Sale.fulfilledAt DateTime?` + `Sale.fulfilledById String?` (alternativa: `fulfillmentStatus` enum PENDING/HANDED_OFF; `fulfilledAt` é mais simples e comprovável) |
| Semântica | "o item saiu das mãos da casa" (entrega/retirada registrada). Independente de `status` (dinheiro) e de `progress` (etapas de cozinha) |
| Escritores | PDV checkout → `fulfilledAt = closedAt` (mesma tx); `setSaleProgress(ENTREGUE)` → `fulfilledAt = now` (mesma tx); `OrderRequest → ENTREGUE` → `fulfilledAt` na Sale vinculada (dentro do caminho DATA-018); `completeSaleManually` → **pergunta explícita** "já foi entregue?" (sim → `fulfilledAt = now`; não → null = pendente); webhook → nunca |
| Transição | null → set, uma vez, monotônica; nunca limpa (reopen não aprovado); server-side apenas (orquestrador/primitives), cliente nunca escreve |
| Autoridade | `deriveOperationalStatus`: `fulfilledAt ≠ null` ⇒ ENTREGUE OK independentemente de `progress`; `fulfilledAt = null ∧ CONCLUIDA` ⇒ pendente conhecido (sem revisão); KDS: elegível ⇔ `fulfilledAt = null` (substitui `progress ≠ ENTREGUE`) |
| Interação com `progress` | `progress=ENTREGUE ⇒ fulfilledAt set` (mesma tx). Conversa: `fulfilledAt set ∧ progress ≠ ENTREGUE` é permitido (PDV, manual "já entregue") |
| Backfill | nenhum automático: histórico fica null → continuaria em revisão até resolução humana; opcional: lista de revisão única (os 29 de §3) com decisão por registro, auditável |
| Migration | aditiva, 2 colunas nullable, sem índice obrigatório (eventualmente índice parcial `WHERE fulfilledAt IS NULL` para o KDS); rollback = app antiga ignora as colunas |

## 14. Testes (staging Postgres 5544, banco limpo por prefixo)

**RED (runtime do pai `e3d42e1`/`9a71988`, mesmos testes):** domain `operational-order.test.ts` + `kds.test.ts`: **3 failed / 35 passed (38)** — falham exatamente "SITE pago CONCLUIDA+NOVO → RECEBIDO OK", "manual CONCLUIDA+pendente → DIVERGENT" e "kds manual ambígua"; integração `ux-kds-02-fulfillment-semantics.test.ts`: **8 failed / 3 passed (11)** — SITE pago fica `none` em vez de `today`, manual fica `none` em vez de `review`, vinculada projetada como `column:NOVO, linked:false`, `nextProgress` `'ENTREGUE'` em vinculada, etc.

**GREEN (`ee312f1`):** domain 38/38; integração nova 11/11:

| # | Caso (GO §22/§23) | Resultado |
|---|---|---|
| 1 | PDV CONCLUIDA+NOVO → concluído; SITE pago ENTREGUE → concluído; manual ENTREGUE → concluído (`completedTodayCount` +3) | ✔ |
| 2 | SITE pago CONCLUIDA+NOVO → hoje, RECEBIDO, OK, CONFIRM; CONFIRM aceito pelo orquestrador | ✔ |
| 3 | manual WhatsApp/LOJA CONCLUIDA+pendente → revisão, kind novo, `[]`, `blockedByDivergence`; START_PRODUCTION/MARK_READY/COMPLETE fabricados ×3 ADMIN/OPERADOR → DENY; snapshot DB/estoque/fidelidade igual; detalhe DIVERGENT | ✔ |
| 4 | resolução: KDS "Entregue" (`setSaleProgressAction`) em CONCLUIDA manual → progress ENTREGUE, status igual, estoque delta 0 → sai da revisão | ✔ |
| 5 | vinculadas: OR ENTREGUE+CONCLUIDA/NOVO → concluído (A07); R2 → revisão `SALE_CONCLUDED_ORDER_OPEN`, `[]` | ✔ |
| 6 | um id, um bucket (today/overdue/review) | ✔ |
| 7 | OR EM_PRODUCAO + Sale NOVO → KDS coluna PREPARANDO/MARK_READY (não NOVO); CONFIRM fabricado → DENY, OR inalterada; MARK_READY → PRONTA; PRONTO/COMPLETE; COMPLETE → OR ENTREGUE, Sale CONCLUIDA `closedById`=ator; some do KDS | ✔ |
| 8 | DELIVERY PRONTA → PRONTO/START_DELIVERY → Sale SAIU_ENTREGA + OR PRONTA → SAIU_ENTREGA/COMPLETE → ENTREGUE | ✔ |
| 9 | caminho antigo `setSaleProgress(ENTREGUE)` em vinculada → DENY (guard F1.2); projeção nunca oferece (`nextProgress=null`) | ✔ |
| 10 | propriedade: toda ação oferecida (APROVADA/EM_PRODUCAO/PRONTA) é aceita pelo orquestrador | ✔ |
| 11 | vinculada divergente (R2) no KDS: coluna pela encomenda, sem ação; COMPLETE fabricado → DENY | ✔ |

Nota: `START_PRODUCTION` em OR já `EM_PRODUCAO` é no-op idempotente da primitive (não é "sucesso fabricado"); o teste usa `CONFIRM` (aprovar já aprovada) como fabricada inválida.

**Fixtures pré-existentes que codificavam a regra antiga (atualizadas, 4):** `f1-0-standalone-complete` (assert `CONCLUIDA×NOVO → ENTREGUE OK` → agora DIVERGENT; PDV → OK), `hoje` (venda concluída do contador vira PDV), `operational-order` e `pedidos-agenda` (detalhe terminal usa `progress=ENTREGUE`). Nenhuma assertiva de lifecycle/pagamento alterada.

**Regressões alvo (22 arquivos, 188 testes) — verde após as 4 atualizações:** UX-KDS-01 (`ux-kds-01-projection` 8/8, elegibilidade inalterada), R-b (`opord-divergence-deny` 6/6, `opord-orchestrator-authz`), DATA-031/F1.1 (`f1-0`, `f1-1-terminal-completion`, `f1-1-ux-projection`), DATA-032 (`f1-2-data-032-completion-boundary`), DATA-018, PAY-10 (`pay-10-late-payment`, `data-013-late-payment`), R1 (`uxmsg-r1-*`), DATA-019 (`cancel-loyalty`, `invariants`), OperationalOrder (`operational-order`), B3.1 (`b31-delivery-bridge`), `/hoje` (`hoje`), `/pedidos`/`/agenda` (`pedidos-agenda`), RBAC (`uxrbac-01/02`), `rc-ea-read-compat`.

**Suítes:** unit **13 arq / 123** · components **8 / 46** · security **22 / 189** · integração completa run #1 49/50 · 347/348 (única falha = flake conhecido `rc-submission-idempotency › mixed cart future`, contagem global, OPS/TEST-02) → **run #2 50/50 · 348/348 limpo, sem waiver** · `tsc` 0 · `lint` 0 · `npm audit` 0 (prod e full). `data-019 #16` (outbox worker) falhou 1× no targeted (ordem) e passou isolado e nos dois full runs.

## 15. Browser (staging, dev server do worktree `rcx-kds2` na porta 3100, sessão por JWT local — sem senha; fixtures `uxkds2b-` criadas e removidas)

Desktop 1280×720 — `/hoje` antes das ações: Aguardando 1 · Em produção 2 · Prontos 1 · Em entrega 0 · Atrasados 0 · **Concluídos 1** (PDV `#9000`) · **Revisão 2** (`#8999` WhatsApp CONCLUIDA/CONFIRMADO, `#9004` LOJA CONCLUIDA/SAIU_ENTREGA — sem botão); ativos: `#8998` SITE pago CONCLUIDA/NOVO → "Recebido · Pago · **Confirmar**"; `ER-4894` retirada EM_PRODUCAO → "Marcar pronto"; `ER-4895` entrega PRONTA → "Saiu para entrega"; `#9001` ABERTA/PREPARANDO → "Marcar pronto". Detalhe de `#8999` mostra a mensagem do kind novo e "Há uma inconsistência entre os registros — resolva no atendimento antes de avançar", sem ações.

`/cozinha` desktop: `#8998` Recebido/Confirmar · `#8999` Confirmado + "⚠ Em revisão — sem ação automática" + Iniciar produção · **`#9002` (Sale NOVO, OR EM_PRODUCAO) em Preparando com badge 📦 Encomenda e "Marcar pronto"** (coluna pela encomenda, não pela Sale) · `#9001` Preparando · **`#9003` (OR PRONTA entrega) em Pronto com "Saiu para entrega"** · `#9004` Em entrega + nota de revisão + "Entregue".

Fluxo clicado (Browser pane, console 0 erros): `#9002` Marcar pronto → Pronto/"Entregar" → Entregar → some; DB `ER-4894 ENTREGUE`, `#9002 CONCLUIDA/NOVO closedBy=admin` (DATA-018). `#9003` Saiu para entrega → Em entrega/"Entregar" (DB `OR PRONTA + Sale SAIU_ENTREGA`, bridge B3.1) → Entregar → some; DB `ER-4895 ENTREGUE`, `#9003 CONCLUIDA/SAIU_ENTREGA closedBy=admin`. `#9004` Entregue → `CONCLUIDA/ENTREGUE`, estoque 0 / fidelidade 0 (alinhamento) → some. `/hoje` depois: 1 · 1 · 0 · 0 · 0 · **Concluídos 4** · **Revisão 1** (`#8999`). Nenhum botão previsivelmente falho; nenhum `window.alert`.

Mobile 375×812 (emulação): `/hoje` e `/cozinha` renderizam colunas empilhadas, botões full-width, `scrollWidth = innerWidth = 375` (sem scroll horizontal). Limpeza: 7 vendas + 2 encomendas removidas; token destruído.

## 16. Projeção read-only de produção — `/hoje` antes × candidato (janela real do `listToday`: dia SP 08/09 + 14 dias de atrasados; 18:21Z)

Vendas puras na janela = 59 (todas em dias anteriores → bucket "atrasado" se ativas):

| Classe · status/progress | n | Antes | Candidato |
|---|---|---|---|
| PDV · CONCLUIDA/NOVO | 36 | none (terminal, dia anterior) | none |
| PDV · CONCLUIDA/ENTREGUE | 1 | none | none |
| MANUAL_LOJA · CONCLUIDA/ENTREGUE | 1 | none | none |
| **SITE_ONLINE_PAID · CONCLUIDA/NOVO** (`#104`, 25/08 23:20 SP, RECEIVED, `closedById` nulo, `progressUpdatedAt` nulo) | 1 | none | **ativo (atrasado)** |
| **MANUAL_WHATSAPP · CONCLUIDA/CONFIRMADO** | 13 | none | **revisão** |
| **MANUAL_WHATSAPP · CONCLUIDA/NOVO** | 5 | none | **revisão** |
| **MANUAL_LOJA · CONCLUIDA/NOVO** (`#159`, 03/09) | 1 | none | **revisão** |
| **MANUAL_SITE · CONCLUIDA/NOVO** (`#137`, 30/08, 1 SalePayment, concluída por operador) | 1 | none | **revisão** |

Encomendas na janela (inalteradas entre regras): OR ENTREGUE + Sale CONCLUIDA 3 (terminal), OR PRONTA + Sale CONCLUIDA 3 (R2 → revisão, já hoje), OR EM_PRODUCAO + Sale CANCELADA 1 (cancel mismatch → revisão, já hoje).

**Totais `/hoje` hoje:** antes = ativos 0 · revisão 4 · concluídos-hoje 0 → candidato = **ativos 1 (atrasado, `#104`) · revisão 24 · concluídos-hoje 0**. Transições: `none→review` 20 (WhatsApp 18, LOJA 1, site-operador 1; dias 30/08 1 · 03/09 1 · 05/09 4 · 06/09 14; todas com `closedById` presente, 19/20 com SalePayment, 0/20 com `progressUpdatedAt`) · `none→active` 1 · `completed→active` 0 · `completed→review` 0 · `active→completed` 0 (nada que hoje conta como ativo passa a concluído). Nenhum registro em dois buckets. Nenhuma ação automática; os 20 saem da revisão quando a cozinha registrar "Entregue" (efeito econômico 0) — ou ficam como diagnóstico até a decisão do §13.

## 17. Achados, deltas e veredito

| Item | Estado |
|---|---|
| UX-KDS-02 root cause | `deriveOperationalStatus`: venda pura `CONCLUIDA → ENTREGUE OK` para qualquer `progress` |
| UX-KDS-02 fix | terminal só com `progress=ENTREGUE` ou `openedInPdv`; pago online pendente → ativo; manual pendente → revisão `SALE_CONCLUDED_FULFILLMENT_UNRECORDED`; vinculada inalterada |
| UX-KDS-02b root cause | KDS colocava vinculadas pela `Sale.progress` e oferecia `setSaleProgress(ENTREGUE)` sempre negado (guard F1.2) |
| UX-KDS-02b fix | `src/domain/kds.ts` + `/api/admin/kds` + `KdsBoard`: vinculada → coluna/ação do OperationalOrder via `advanceOperationalOrderAction`; venda pura inalterada; revisão sem ação |
| Arquivos runtime (`ee312f1`) | `src/domain/operational-order.ts` (+26/−1), `src/server/services/operational-order.service.ts` (+5), `…/operational-order-orchestrator.service.ts` (+23/−4), `src/server/services/sales.service.ts` (+3, select), `src/app/api/admin/kds/route.ts` (+37/−5), `src/components/kds/KdsBoard.tsx` (+66/−19), `src/domain/kds.ts` (novo, 88) |
| Deltas | `concludeSaleCore` 0 · `completeSaleManually` 0 · pagamento 0 · `setSaleProgress`/`setOrderRequestStatus` 0 · schema 0 · migration 0 · dados 0 · deps 0 (lock `08bde82c…`) |
| Fora de escopo (intocados) | DATA-033, PAY-12, `reopenSale`, F2 amplo, atributo de fulfillment (§13 só desenho) |
| R2 / A07 | revisão `[]` sem reparo / ENTREGUE OK canônico (testado) |
| Regra de ambiguidade | sem heurística por idade/operador/texto/hora; sem auto-mutação; sem capability por ambiguidade |

**UX-KDS-02 = FIXED IN STAGING / READY FOR RC** · **UX-KDS-02b = FIXED IN STAGING / READY FOR RC** (runtime `ee312f1` sobre prod `9a71988`; schema required = **NÃO** para este slice; **YES** para a distinção manual — F2, §13). **RC recomendado:** deploy curto de `ee312f1` sobre `9a71988` (swap de imagem, 0 migrations, runbook doc 139), com aviso ao Bruno de que `/hoje` passará a listar **24 em revisão** (20 manuais recentes + 4 já existentes) e **1 atrasado** (`#104`, site pago 25/08 sem entrega registrada) até a cozinha registrar as entregas. **Próximo passo:** GO de RC build (identidade + EtherHiding + doc 141) → GO de deploy. **PARAR. Não deployar.**

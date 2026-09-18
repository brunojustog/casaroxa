# CASA ROXA · COMMERCE UX RC1 — SLICE 0.1

**Lead-time contract + cupom estrutural na encomenda agendada**

**Data:** 2026-09-18 · **Branch:** `slice0-a` (base: Slice 0 `064de7e` + Slice A `2645122`)
**Produção:** INTOCADA — nenhum deploy, nenhuma escrita, nenhuma migration aplicada em prod.
**Staging:** migration aplicada e validada ponta a ponta (`dev-staging` :3100 / Postgres 5544).

---

## 1. P2 — contrato do lead-time

### O que estava errado depois do Slice 0

O Slice 0 trocou "0h de antecedência" por "pelo menos 1 hora". Isso corrigiu o número feio
mas criou um problema pior: **anunciar ao cliente uma restrição que o servidor não aplica**.

São dois campos diferentes e independentes:

| Campo | Valor em prod | O que governa | Onde aparece |
|---|---|---|---|
| `Settings.orderLeadTimeHours` | **0** | antecedência mínima da encomenda livre (`/encomenda`) — validada em `createPublicOrderRequest` | a frase de antecedência |
| `Settings.kitchenCutoffHours` | **1** | corte do slot de cozinha no agendamento | os próprios horários oferecidos |

Com `orderLeadTimeHours = 0` **não há restrição nenhuma** nesse fluxo: `createPublicOrderRequest`
exige `requestedFor >= now + 0h`. Dizer "pelo menos 1 hora" seria copy inventada.

### Regra implementada (`src/domain/lead-time.ts`)

```
orderLeadTimeHours > 0  → "Pedido com pelo menos X hora(s) de antecedência."
orderLeadTimeHours <= 0 → NÃO renderiza copy de antecedência (nem "0h", nem "1 hora")
```

Aplicada nos dois lugares: cabeçalho de `/encomenda` e hint do campo de data.
Nada de configuração de produção foi alterado. O cutoff da cozinha continua governado
pela sua própria regra e comunicado pelos slots disponíveis.

### Testes (§2 do GO)

`src/domain/lead-time.test.ts` (6) — 0 → sem copy · 1 → "1 hora" · 2 → "2 horas" ·
48 → "48 horas" · null/NaN/negativo → sem copy · nunca renderiza "0h" em nenhuma entrada.
`tests/components/encomenda-client.test.tsx` (8) — com `leadHours=0` a tela não tem
**nenhuma** menção a antecedência; 1, 2 e 48 rendem a frase certa.

**P2 = FIXED.**

---

## 2. P3 — censo do domínio de cupom (§4 do GO)

### Modelo

`Coupon` — `code` (UNIQUE, maiúsculo), `type` (`PERCENT|FIXED`), `value`, `maxUses` (nullable
= ilimitado), `usedCount` (contador), `minOrderAmount`, `validFrom`/`validUntil`, `active`.
**Não existe** `CouponClaim`/`CouponUsage`: o "uso" é o contador `usedCount` + a relação
`Sale.couponId`. Cupom com venda não pode ser apagado (`deleteCoupon` conta `Sale`).

`Sale` — `couponId` (FK), `couponCode` (snapshot), `couponDiscount` (Decimal). São os
**fatos**: `computeBasePayable = totalRevenue − couponDiscount` (`src/domain/payable.ts`,
DATA-034) — ou seja, o cupom entra no que o cliente deve exatamente uma vez, pela Sale.

### Call graph (antes deste slice)

```
CHECKOUT IMEDIATO (pronta entrega)
  CheckoutClient
    → validateCouponAction ............... preview, não persiste (server action)
    → POST /api/public/order {couponCode}
        → createPublicOrder
            └─ prisma.$transaction
                 ├─ cria Sale + SaleItems
                 ├─ applyCouponInTransaction(tx, code, couponBase)   ← DATA-005
                 │    · revalida tudo (active/janela/maxUses/minOrder)
                 │    · claim ATÔMICO: updateMany WHERE usedCount < maxUses
                 │      (count 0 ⇒ BusinessError "limite de usos")
                 │    · calcula o desconto no servidor
                 ├─ attributeSaleToCampaign(tx, saleId, couponId)
                 └─ grava couponId/couponCode/couponDiscount na Sale
           couponBase = Σ itens SEM a taxa de entrega

CHECKOUT AGENDADO (item de cozinha) — antes
  CheckoutClient
    → POST /api/public/order-request {..., SEM cupom}      ← o furo (P3)
        → createPublicOrderRequest → OrderRequest PENDENTE
  /encomendas → approveOrderRequest
      └─ prisma.$transaction
           ├─ claim atômico PENDENTE→APROVADA (DATA-003)
           ├─ cria Sale + SaleItems (snapshots de preço e custo)
           └─ vincula saleId
         (nenhuma menção a cupom em lugar nenhum)
```

Idempotências existentes: `OrderRequest.submissionId` UNIQUE (replay da submissão pública);
`DATA-003` (claim da aprovação); `DATA-005` (claim do cupom).
Cancelamento/recusa: `rejectOrderRequest` (claim PENDENTE→RECUSADA) e
`setOrderRequestStatus(CANCELADA)` — **nenhum deles mexia em cupom** (não havia o que soltar).

---

## 3. Semântica escolhida (§6) — **B, provada contra o código**

```
B. persistir a INTENÇÃO na criação da encomenda
   e validar + consumir ATOMICAMENTE na aprovação
```

Por que não A (validar/consumir na criação):

- consumir `usedCount` numa `OrderRequest` que ainda pode ser **recusada ou abandonada**
  prenderia um cupom de uso único sem que nenhuma venda exista;
- **não existe release**: nada no código decrementa `usedCount` (nem `rejectOrderRequest`,
  nem `setOrderRequestStatus(CANCELADA)`, nem o cancelamento de Sale). Adotar A exigiria
  inventar um contador reverso — mais superfície e mais risco do que o problema original;
- `Coupon.usedCount` é semanticamente "quantas **vendas** usaram": `deleteCoupon` conta
  `Sale`, e a atribuição de campanha (`attributeSaleToCampaign`) acontece na criação da Sale.
  Consumir sem Sale quebraria essa leitura.

Por que B encaixa: a aprovação **já é** a transação que cria a Sale e já tem claim atômico
(DATA-003). Basta chamar ali a mesma primitiva do fluxo imediato. Nenhuma segunda
implementação de DATA-005 foi criada — é literalmente a mesma função.

C (outro modelo) foi descartado: não há `CouponClaim`, então não existe estrutura de reserva
para reusar; criar uma seria um slice próprio, com regra de expiração de reserva.

---

## 4. Modelo estrutural mínimo (§8)

**Uma coluna, nullable, sem FK:**

```prisma
model OrderRequest {
  /// Cupom que o cliente informou ao montar a encomenda — INTENÇÃO, não uso.
  requestedCouponCode String?
}
```

Respondendo às perguntas do GO:

- **`couponId` vale antes da aprovação?** Não. Entre o pedido e a confirmação o cupom pode ser
  desativado, ter o código trocado ou ser apagado. Uma FK criaria um vínculo que trava
  `deleteCoupon` (que só olha `Sale`) e poderia bloquear a operação por um pedido que talvez
  nem seja aprovado. A resolução por **código** na aprovação é a autoridade.
- **Snapshot histórico do código?** É exatamente o que a coluna guarda — e continua legível
  mesmo que o cupom deixe de existir.
- **Persistir desconto antes de validar?** **Não.** Seria uma segunda fonte de verdade,
  desatualizada por construção (o valor dos itens e as regras do cupom podem mudar até a
  aprovação). O desconto nasce no servidor na aprovação e vive na Sale.
- **E se o cupom mudar/expirar até a aprovação?** É o caso tratado no §6 abaixo: a aprovação
  falha e o operador decide — nunca um preço diferente em silêncio.

Fonte de verdade: **intenção** = `OrderRequest.requestedCouponCode`; **fatos** =
`Sale.couponId/couponCode/couponDiscount`. Sem duplicação.

### Migration

`prisma/migrations/20260918140000_order_request_requested_coupon/migration.sql`

```sql
ALTER TABLE "OrderRequest" ADD COLUMN "requestedCouponCode" TEXT;
```

Aditiva · nullable · sem FK · sem índice (não há consulta por cupom na encomenda; o
relatório de uso sai por `Sale`) · **sem backfill** (§15: nenhuma encomenda histórica ganha
intenção inferida de `notes`, totais ou cliente — incluindo a ER-22814 de staging, que
continua com a marca antiga só na observação, como registro da mitigação).
**Rollback:** a coluna é inerte para o runtime anterior (que a ignora); reverter é swap de
imagem, sem DROP obrigatório.
**Custo medido em staging:** `prisma migrate deploy` 2.173 s de relógio (inclui o CLI);
o DDL em si, medido com `\timing` no psql: **7,5 ms** (ADD COLUMN sem reescrita de tabela).

---

## 5. Fluxo depois do slice

```
CHECKOUT AGENDADO — depois
  CheckoutClient
    → validateCouponAction ............ preview (mesma de sempre)
    → POST /api/public/order-request {..., couponCode}      ← campo estruturado
        → createPublicOrderRequest
             ├─ valida o código SEM consumir (validateCouponForOrder) —
             │  só pra não aceitar cupom que já nasce morto; base = itens sem a taxa
             └─ grava requestedCouponCode (MAIÚSCULO), notes segue só do cliente

  /encomendas → approveOrderRequest
      └─ prisma.$transaction (a MESMA que cria a Sale)
           ├─ claim atômico PENDENTE→APROVADA (DATA-003)
           ├─ cria Sale + SaleItems, soma couponBase = Σ itens SEM taxa de entrega
           ├─ se requestedCouponCode && !ignoreCoupon:
           │     applyCouponInTransaction(tx, code, couponBase)   ← DATA-005, mesma primitiva
           │     grava couponId/couponCode/couponDiscount na Sale
           │     attributeSaleToCampaign(tx, saleId, couponId)
           └─ vincula saleId
```

Fronteira de confiança (§20): o cliente manda **só o código**. Desconto, validade,
aplicabilidade, contagem de uso e total são recomputados no servidor. O schema público
(`publicOrderRequestSchema`) **não tem** campo de desconto/total — não há como um cliente
mandar valor nem em tentativa.

---

## 6. Cupom inválido na aprovação (§11)

**A aprovação falha** com `Cupom {CÓDIGO}: {motivo}` (expirado, inativo, limite de usos,
pedido mínimo). A encomenda continua **PENDENTE**, sem Sale, sem `approvedAt` — a transação
inteira volta atrás.

A resolução é do operador, na hora, no `/encomendas/[id]`:

- a tela mostra o erro e pergunta: **"Aprovar a encomenda SEM aplicar o cupom X?"**
- **OK** → reenvia a aprovação com `ignoreCoupon: true` (decisão consciente, registrada como
  tal: a Sale nasce sem cupom e `usedCount` não muda; a intenção do cliente fica no histórico
  da encomenda);
- **Cancelar** → nada acontece; a encomenda segue pendente pra falar com o cliente.

**Decisão de produto registrada (não inventei estado novo):** não existe status novo do tipo
"aguardando resolução de cupom". A encomenda pendente **já é** esse estado. Se o Bruno quiser
um aviso ativo (WhatsApp automático "seu cupom venceu"), isso é um slice de comunicação.

---

## 7. Semântica de preço pro cliente (§7)

| Conceito | Onde aparece | Valor |
|---|---|---|
| Subtotal exibido | resumo do checkout | Σ itens do carrinho |
| Preview do cupom | linha "Cupom X **(a confirmar)**" | desconto calculado pela server action (preview) |
| Total esperado | linha "**Total estimado**" | subtotal + taxa − preview |
| Total final confirmado | Sale, depois da aprovação | recomputado no servidor na aprovação |

No caminho agendado o resumo e o modal de confirmação dizem: *"o cupom é conferido e
aplicado quando a Casa Roxa confirmar o pedido — o valor final vem na confirmação"*.
No caminho imediato **nada mudou**: o desconto é definitivo porque é aplicado na hora.

---

## 8. `notes` deixou de ser autoridade (§9)

A mitigação do Slice 0 (marca `[Cupom X] …` na observação) **foi removida**:
`appendCouponIntent` não existe mais, o `CheckoutClient` manda `couponCode` e a observação
do cliente voltou a ser só a observação do cliente. **Nenhum fluxo faz parse de `notes`** —
nem serviço, nem tela, nem comanda (verificado: não há leitura de cupom em texto em lugar
nenhum do código).

Histórico preservado: a encomenda ER-22814 de staging continua com a marca antiga no texto,
como evidência da fase de mitigação. Nada foi reescrito.

---

## 9. Exibição (§17, §18)

- **`/encomendas` (lista):** selo verde `🎟 CÓDIGO` na linha da encomenda, vindo de
  `requestedCouponCode`.
- **`/encomendas/[id]`:** faixa "Cupom informado pelo cliente: **CÓDIGO**" com o estado real —
  *"será validado e aplicado na aprovação"* (pendente), *"aplicado na venda (R$ X de desconto)"*
  (aprovada, lido de `Sale.couponCode`/`couponDiscount`) ou *"não foi aplicado nesta aprovação"*
  (operador aprovou com `ignoreCoupon`).
- **Comanda da cozinha: não exibe cupom — decisão registrada.** A comanda é instrução de
  produção (o que montar no pote); cupom é dinheiro e vive na venda e na fila de encomendas,
  onde quem cobra olha. Se um dia fizer diferença no balcão, sai do campo estruturado, nunca
  de texto.

---

## 10. Testes RED → GREEN (§19)

`tests/integration/uxrc1-01-scheduled-coupon.test.ts` — **16 testes**:

**Criação (intenção, não uso)**
1. guarda `requestedCouponCode` e **não** consome uso · `notes` sem qualquer "cupom"
2. normaliza o código pra maiúsculo (service e schema)
3. sem cupom → campo nulo
4. cupom já expirado → encomenda **não** é criada
5. cupom com pedido mínimo acima do carrinho → recusado na hora (base = itens)

**Aprovação**
6. válido → `Sale.couponId/couponCode/couponDiscount` corretos, `totalRevenue` segue bruto, uso vai a 1
7. sem cupom → aprovação idêntica à de antes
8. expirado **entre** o pedido e a aprovação → falha; encomenda segue PENDENTE, sem Sale, sem uso
9. esgotado na aprovação → falha; nada aplicado pela metade
10. `ignoreCoupon` → aprova sem cupom, uso intacto, intenção preservada no histórico
11. PERCENT → desconto calculado no servidor sobre a base dos itens

**Uso único, concorrência e idempotência**
12. duas encomendas com o mesmo cupom `maxUses=1` aprovadas **em paralelo, 5 rodadas** →
    exatamente 1 sucesso, `usedCount=1`, 1 Sale com cupom, e a perdedora segue PENDENTE
    (sem venda órfã, sem P2002 cru vazando)
13. aprovar a mesma encomenda 2× → 1 Sale, 1 uso
14. **10 aprovações simultâneas** da mesma encomenda → 1 sucesso, 1 uso, 1 Sale
15. encomenda **recusada** não prende o cupom — outra encomenda usa normalmente

**Não-regressão do caminho imediato**
16. pedido imediato com cupom → desconto aplicado na hora e uso consumido na hora

Unitários: `checkout-payload.test.ts` (6, reescrito: cupom em campo estruturado, `notes`
limpa, navegador não manda desconto/total) e `lead-time.test.ts` (6).

---

## 11. Gates

| Gate | Resultado |
|---|---|
| targeted (cupom agendado) | **16/16** ✅ |
| DATA-005 (uso único) | ✅ dentro da suíte completa |
| idempotência de OrderRequest | ✅ |
| integração completa | **559/559** ✅ (66 arquivos, 92,7 s — sem flake nesta rodada) |
| unit | **238/238** ✅ |
| componentes | **70/70** ✅ (inclui a regressão do motor: builder-engine 10, marmita 6, encomenda 8) |
| segurança | **189/189** ✅ |
| `tsc --noEmit` | **0** |
| `npm run lint` | **0** |
| `npm audit --omit=dev` | **0 vulnerabilidades** |
| falhas esperadas / waiver | **0 / 0** |
| mutações em produção | **0** |

**Regressão do builder (§21):** combo e marmita percorridos pelos testes de componente e o
funil do combo revalidado em staging; CEP do delivery, rascunhos e idempotência de submissão
seguem cobertos (nenhum arquivo do motor foi tocado neste slice).

---

## 12. Validação em staging (ponta a ponta)

1. Checkout com item de cozinha (2× Marmita de Costela G, R$ 56,00) + cupom `SLICE01`
   (FIXED R$ 10, `maxUses=1`).
2. Tela mostrou **"Cupom SLICE01 (a confirmar)"**, **"Total estimado R$ 46,00"** e o aviso de
   confirmação — no resumo e no modal.
3. Envio → **ER-23980** com `requestedCouponCode = SLICE01`, `notes` **vazia**,
   `Coupon.usedCount = 0` (intenção guardada, nada consumido).
4. Aprovação → **Sale #68438** com `couponCode=SLICE01`, `couponDiscount=10.00`,
   `couponId=cup-slice01`, `totalRevenue=56.00` (bruto) e `Coupon.usedCount = 1/1`.

Observação de método: a aprovação foi disparada pelo serviço (`approveOrderRequest`) com um
script descartável, não pela tela logada — eu não digito senha de ninguém. As telas do admin
(selo na lista, faixa no detalhe, diálogo de resolução) foram verificadas por revisão de
código e type-check; o dado que elas leem é o mesmo verificado acima.

---

## DELIVERY

```
P2 final semantics                = orderLeadTimeHours > 0 → "pelo menos X hora(s)";
                                    <= 0 → nenhuma copy de antecedência.
                                    kitchenCutoffHours segue separado (governa os slots).

current coupon model              = Coupon(code UNIQUE, type, value, maxUses, usedCount,
                                    minOrderAmount, validFrom/Until, active)
                                    + fatos em Sale(couponId, couponCode, couponDiscount).
                                    Não existe CouponClaim; "uso" = usedCount + Sale.couponId.
                                    DATA-005 = claim condicional atômico em
                                    applyCouponInTransaction.

selected scheduled-coupon semantics = B (intenção na criação; validação + claim atômicos na
                                    aprovação, na mesma transação da Sale). A rejeitado
                                    (sem release de uso no domínio); C rejeitado (não há
                                    estrutura de reserva pra reusar).

schema change                     = OrderRequest.requestedCouponCode TEXT NULL (1 coluna,
                                    sem FK, sem índice, sem default).
migration                         = 20260918140000_order_request_requested_coupon (aditiva,
                                    staging only, sem backfill).
migration duration                = DDL 7,5 ms (psql \timing); migrate deploy 2,17 s de relógio.

OrderRequest coupon fields        = requestedCouponCode (só o código, snapshot da intenção).
                                    Desconto NÃO é persistido na encomenda.

coupon creation-time behavior     = valida o código sem consumir (rejeita cupom morto);
                                    persiste em MAIÚSCULO; usedCount inalterado; nada reservado.
coupon approval-time behavior     = applyCouponInTransaction na transação da Sale: revalida,
                                    claim atômico, desconto server-side, grava os fatos na
                                    Sale e atribui campanha.

client trust boundary             = cliente manda só couponCode (string).
server authority                  = validade, aplicabilidade, uso, desconto e total.

invalid-at-approval behavior      = aprovação FALHA ("Cupom X: motivo"); encomenda segue
                                    PENDENTE sem Sale; operador resolve — aprova sem o cupom
                                    (ignoreCoupon, explícito) ou fala com o cliente. Sem
                                    estado novo; sem preço diferente em silêncio.

one-use concurrency               = 5 rodadas × 2 aprovações paralelas → exatamente 1 claim,
                                    1 Sale com cupom, perdedora PENDENTE, sem P2002 cru.
repeated approval                 = 2× e 10× → 1 sucesso, 1 Sale, 1 uso (DATA-003).

notes dependency                  = ZERO. appendCouponIntent removido; nenhum parse de notes
                                    em nenhum fluxo. A mitigação fica registrada na história.

admin display                     = lista /encomendas (selo 🎟 CÓDIGO) + detalhe
                                    /encomendas/[id] (informado / aplicado com valor / não
                                    aplicado), tudo de campo estruturado.
comanda                           = não exibe cupom (decisão registrada: comanda é produção,
                                    cupom é dinheiro). Se mudar, sai do campo estruturado.

DATA-005                          = preservado e reusado (mesma primitiva, sem segunda
                                    implementação); suíte verde.
idempotency                       = OrderRequest.submissionId (criação) + DATA-003 (aprovação)
                                    intactos e testados junto do cupom.

builder regression                = verde (componentes 70; combo revalidado em staging).

targeted                          = 16/16
integration                       = 559/559
unit                              = 238/238
components                        = 70/70
security                          = 189/189
tsc                               = 0
lint                              = 0
audit                             = 0

production mutations              = 0

P2 verdict                        = FIXED
P3 verdict                        = FIXED IN STAGING

overall verdict                   = SLICE 0.1 COMPLETO EM STAGING, PRONTO PRA RC
next recommended GO               = deploy do conjunto (Slice 0 + A + 0.1 + Home 815c904),
                                    two-boundary com a migration aditiva — OU SLICE B (Home)
                                    antes, se o Bruno preferir publicar tudo de uma vez.
```

**PARADO aqui.** Home, Cardápio, Empório e hub de Encomenda não foram iniciados; nada foi
publicado; Coxa/Sobrecoxa segue só como prova em teste.

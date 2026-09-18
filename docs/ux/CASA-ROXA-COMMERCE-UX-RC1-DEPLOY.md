# CASA ROXA · COMMERCE UX RC1 — DEPLOY EM PRODUÇÃO

**Slice 0 + Slice A + Slice 0.1** · artefato `745d68e` · data 2026-09-18

> Documento operacional do rollout two-boundary. Cada número aqui foi medido no host de
> produção; nada foi reconstruído, nada foi inferido.

---

## 1. Identidade do artefato (hard gate)

```
tag        = casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
Image ID   = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
revision   = 745d68e
lock SHA   = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA    = 52703446eef0fa80d11b55ca713de860f0c1c4df969e2e96c2fad68503ab0880
tar bytes  = 425.928.192
```

*(resultado da verificação no host — preenchido na §5)*

---

## 2. Baseline de produção (somente leitura, 2026-09-18 14:28 UTC)

```
runtime      = casa-roxa-gestao:release-20260915-portas-6b597c7
ImageID      = sha256:eba40e1dc885ca1c0956f77b14cf83dc046e47b54cfacbfedea52b75fd6f6f39
/app/COMMIT  = commit=6b597c7 · lock_sha256=38d121c7… · build_date=2026-09-15T14:28:29Z
status       = running · restarts = 0 · no ar desde 2026-09-15T15:06:46Z

health       = / 200 · /cardapio 200 · /encomenda 200 · /encomenda/combos 200
               /encomenda/marmitas 200 · /checkout 200 · /emporio 200 · /encomendas 307

schema       = última migration 20260914170000_order_request_item_list_price
               requestedCouponCode AUSENTE (0 colunas) ⇒ intenção não-nula é impossível
OrderRequest = 36 no total · 3 PENDENTES
```

Encomendas pendentes pré-deploy (sem dados pessoais), criadas pelo runtime antigo:

| Nº | status | kind | modalidade | para | criada em |
|---|---|---|---|---|---|
| ER-46 | PENDENTE | SEMANAL | PICKUP | 19/09 10:00 | 14/09 16:36 |
| ER-47 | PENDENTE | SEMANAL | PICKUP | 19/09 10:00 | 14/09 17:59 |
| ER-48 | PENDENTE | SEMANAL | PICKUP | 20/09 10:00 | 14/09 19:45 |

Elas devem atravessar o deploy com `requestedCouponCode = NULL` e status inalterado.

**Ruído pré-existente no log (piso de comparação):** 1 linha em 30 min —
`[Error: The Server Reference ID did not match the expected format. Received "x"` —
sonda automatizada batendo em Server Action com id inválido. Não é do app nem do deploy.

---

## 3. Preflight de locks (antes do DDL)

```
transações longas (>30s, exceto a própria query) = 0
locks não concedidos                             = 0
DDL ativo                                        = 0
locks exclusivos em "OrderRequest"               = 0
```

Sem contenção — liberado para o Boundary 1.

---

## 4. Linha do tempo (UTC, 2026-09-18)

```
14:26–14:30  transferência do tar para /opt/casaroxa
14:30        hard gate de identidade + docker load
14:31:16.040 BOUNDARY 1 — início da migration (container one-off, app antigo servindo)
14:31:17.799 migration registrada em _prisma_migrations
14:31:18.132 fim da migration — exit 0 — duração 2,092 s
14:31–14:32  validação estrutural + smoke do runtime ANTIGO sobre o schema novo
14:32:17     backup do compose + troca da linha da imagem
14:32:17.999 BOUNDARY 2 — container recriado
14:32:22     app pronto (~4 s até "Ready"; boot do Next em 299 ms)
14:33+       identidade, health, checagens observacionais, janela de observação
```

---

## 5. Hard gate de identidade (no host, antes de qualquer mutação)

```
bytes    esperado 425928192  ·  recebido 425928192        OK
sha256   52703446eef0fa80d11b55ca713de860f0c1c4df969e2e96c2fad68503ab0880  OK (sha256sum -c)
docker load → Loaded image: casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
Image ID sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2  OK
revision 745d68e                                                                   OK
lock     38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa          OK
/app/COMMIT da imagem carregada = commit=745d68e · build_date=2026-09-18T13:40:26Z
```

Nenhuma divergência. Nada foi reconstruído no host.

---

## 6. BOUNDARY 1 — schema novo com runtime antigo

**Migration aplicada:** só `20260918140000_order_request_requested_coupon`, por container
one-off da imagem aprovada, na rede `casaroxa_internal`, com o app antigo continuando a servir.

```
start = 2026-09-18T14:31:16.040Z
end   = 2026-09-18T14:31:18.132Z
duração = 2,092 s (inclui subida do CLI; o DDL em si é sub-10 ms)
exit code = 0
blackout = NONE  (container do app nunca reiniciou: started 2026-09-15T15:06:46Z, restarts 0)
```

**Validação estrutural (pós-migration):**

| Verificação | Resultado |
|---|---|
| coluna existe | SIM (`text`) |
| nullable | `YES` |
| default | nenhum (`atthasdef = f`) |
| FK | 0 |
| índice | 0 |
| reescrita de tabela | não (`atthasmissing = f`) |
| passos aplicados | 1 |
| `requestedCouponCode` não-nulo | **0** de 36 linhas (nenhum backfill) |
| pendentes ER-46/47/48 | `requestedCouponCode` NULL, status inalterado |

**Smoke do runtime ANTIGO sobre o schema migrado:**

```
runtime  = 6b597c7 (inalterado)   restarts = 0
interno  = / 200 · /cardapio 200 · /encomenda 200 · /encomenda/combos 200
           /encomenda/marmitas 200 · /checkout 200 · /emporio 200 · /encomendas 307
externo  = https://casaroxa.com.br/ 200 · /encomenda/combos 200 · gestao 307
erros    = nenhum (nem Prisma, nem coluna desconhecida, nem 5xx)
```

**Último check antes do swap:** `requestedCouponCode` não-nulo = **0** → rollback ainda livre.

---

## 7. BOUNDARY 2 — swap do runtime

```
backup   = /opt/casaroxa/docker-compose.yml.bak-6b597c7-20260918-143217Z
linha 3  : casa-roxa-gestao:release-20260915-portas-6b597c7
         → casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
swap_start = 14:32:17Z · pronto ≈ 4 s depois · restarts = 0
```

**Identidade em execução:**

```
/app/COMMIT = commit=745d68e · lock_sha256=38d121c7… · build_date=2026-09-18T13:40:26Z
revision    = 745d68e
Image ID    = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
node v20.20.2 · next 15.5.24 · sharp 0.35.4 · js-yaml 4.3.2 · @prisma/client 5.22.0 · react 19.0.0
```

**Boot:** `No pending migrations to apply` · seed boot-critical OK · seed de conteúdo OK ·
`[FAXINEIRO] scrubber+rastreador ativo` · `Ready in 299ms`.

**Health pós-swap:** interno todos 200 (e `/encomendas` 307); externo
`https://casaroxa.com.br/` 200, `/encomenda` 200, `/encomenda/combos` 200.
Erros reais (Unhandled / `Error:` / 5xx) desde o swap: **0**.

---

## 8. Checagens observacionais em produção (sem criar nada)

**P1** — em `/encomenda`, escolhendo *Delivery*, os campos renderizados são
`Nome completo* · Telefone* · Data e hora* · **CEP*** · Endereço (rua)* · Número · Bairro* ·
Complemento · Ponto de referência · Observações`, com o CEP no formato `17200-000`.

**P2** — a página **não tem nenhuma menção a antecedência** e nenhum "0h"
(`orderLeadTimeHours = 0` em produção, sem nenhuma alteração de configuração).

**P9** — `/encomenda/marmitas` mostra *"As marmitas saem só no **sábado das 07:00 às 14:00**"*,
derivado de `availableDays` × `kitchenHours`.

**Builder** — `/encomenda/combos` renderiza as duas portas com os preços reais
(*A partir de R$ 84,90* e *R$ 99,90*); avançar leva a `?etapa=carne` ("Qual o tamanho da
costela?", Etapa 1 de 6, 3 opções, aside "Seu combo — Costela 1kg R$ 79,90"). Rascunhos
(`casaroxa_monte_combo_v2`, `casaroxa_monte_marmita_v1`) funcionam. **Console limpo** em aba
nova — o único 500 observado veio do buffer de uma aba que estivera em staging, e não se
repetiu em carga limpa; o servidor não registrou nenhum 5xx.

Nenhum pedido, cupom ou dado sintético foi criado em produção.

**Admin (`/encomendas`)** — o selo de cupom e o bloco do detalhe são renderizados a partir de
`requestedCouponCode`; como hoje não existe nenhuma linha preenchida, eles simplesmente não
aparecem. A verificação visual real acontece no canário natural (não faço login com senha).

---

## 9. Supply no artefato em execução

```
grep "data:text/javascript" em /app/.next/static e /app/public  = 0
HTML servido (/ e /cardapio) com <script src="data:…">          = 0
FAXINEIRO/RASTREADOR                                            = ativo
```

Os tokens do drainer que aparecem dentro do próprio `instrumentation.js` são a lista de
assinaturas do detector — não são malware.

---

## 10. Fronteira de rollback — estado atual

```
requestedCouponCode não-nulo = 0
⇒ 6b597c7 ainda é fallback estrutural (imagem carregada no host +
  /opt/casaroxa/docker-compose.yml.bak-6b597c7-20260918-143217Z)

BOUNDARY 3 (ainda NÃO atingido) = primeira encomenda real com requestedCouponCode != NULL
depois dele: 6b597c7 = NOT SEMANTICALLY SAFE BLIND ROLLBACK → forward-fix
nunca: anular a intenção · apagar a encomenda · ler cupom de notes · aprovar pelo runtime antigo
```

---

## 11. Janela de observação (7 amostras, ~13 min após o swap)

| # | restarts | `/` | `/encomenda/combos` | `/encomenda/marmitas` | erros | intenção não-nula | encomendas novas |
|---|---|---|---|---|---|---|---|
| 1 | 0 | 200 | 200 | — | 0 | 0 | 0 |
| 2 | 0 | 200 | 200 | — | 0 | 0 | 0 |
| 3 | 0 | 200 | 200 | — | 0 | 0 | 0 |
| 4 | 0 | 200 | 200 | 200 | 1* | 0 | 0 |
| 5 | 0 | 200 | 200 | 200 | 1* | 0 | 0 |
| 6 | 0 | 200 | 200 | 200 | 1* | 0 | 0 |
| 7 | 0 | 200 | 200 | 200 | 0 | 0 | 0 |

\* a mesma linha do baseline pré-deploy: `[Error: The Server Reference ID did not match the
expected format. Received "x"` — sonda automatizada batendo em Server Action com id inválido.
Listando o log inteiro do período, essa é a **única** linha de erro existente. Nada novo.

**Estado final medido:**

```
image     = casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
ImageID   = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
/app/COMMIT = commit=745d68e · lock=38d121c7… · build_date=2026-09-18T13:40:26Z
restarts  = 0        started = 2026-09-18T14:32:17.999Z

externo   = / 200 · /cardapio 200 · /encomenda 200 · /encomenda/combos 200
            /encomenda/marmitas 200 · /checkout 200 · /emporio 200 · gestao 307

OrderRequest = 36 · intenção de cupom não-nula = 0 · pendentes = 3 (updatedAt ainda de 14/09)
criadas depois do swap = 0 encomendas · 0 vendas
```

**Separação de mutações:** a única movimentação de negócio na janela mais ampla foi a venda
**#232** (`source = LOJA`, R$ 25,90, 13:47 UTC) — balcão, **anterior** à migration e ao swap.
Mutação induzida pelo deploy: **0**.

---

## 12. Canários naturais — ainda pendentes

Nenhuma encomenda foi criada depois do deploy, então nem o canário do cupom agendado nem o do
builder apareceram. O que observar, **somente leitura**, quando surgirem:

**Cupom agendado** — na criação: `requestedCouponCode` correto e em MAIÚSCULO, `Coupon.usedCount`
inalterado, `notes` sem marca de cupom, status PENDENTE. Na aprovação natural: uma Sale só,
`couponId`/`couponCode`/`couponDiscount` corretos, `usedCount` +1 exatamente, atribuição de
campanha se aplicável. Se o cupom tiver vencido: encomenda segue PENDENTE, sem Sale, `usedCount`
inalterado — isso é o comportamento **correto**, não forçar aprovação.

**Builder** — primeiro combo/marmita real: uma OrderRequest, itens certos, preço do servidor
(desconto de combo distribuído, `listPriceSnapshot` preservado), slot certo, sem submissão
duplicada, um único caminho de lead.

---

## DELIVERY

```
prod before          = 6b597c7 (release-20260915-portas-6b597c7, ImageID eba40e1dc885…)
prod after           = 745d68e (release-20260918-commerce-ux-rc1-slice0a-745d68e)

artifact exact       = casa-roxa-gestao:release-20260918-commerce-ux-rc1-slice0a-745d68e
Image ID             = sha256:4b1031703fef8cc90a3057bad75b116fbda61c19ccbf6d2ec14f0664b71ba4e2
revision             = 745d68e
tar SHA              = 52703446eef0fa80d11b55ca713de860f0c1c4df969e2e96c2fad68503ab0880 (verificado no host)

schema before        = 20260914170000_order_request_item_list_price · requestedCouponCode AUSENTE
schema after         = + 20260918140000_order_request_requested_coupon (1 passo)
migration            = ALTER TABLE "OrderRequest" ADD COLUMN "requestedCouponCode" TEXT;
migration duration   = 2,092 s (14:31:16.040Z → 14:31:18.132Z, exit 0); DDL sub-10 ms
blackout             = NONE (app antigo serviu o tempo todo, restarts 0)

requestedCouponCode não-nulo antes do swap = 0
old runtime health   = 200/307 em todas as rotas, 0 erro, 0 restart, sobre o schema já migrado

swap→ready           = ~4 s (14:32:17Z → 14:32:22Z); boot do Next em 299 ms
restarts             = 0

health               = todas as rotas públicas 200 · admin 307 (login) · interno e externo
5xx                  = 0
Prisma               = 0 erro
Server Actions       = 0 erro real (só a sonda de bot pré-existente)

historical pending orders = ER-46/47/48 visíveis, status PENDENTE, requestedCouponCode NULL,
                       updatedAt intocado (14/09) — nenhuma mutação causada pelo deploy

P1                   = OK em produção (CEP renderizado no Delivery, formato 17200-000)
P2                   = OK em produção (zero copy de antecedência com orderLeadTimeHours=0)
P9                   = OK em produção ("só no sábado das 07:00 às 14:00", derivado do dado)

builder render       = OK (portas com preço real, etapa 1 de 6, aside, rascunhos, console limpo)
requestedCouponCode não-nulo depois = 0

natural coupon canary  = PENDENTE (nenhuma encomenda criada após o deploy)
natural builder canary = PENDENTE (idem)

EtherHiding          = 0 (assets e HTML servido); FAXINEIRO/RASTREADOR ativo

observation          = 7 amostras em ~13 min, todas verdes

rollback boundary    = BOUNDARY 3 NÃO atingido (intenção não-nula = 0) ⇒ 6b597c7 segue
                       disponível como fallback estrutural (imagem carregada +
                       docker-compose.yml.bak-6b597c7-20260918-143217Z).
                       Após a 1ª intenção real: NOT SEMANTICALLY SAFE BLIND ROLLBACK → forward-fix.
business mutations   = 0 induzidas pelo deploy (venda #232 é do balcão, anterior à migration)

final verdict        = COMMERCE UX RC1 · SLICE 0 + A + 0.1 =
                       PROD DEPLOYED / SCHEDULED COUPON CANARY PENDING
                       BUILDER ENGINE =
                       PROD DEPLOYED / NATURAL ORDER CANARY PENDING
```

**PARADO aqui.** Home não incluída, Cardápio/Empório/Hub não iniciados, Coxa não publicada.

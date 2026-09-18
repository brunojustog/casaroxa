# CASA ROXA · COMMERCE UX RC3-A — RC BUILD

**Hub + assados + evento + ponto parceiro + endurecimento da impressão** · 2026-09-18

> RC build. **Nada deployado, nenhuma migration, produção somente leitura.**
> Cada número aqui foi medido — no host de produção, na árvore congelada ou contra a
> própria imagem.

---

## 0. O que o RC3-A é, em três atos

| fase | o que entregou |
|---|---|
| **RC3-A** | `/encomenda` vira Hub de 4 portas · `/encomenda/assados` preserva o fluxo avançado · pedido maior/evento → WhatsApp · dívida de teste da comanda paga (largura que estourava o papel) |
| **RC3-A.1** | roteamento por **casa comercial**, não por status · ponto legado redirecionado · telefone sem consumidor removido do formulário de evento |
| **RC3-A.2** | **regressão do ponto parceiro descoberta e corrigida** · precondição escondida do resolvedor movida para o tipo |

---

## 1. Freeze

```
functional SHA = e0f111a
RC / documentação = este documento (commit após o build)
branch = slice0-a · árvore limpa (só `prototipos/` untracked, fora do build)
```

Os três commits funcionais (`b2fa32e`, `332eaa5`, `e0f111a`) trazem cada um o documento
da sua própria fase; não havia código funcional pendente no momento do freeze. O artefato
é rastreável a `e0f111a`, e só a ele.

---

## 2. Drift gate de produção — PASS

```
image       = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
ImageID     = sha256:7fec1e34d6264f06bb1710961a7c4dcb25e5bfa920377ce2068b0ec50ba5eddd
/app/COMMIT = commit=5db1fea · lock 38d121c7… · build 2026-09-18T17:39:52Z
compose     = aponta para a mesma tag
status      = running · restarts 0 · no ar desde 17:55:51Z
migrations  = 67 · última `20260918140000_order_request_requested_coupon`
health      = / /cardapio /emporio /emporio/encomenda /encomenda /encomenda/combos
              /encomenda/marmitas /checkout = 200 · admin = 307
```

Produção **não andou** desde o RC2 REV-B. O problema do RC2 não se repetiu.

Duas leituras de contexto que importam para o deploy:

```
/encomenda/assados        hoje = conteúdo 404 (a rota não existe em 5db1fea)
/encomenda?ponto=lencois  hoje = 200, modo PONTO com CONGELADOS — a capacidade
                          histórica está VIVA em produção neste momento
PickupPoint ativos = 1    ·    SupplyTrip AGENDADA = 0
```

Essa última linha é a configuração exata em que a regressão do RC3-A.1 morderia. Ela
confirma, com dado de produção, que o RC3-A.2 não foi zelo excessivo.

---

## 3. Canários

```
OrderRequests desde o RC1    = 0
Sales desde o RC1            = 0
requestedCouponCode não-nulo = 0
totais: OrderRequest 36 · Sale 202
```

```
RC1 builder · RC1 cupom agendado · RC2 = todos PENDING
```

Nenhum canário natural surgiu. Nada foi fabricado, nada a adjudicar.

---

## 4. Diff exato `5db1fea..e0f111a`

34 arquivos · +5.703 / −192.

| frente | arquivos |
|---|---|
| Hub `/encomenda` | `encomenda/page.tsx` · `HubPortaCard.tsx` |
| `/encomenda/assados` | `encomenda/assados/page.tsx` · `EncomendaClient.tsx` · `merchandising.ts` |
| evento / WhatsApp | `PedidoEventoForm.tsx` · `pedido-evento.ts` |
| PONTO parceiro | `emporio/encomenda/page.tsx` · `PontoParceiroHeader.tsx` · `merchandising.ts` |
| roteamento SOB_ENCOMENDA | `public-order-destination.ts` · `MenuItemCard.tsx` · `MenuItemDetail.tsx` · `cardapio/produto/[id]` · `cardapio/combo/[id]` · `emporio/page.tsx` |
| impressão térmica | `thermal-print.ts` · `comanda-encomenda/[id]/route.ts` · `comanda-texto/[id]/route.ts` |
| testes | 7 arquivos novos + 1 estendido |
| documentação | 5 arquivos |

### Ausências provadas

```
prisma/                                  0 arquivos
prisma/migrations/                       0 arquivos
src/schemas/                             0 arquivos
src/server/services/order-request.service.ts   0 arquivos
src/server/services/sales.service.ts     0 arquivos
src/app/(app)/  (admin)                  0 arquivos
scripts/                                 0 arquivos
escrita de catálogo/preço no diff        0 ocorrências
```

Nenhuma mudança de schema de `Sale` ou `OrderRequest`; nenhuma migration; nada de admin
não relacionado.

---

## 5. Contrato do Hub — congelado

```
/encomenda = 1 H1 · 4 portas · ZERO grade de produto
  [ Monte seu combo ]        → /encomenda/combos      destino=combo
  [ Monte a sua marmita ]    → /encomenda/marmitas    destino=marmita   (aviso vem dos dados)
  [ Carnes e assados ]       → /encomenda/assados     destino=assados
  [ Pedido maior ou evento ] → #evento                destino=evento
ponte secundária ao Empório, só quando existe item de prateleira
```

---

## 6. Contrato do fluxo avançado — congelado

`/encomenda/assados` usa o **mesmo** `EncomendaClient` (nada copiado) e mantém: vários
itens, quantidade, data/hora, PICKUP, DELIVERY, CEP, endereço, nome, telefone,
observações, `submissionId` e o aviso de antecedência.

```
catálogo  = assados da cozinha + acompanhamentos (encomendaAssadosCatalog, puro, 0 consultas)
fora      = CONGELADOS · EMPORIO · CASA_CHURRASCO · SKUs de marmita · entidades Combo
PONTO     = não aparece (0 itens elegíveis neste catálogo, por construção)
```

---

## 7. Contrato do ponto legado — congelado, ponta a ponta

```
/encomenda?ponto=X  →  307  →  /emporio/encomenda?ponto=X
```

Com ponto válido:

```
catálogo      = CONGELADOS, e só
OrderRequest  = kind SEMANAL · deliveryMode PICKUP · pickupPointId preenchido
                supplyTripId NULL
```

E **sem diferença semântica** com ou sem `SupplyTrip` aberta — provado nos dois estados
(§11 do RC3-A.2 e o smoke do artefato abaixo).

---

## 8. Ponto inválido — congelado

```
ponto desconhecido  → recusa factual + [Ver o Empório] [Encomendar de Minas]
ponto desativado    → mesma recusa
em nenhum dos dois  → fluxo de Minas por acidente · nenhuma encomenda criada
```

---

## 9. Autoridade do servidor

```
ids de produto      resolvidos no servidor
preço               resolvido no servidor (o client nunca dita)
ponto ativo         validado no servidor
restrição de família validada no servidor
submissionId        idempotência no servidor (claim atômico INSERT + P2002)
```

O payload público não carrega categoria nenhuma — a recusa de item de cozinha vem de
consulta ao banco pelo id. Confirmado contra a imagem congelada (§ smoke).

---

## 10. Dívida de domínio — registrada, não alterada

```
contrato da VITRINE do ponto     = CONGELADOS
aceitação HISTÓRICA do servidor  = CONGELADOS + EMPORIO (combos sempre recusados)
```

```
PRE-EXISTING DOMAIN SUPERSET — NOT INTRODUCED BY RC3-A
```

O servidor aceita um item de Empório numa encomenda de ponto desde antes de tudo isto; a
vitrine sempre foi mais estreita. **Não "corrigi" durante o RC build** — os dois lados
seguem exatamente como estavam.

> **Decisão futura para o Bruno:** o ponto parceiro deve aceitar **só congelados** ou
> **congelados + itens selecionados do Empório**? Hoje a vitrine diz uma coisa e o
> servidor tolera outra. Nenhuma das duas está errada; elas só nunca foram alinhadas.

Registro honesto: o RC3-A.1 afirmou que *"o servidor nunca restringiu categoria por
ponto"*. **Estava errado** — eu havia olhado só o trecho que resolve o `pickupPointId`. A
validação existe mais adiante em `order-request.service.ts`. Corrigido no RC3-A.2 e aqui.

---

## 11. Minas / SupplyTrip — congelado

```
EMPORIO SOB_ENCOMENDA + sem viagem válida  → estado factual, sem CTA morto
EMPORIO SOB_ENCOMENDA + viagem válida      → /emporio/encomenda
EMPORIO pronta entrega (ATIVO)             → compra_normal, independente de viagem
viagem com cutoff vencido                  → não conta como aberta
```

---

## 12. Evento — congelado

```
campos       = nome · data · pessoas · descrição
persistência = NENHUMA (não existe Lead/Contact/Opportunity no schema)
ação         = clique explícito do cliente abre o WhatsApp
número       = Settings.whatsappNumber (nunca hardcoded)
analytics    = pedido_evento_whatsapp + origem — zero PII
```

---

## 13. Contrato da impressão — congelado

```
thermal-print (unit)         41 ✔
print-01-comanda (integração) 23 ✔
```

Invariantes congelados:

```
toda linha visual ≤ W          ·  nenhum caractere perdido
kg fracionário íntegro         ·  w=32 mantém a semântica
sem ?w= == w=42, byte a byte   ·  largura inválida → 42
auth preservada (401 sem vazar conteúdo)
nenhuma impressora física contactada
```

---

## 14. Impressão com dado realista

Exercitado na suíte permanente com uma encomenda que tem, de propósito: item inteiro
(`2x`), nome longo, item **por peso** (`0,440kg`), bloco `MONTAGEM:` com dois "SEM" e
`OBS:` comprida — nas duas larguras. Nenhuma linha estoura; nada é truncado. Zero
contato com `localhost:9123` ou `localhost:9124`.

---

## 15. Coxa — hard gate

```
"coxa" em código de runtime (src, não-teste)  = 0 linhas
?combo=coxa em qualquer lugar                 = ausente
showInMenu alterado                           = 0
produção: 0 de 8 produtos e 0 de 4 combos na vitrine (antes e depois do build)
```

Menções existem só em documentação e em fixtures de teste — permitido pelo GO.

---

## 16. Migrations — hard gate

```
diff em prisma/migrations = vazio
migrations no RC = 67 = as de produção
novas = 0
```

Confirmado também no boot do artefato: *"67 migrations found… No pending migrations to apply."*

---

## 17. Fingerprint operacional

Expressão reproduzível congelada no RC2 (`id|category|requiresKitchen|status|availableDays|salePrice`,
`md5` ordenado por id, sobre `Product where active and showInMenu`):

```
produção, leitura pré-build = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
```

Idêntica à do RC2. O RC3-A não escreve nenhum desses campos — o diff não toca catálogo.

---

## 18–19. Gates

```
targeted (árvore congelada)
  unit         84 ✔  (thermal-print, pedido-evento, destino, merchandising)
  componentes  50 ✔  (hub, assados, roteamento sob encomenda, CEP/lead-time)
  integração   55 ✔  (comanda, assados, Minas URL direta, ponto, idempotência)

suítes completas
  unit         336 ✔ (31 arquivos)
  componentes  131 ✔ (16 arquivos)
  integração   614 ✔ (71 arquivos)
  segurança    189 ✔ (22 arquivos)
  tsc 0 · lint 0 · npm audit 0 · npm audit --omit=dev 0
  expected failures 0 · waiver 0
```

O flake `opsext-02` **não apareceu** nesta rodada. Ele segue caracterizado no documento do
RC3-A (isolamento entre dois arquivos, não timing) com tarefa própria aberta — não foi
usado como desculpa aqui porque não houve falha.

---

## 20–21. Build e identidade do artefato

```
worktree limpa · npm ci dentro do clean-room · docker build --no-cache · UM build
```

```
tag         = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
Image ID    = sha256:e41abdbea611a0aced1ba8318d3ee9538a268600c2ca8f4c0d3c7cc40744db88
revision    = e0f111a            (label OCI)
/app/COMMIT = commit=e0f111a · lock_sha256=38d121c7… · build_date=2026-09-18T20:36:55Z
lock SHA    = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar         = F:\tmp\casa-roxa-rc3a-e0f111a.tar
tar SHA256  = 57908bcae5cbc130712648fd0287c04a5bf9b198d2935e147aea56e05ce64ab1
tar bytes   = 426.375.168
```

Dependências, lidas **dentro** da imagem:

```
node 20.20.2 (base node:20-slim) · next 15.5.24 · react 19.0.0 · react-dom 19.0.0
@prisma/client ^5.22.0 · sharp ^0.35.4 · js-yaml — não é dependência deste projeto
lock idêntico ao de produção ⇒ zero mudança de dependência
```

**FREEZE.** Nenhum rebuild após este ponto.

---

## 22. Smoke do artefato

A imagem congelada foi subida contra o banco de staging.

```
boot:  "67 migrations found in prisma/migrations" · "No pending migrations to apply."
       "✓ Ready in 290ms" · restarts = 0
```

```
/                    200 0,075 s      /encomenda/assados   200 0,037 s
/cardapio            200 0,067 s      /encomenda/combos    200 0,032 s
/emporio             200 0,062 s      /encomenda/marmitas  200 0,030 s
/emporio/encomenda   200 0,035 s      /checkout            200 0,031 s
/encomenda           200 0,034 s      /sitemap.xml         200 0,029 s  (9 URLs — catálogo de staging)
```

---

## 23. Smoke do ponto parceiro — contra a imagem

Fixture de staging: ponto ativo · **SupplyTrip NONE** · congelados visíveis.

```
/encomenda?ponto=lencois  →  307  →  /emporio/encomenda?ponto=lencois
catálogo do ponto         →  Coxinha de Frango (congelada) · Torta de Frango (congelada)
                             (nem Frango Assado, nem Queijo Parmesão — a vitrine não ampliou)
ponto desconhecido        →  "Não encontramos esse ponto de retirada…"
```

Encomenda criada de verdade pela API da imagem:

```
POST /api/public/order-request  →  { ok: true, number: 28144 }

number 28144 · kind = SEMANAL · deliveryMode = PICKUP
pickupPointId = stg-pt-lencois · supplyTripId = NULL
2 itens: Coxinha congelada x2 · Torta congelada x1
```

```
replay (mesma chave, mesmo payload)  → mesmo id e número; 1 encomenda no banco
item de cozinha pelo ponto           → recusado: "No ponto parceiro entregamos só
                                        congelados e itens do empório…"
```

Sobre a única linha `prisma:error` no log do artefato: é
`Unique constraint failed on (submissionId)` — o **claim atômico** da idempotência
funcionando (`INSERT` + P2002 → lê o vencedor). Não é falha; o replay devolveu o mesmo
pedido. Registrado aqui para não ser lido como erro depois.

Fixtures criadas pelo teste foram removidas do staging (0 encomendas remanescentes).
Nada disso tocou produção.

---

## 24. Contaminação do artefato

```
combo=coxa dentro da imagem         0
prototipos/                          0
arquivos .env                        0
dumps (.sql/.dump/.tar)              0
segredo do smoke vazado na imagem    0
testes do PROJETO empacotados        0
```

Os 183 arquivos `*.test.*` encontrados estão **todos** em `node_modules` (fixtures do
`zod` e do `tsconfig-paths`) — dependência, não código nosso.

---

## 25. Cadeia de suprimentos

```
npm audit               0 vulnerabilidades
npm audit --omit=dev    0 vulnerabilidades
lock SHA                idêntico ao de produção
EtherHiding             0 detecções
```

A única linha do vigia é o próprio boot — `[FAXINEIRO] scrubber+rastreador ativo` — e
**não** é finding.

---

## 26. Rollback

RC3-A **não tem migration**. Rollback é swap de runtime puro:

```
RC3-A (e0f111a)  →  5db1fea
```

Isso restaura o RC2 REV-B (Home/Empório/Cardápio + comanda da cozinha), que é o que está
no ar agora. **Não** usar runtimes anteriores automaticamente: `ac1c419` perderia o RC2,
`745d68e` perderia também a impressão da cozinha, e `6b597c7` ignora em silêncio a
intenção de cupom.

O que volta a valer após o rollback, e é preciso saber: `/encomenda` volta a ser o
segundo catálogo, `/encomenda/assados` volta a não existir, e o ponto legado volta ao
comportamento atual (modo PONTO com congelados dentro de `/encomenda`) — que funciona.
Nenhum dado fica órfão.

---

## 27. Plano de deploy (desenho, não executado)

```
1. drift gate      revision == 5db1fea · restarts · health · fingerprint · canários
2. transferência   scp do tar → /opt/casaroxa
3. hard gate       bytes 426.375.168 · sha256 57908bca… · docker load
                   ImageID sha256:e41abdbea611… · revision e0f111a · lock 38d121c7…
4. backup          cp docker-compose.yml docker-compose.yml.bak-5db1fea-<UTC>
5. swap            sed da linha da imagem + docker compose up -d app
                   (sem boundary de schema — não há migration)
6. boot            esperar "No pending migrations to apply" + Ready
7. smoke           as 10 rotas + Hub + assados + ponto legado + ponto inválido
8. fingerprint     mesma expressão, antes e depois
9. observação      ≥ 12–15 min: restarts, 5xx, Prisma, Server Actions, latência,
                   erros de impressão, contadores de negócio congelados
```

Rollback a qualquer momento: restaurar o compose de backup e `up -d app`.

---

## 28. Canários naturais para o futuro deploy

Independentes dos do RC1/RC2, que seguem PENDING:

```
primeira navegação pelo Hub (encomenda_hub_click)
primeira encomenda vinda de /encomenda/assados
primeira encomenda de congelados para o ponto parceiro
primeiro clique de "Continuar no WhatsApp" do pedido de evento
primeira comanda real impressa em 32 mm na cozinha
```

Nenhum deles deve ser fabricado em produção.

---

## DELIVERY

```
prod baseline            = 5db1fea · ImageID sha256:7fec1e34… · restarts 0 · 67 migrations
                           health 200/307 · 1 PickupPoint ativo · 0 SupplyTrip aberta

functional SHA           = e0f111a
RC SHA                   = este documento (commit posterior ao build)
diff                     = 34 arquivos · +5.703/−192 · sem prisma, schemas, services de
                           pedido/venda, admin ou scripts

prod drift               = NENHUM (revision continua 5db1fea)
RC1/RC2 canaries         = PENDING (0 encomendas, 0 vendas, 0 intenções de cupom)

Hub                      = 4 portas · zero grade de produto · ponte factual ao Empório
assados                  = mesmo EncomendaClient · multi-item · PICKUP/DELIVERY/CEP ·
                           sem CONGELADOS/EMPORIO/C&C/marmitas/combos · sem PONTO morto
event                    = 4 campos · persistência NENHUMA · clique explícito ·
                           número de Settings · analytics sem PII

legacy PONTO             = /encomenda?ponto=X → 307 → /emporio/encomenda?ponto=X
PONTO no-trip            = encomenda criada contra a IMAGEM: kind SEMANAL · PICKUP ·
                           pickupPointId preenchido · supplyTripId NULL · nº 28144
PONTO with trip          = mesma semântica (provado na suíte permanente)
invalid point            = recusa factual, sem fluxo de Minas por acidente, sem pedido
PONTO server authority   = ids, preço, ponto ativo, família e idempotência no servidor;
                           item de cozinha pelo ponto recusado pela imagem
historical server superset = vitrine CONGELADOS × servidor CONGELADOS+EMPORIO
                           PRE-EXISTING DOMAIN SUPERSET — NOT INTRODUCED BY RC3-A
                           (e correção do que o RC3-A.1 afirmou sobre o servidor)

ready-stock Empório      = compra_normal, independente de viagem
Minas SOB_ENCOMENDA      = sem viagem → estado factual · com viagem → /emporio/encomenda

print                    = 41 unit + 23 integração, verdes
w42                      = sem ?w= é byte a byte igual ao de hoje
w32                      = mesma informação semântica, mais linhas
fractional kg            = 0,440kg e 1,250kg íntegros

Coxa public              = 0 (runtime, deep link, showInMenu, vitrine de produção)

migrations               = 67 = 67 · novas 0 · "No pending migrations to apply" no boot
operational fingerprint  = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens (inalterada)

targeted                 = 84 + 50 + 55 — todos verdes
unit                     = 336 ✔ (31 arquivos)
components               = 131 ✔ (16 arquivos)
integration              = 614 ✔ (71 arquivos)
security                 = 189 ✔ (22 arquivos)
tsc                      = 0
lint                     = 0
audit                    = 0 e 0

Image ID                 = sha256:e41abdbea611a0aced1ba8318d3ee9538a268600c2ca8f4c0d3c7cc40744db88
revision                 = e0f111a
lock SHA                 = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA                  = 57908bcae5cbc130712648fd0287c04a5bf9b198d2935e147aea56e05ce64ab1
tar bytes                = 426.375.168

EtherHiding              = 0 detecções (a linha do vigia é boot, não finding)
contamination            = 0 (sem Coxa, protótipos, .env, dumps, segredos ou testes nossos)

rollback target          = 5db1fea (RC2 REV-B) — sem migration para desfazer

production mutations     = 0

RC verdict               = COMMERCE UX RC3-A = READY FOR PROD DEPLOY REVIEW
recommended next GO      = "COMMERCE UX RC3-A · PROD DEPLOY"
```

**PARADO.** Não deployado. RC3-B não iniciado.

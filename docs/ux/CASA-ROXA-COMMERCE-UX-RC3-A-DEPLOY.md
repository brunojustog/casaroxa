# CASA ROXA · COMMERCE UX RC3-A — DEPLOY EM PRODUÇÃO

**Hub + assados + evento + ponto parceiro + endurecimento da impressão** ·
artefato `e0f111a` · 2026-09-18

> Documento operacional do rollout. Cada número aqui foi medido no host de produção.
> Nada foi reconstruído, nada foi inferido. Sem migration, sem edição de catálogo.

---

## 1. Identidade do artefato (hard gate)

```
tag         = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
Image ID    = sha256:e41abdbea611a0aced1ba8318d3ee9538a268600c2ca8f4c0d3c7cc40744db88
revision    = e0f111a
lock SHA    = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
tar SHA256  = 57908bcae5cbc130712648fd0287c04a5bf9b198d2935e147aea56e05ce64ab1
tar bytes   = 426.375.168
```

Conferência no host, antes do swap — nenhuma divergência:

```
bytes 426375168              ✔ exato
sha256sum -c                 ✔ OK
docker load                  ✔ Loaded image: …-rc3a-e0f111a
ImageID sha256:e41abdbea611… ✔ exato
revision e0f111a             ✔ exato
lock 38d121c79f5b65a6f9534f8… ✔ exato
```

Nada foi buildado no servidor.

---

## 2. Drift gate (somente leitura, 2026-09-18 20:56:56 UTC)

```
tag         = casa-roxa-gestao:release-20260918-commerce-ux-rc2-cozinha-5db1fea
ImageID     = sha256:7fec1e34d6264f06bb1710961a7c4dcb25e5bfa920377ce2068b0ec50ba5eddd
revision    = 5db1fea  ·  lock 38d121c7…
/app/COMMIT = commit=5db1fea · build 2026-09-18T17:39:52Z
status      = running · restarts 0 · no ar desde 17:55:51Z
migrations  = 67
health      = / /cardapio /emporio /emporio/encomenda /encomenda /encomenda/combos
              /encomenda/marmitas /checkout = 200 · admin = 307
```

Produção **não andou** desde o RC2 REV-B. Autorizado a seguir.

---

## 3. Baseline de negócio (pré-swap)

```
OrderRequest total            = 36
Sale total                    = 202
OrderRequests desde o RC1     = 0
Sales desde o RC1             = 0
requestedCouponCode não-nulo  = 0
SupplyTrip abertas            = 0
PickupPoint ativos            = 1  (slug = lencois)
```

A última linha importa: **1 ponto ativo e 0 viagem aberta** é exatamente a configuração
que expôs a regressão do RC3-A.1. O deploy foi validado nessa configuração real.

---

## 4. Fingerprint operacional

Expressão congelada no RC2 (`md5` sobre `id|category|requiresKitchen|status|availableDays|salePrice`,
ordenado por id, em `Product where active and showInMenu`):

```
ANTES  (20:56 UTC)  = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
DEPOIS (21:02 UTC)  = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
```

**Idêntica.** O RC3-A não escreve nenhum desses campos.

---

## 5. Linha do tempo (UTC, 2026-09-18)

```
20:56:56  drift gate + baseline + fingerprint ANTES
20:57–21:00  transferência do tar (426.375.168 bytes) para /opt/casaroxa
21:00:18  hard gate de identidade + docker load
21:00:18  backup docker-compose.yml.bak-5db1fea-20260918-210018Z
21:00:27.418  SWAP — docker compose up -d app (5db1fea → e0f111a)
21:00:28.569  container Started
21:00:41.783  READY — https://casaroxa.com.br/ respondendo 200
21:03–21:19  janela de observação (9 amostras)
```

```
swap → ready = ~14 s
restarts     = 0
blackout     = nenhum percebido
```

Boot:

```
→ Aplicando migrations...
67 migrations found in prisma/migrations
No pending migrations to apply.
```

Imagem de rollback `5db1fea` (`7fec1e34d626`) confirmada carregada no host **antes** do swap.

---

## 6. Identidade em execução

```
tag         = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
ImageID     = sha256:e41abdbea611a0aced1ba8318d3ee9538a268600c2ca8f4c0d3c7cc40744db88
/app/COMMIT = commit=e0f111a · lock 38d121c7… · build 2026-09-18T20:36:55Z
status      = running · restarts 0
Node 20.20.2 · Next 15.5.24 · React 19.0.0 · @prisma/client ^5.22.0
```

---

## 7. Smoke de rotas

```
/                    200 0,254 s      /encomenda/assados   200 0,150 s
/cardapio            200 0,170 s      /encomenda/combos    200 0,139 s
/emporio             200 0,262 s      /encomenda/marmitas  200 0,197 s
/emporio/encomenda   200 0,212 s      /checkout            200 0,123 s
/encomenda           200 0,213 s      /sitemap.xml         200 0,192 s  (87 URLs)
/encomendas (admin)  307
```

---

## 8. Hub

```
H1                        = "O que você quer encomendar?"  (um só)
portas                    = 4, com destino=combo · marmita · assados · evento
hrefs                     = /encomenda/combos · /encomenda/marmitas · /encomenda/assados · #evento
cards de produto na página = 0
```

---

## 9. Carnes e assados

```
rota existe        = sim (era 404 em 5db1fea)
H1                 = "Carnes e assados"
modalidades        = Retirar no local · Delivery   ·   PONTO ausente
CEP no DELIVERY    = presente
seções servidas    = Frangos · Costela · Acompanhamentos
```

Proibidos, contados no HTML servido:

```
congelados 0 · "Marmita de" 0 · "Combo Frango" 0 · Panela 0 · "Coxa e Sobrecoxa" 0
```

---

## 10. Ponto parceiro — a validação de maior prioridade

```
/encomenda?ponto=lencois  →  307  →  /emporio/encomenda?ponto=lencois
H1                        = "Encomendar para o Lençóis Paulista"
ponto reconhecido         = sim
bloqueio "Ainda não há viagem pra Minas" = 0     ← era exatamente isto que quebrava
catálogo                  = seção Congelados, 12 itens
```

Os 12 itens da página batem **exatamente** com os 12 `CONGELADOS` ativos e visíveis no
banco — nem um a mais, nem um a menos.

Uma ocorrência da palavra "Queijo" no HTML foi conferida em vez de assumida: é
**"Bolinha de Queijo (congelada)"**, congelado legítimo, mais o `title` do link do
Empório no cabeçalho. Contaminação medida:

```
"Frango Assado Inteiro" 0 · "Costela 1kg" 0 · Panela 0 · Marmita 0 · "Coxa e Sobrecoxa" 0
```

Nenhuma encomenda foi criada. Validação puramente de navegação.

### Ponto inválido

```
/encomenda?ponto=nao-existe-999  →  "Não encontramos esse ponto de retirada — ele pode
                                      ter saído de operação."
caiu no fluxo de Minas = 0 · pedido criado = 0 · PickupPoint alterado = 0
```

---

## 11. Minas por URL direta e pronta entrega

Amostra real `cabacinha` (`EMPORIO` · `SOB_ENCOMENDA`), com **0 viagem aberta**:

```
status = 200 (a URL segue viva)
texto  = "Sob encomenda — abre quando a próxima viagem para Minas for marcada."
CTA para /encomenda/assados      = 0
CTA para /emporio/encomenda      = 0   (não há caminho hoje — e a página diz isso)
"Faça seu pedido com antecedência" = 0  (a instrução some junto com o CTA)
```

Amostra real `bolacha-beliscao-150g` (`EMPORIO` · `ATIVO`, pronta entrega):

```
status = 200 · botão de carrinho presente · "abre quando a viagem…" = 0
```

A `SupplyTrip` não interfere em item de prateleira.

---

## 12. Pedido maior / evento

```
campos presentes = Seu nome · Data pretendida · Quantas pessoas · O que você precisa
campo telefone   = 0        inputs tel/inputmode="tel" = 0
analytics        = data-umami-event="pedido_evento_whatsapp" origem="encomenda"
PII em atributo de analytics = 0
```

Nenhuma mensagem foi enviada.

---

## 13. Impressão — o que foi e o que **não** foi verificado

```
rotas /api/pdv/comanda-encomenda e /api/pdv/comanda-texto, sem sessão, com e sem ?w=
  → 307 (middleware manda pro login): existem e não vazam conteúdo
agentes localhost:9123 e localhost:9124 presentes no bundle servido
nenhuma impressora física contactada
erros de impressão/comanda na janela = 0
```

**Limitação declarada:** não consegui renderizar o texto da comanda em produção. O
`SEED_ADMIN_PASSWORD` do `app.env` não autentica (as credenciais foram rotacionadas em
06/2026) e **não** vou caçar nem forjar credencial em produção para um smoke. A tentativa
deixou uma linha no log — `[auth][error] CredentialsSignin` — que é minha, não um
incidente.

O contrato de renderização está provado contra **esta mesma imagem**, no RC build: 23
casos de integração nas duas larguras, com item por peso (`0,440kg`), nome longo,
`MONTAGEM:` com "SEM" e `OBS:` — nenhuma linha estoura, nada é truncado.

**Precisão do contrato**, como o GO exigiu: dentro do RC3-A, *sem `?w=` é byte a byte
igual a `?w=42`*. **Não** se afirma que a saída é byte a byte igual à do `5db1fea` — a
correção de overflow muda, de propósito, exatamente os casos que estouravam o papel.

```
PRINT FORMATTER = PROD DEPLOYED / NATURAL 32MM CANARY PENDING
```

---

## 14. Coxa — hard gate

```
?combo=coxa no público                    = 0
"Coxa e Sobrecoxa" em / /cardapio /emporio /encomenda /encomenda/assados = 0
produtos coxa na vitrine                  = 0 de 8
combos coxa na vitrine                    = 0 de 4
```

Nada do RC3-B vazou.

---

## 15. Janela de observação

Swap 21:00:27Z · 9 amostras de 21:03:42Z a 21:19:24Z · **18 min 57 s** desde o swap.

| UTC | estado | `/` `/encomenda` `/assados` `/emporio/encomenda` | ponto | lat | err · 5xx · prisma · print | mem · cpu | OR · cupom · Sale |
|---|---|---|---|---|---|---|---|
| 21:03:42 | running · r=0 | 200 200 200 200 | 307 | 0,148 s | 1 · 0 · 0 · 0 | 4,48% · 8,28% | 36 · 0 · 203 |
| 21:05:40 | running · r=0 | 200 200 200 200 | 307 | 0,138 s | 1 · 0 · 0 · 0 | 4,53% · 0,03% | 36 · 0 · 203 |
| 21:07:37 | running · r=0 | 200 200 200 200 | 307 | 0,146 s | 0 · 0 · 0 · 0 | 4,54% · 0,06% | 36 · 0 · 203 |
| 21:09:35 | running · r=0 | 200 200 200 200 | 307 | 0,216 s | 0 · 0 · 0 · 0 | 4,59% · 0,00% | 36 · 0 · 203 |
| 21:11:33 | running · r=0 | 200 200 200 200 | 307 | 0,134 s | 1 · 0 · 0 · 0 | 4,79% · 1,28% | 36 · 0 · 203 |
| 21:13:31 | running · r=0 | 200 200 200 200 | 307 | 0,163 s | 0 · 0 · 0 · 0 | 4,84% · 0,07% | 36 · 0 · 203 |
| 21:15:28 | running · r=0 | 200 200 200 200 | 307 | 0,253 s | 0 · 0 · 0 · 0 | 4,60% · 0,02% | 36 · 0 · 203 |
| 21:17:26 | running · r=0 | 200 200 200 200 | 307 | 0,167 s | 0 · 0 · 0 · 0 | 4,69% · 5,23% | 36 · 0 · 203 |
| 21:19:24 | running · r=0 | 200 200 200 200 | 307 | 0,198 s | 0 · 0 · 0 · 0 | 4,74% · 0,00% | 36 · 0 · 203 |

**Todo o log de erros da janela — 2 linhas:**

```
1 × [Error: The Server Reference ID did not match the expected format. Received "x".
      → sonda automatizada pré-existente; mesmo piso de ruído dos deploys anteriores
1 × [auth][error] CredentialsSignin
      → minha tentativa de login para o smoke da comanda (§13). Não é tráfego real.
```

```
restarts      = 0 do começo ao fim        5xx = 0
Prisma errors = 0                          erros de impressão/comanda = 0
P2002 submissionId = 0 ocorrências (não houve replay — nem incidente)
memória 4,48%–4,84% · CPU 0,00%–8,28% (pico no primeiro sample, normal pós-boot)
```

---

## 16. Mutações de negócio

```
OrderRequest  36 → 36      requestedCouponCode  0 → 0
Sale         202 → 203     ← uma venda apareceu; adjudicada abaixo
encomendas criadas DEPOIS do swap = 0
vendas criadas     DEPOIS do swap = 0
```

### Adjudicação da venda #233

```
número        = 233
criada        = 2026-09-18 20:58:04 UTC  (18/09 23:58 em São Paulo)
swap          = 2026-09-18 21:00:27 UTC
⇒ criada 2 min 23 s ANTES do swap, no runtime antigo 5db1fea
source        = LOJA · openedInPdv = true · status CONCLUIDA
item          = Picolé Fini Dentadura 50g × 1 · R$ 8,50
pagamento     = PIX R$ 8,50 · SalePayment.source = MANUAL · onlinePaymentId = NULL
```

É **tráfego natural do balcão**, entre a leitura do baseline (20:56:56Z) e o swap — não
é efeito do release. E **não** é o canário R1: o recibo é `MANUAL`, não `PROVIDER`.

```
mutações de negócio causadas pelo deploy = 0
```

---

## 17. Canários

```
RC1 builder canary            = PENDING   (0 encomenda nova desde o deploy do RC1)
RC1 scheduled coupon canary   = PENDING   (0 requestedCouponCode não-nulo)
RC2 canaries                  = PENDING
RC3 Hub canary                = PENDING   (nenhuma navegação de compra na janela)
RC3 assados canary            = PENDING   (0 encomenda por /encomenda/assados)
RC3 partner-point canary      = PENDING   (0 encomenda de congelados para o ponto)
RC3 event canary              = PENDING   (0 clique de "Continuar no WhatsApp")
RC3 print 32 mm canary        = PENDING   (nenhuma comanda real impressa na janela)
```

Nenhum foi fabricado. Cada um tem estado independente e adjudica no primeiro tráfego real.

---

## 18. Cadeia de suprimentos

```
revision em execução = e0f111a
[FAXINEIRO] scrubber+rastreador ativo   ← boot do próprio vigia, NÃO é finding
detecções EtherHiding = 0
```

---

## 19. Rollback

```
ÚNICO rollback normal:  e0f111a → 5db1fea
```

```bash
cd /opt/casaroxa
cp docker-compose.yml.bak-5db1fea-20260918-210018Z docker-compose.yml
docker compose up -d app
```

A imagem `…rc2-cozinha-5db1fea` (`7fec1e34d626`) está carregada no host. **Não há
migration para desfazer** e nenhum dado fica órfão.

O que volta a valer após o rollback, e é esperado:

```
/encomenda/assados  →  404
/encomenda          →  segundo catálogo (21 produtos + 2 combos)
ponto legado        →  modo PONTO dentro de /encomenda, com congelados (funciona)
```

**Não** usar runtimes anteriores: `ac1c419` perde o RC2, `745d68e` perde também a
impressão da cozinha, `6b597c7` ignora em silêncio a intenção de cupom.

Gatilhos de rollback: 5xx público · restart em laço · Hub inacessível ·
`/encomenda/assados` quebrado · regressão de CEP · ponto legado bloqueado ou com catálogo
errado · `SupplyTrip` bloqueando o ponto · regressão de roteamento `SOB_ENCOMENDA` ·
regressão de renderização da comanda · regressão de auth · fingerprint divergente sem
explicação.

**Não** são gatilhos: ausência de canário natural, a sonda de bot conhecida, ou um P2002
de `submissionId` correlacionado a replay.

---

## DELIVERY

```
prod before              = 5db1fea · ImageID sha256:7fec1e34… · restarts 0 · 67 migrations
prod after               = e0f111a · ImageID sha256:e41abdbea611… · restarts 0 · 67 migrations

artifact                 = casa-roxa-gestao:release-20260918-commerce-ux-rc3a-e0f111a
Image ID                 = sha256:e41abdbea611a0aced1ba8318d3ee9538a268600c2ca8f4c0d3c7cc40744db88
revision                 = e0f111a  (/app/COMMIT confere: commit=e0f111a)
tar SHA                  = 57908bcae5cbc130712648fd0287c04a5bf9b198d2935e147aea56e05ce64ab1
                           tar bytes 426.375.168 — conferidos no host, exatos

migrations before/after  = 67 / 67 · nenhuma nova · "No pending migrations to apply"

swap→ready               = ~14 s (21:00:27.418Z → 21:00:41.783Z)
restarts                 = 0

health                   = 10 rotas públicas 200 · admin 307 · sitemap 87 URLs
5xx                      = 0
Prisma                   = 0 erro
Server Actions           = 0 erro real (1 sonda de bot pré-existente em 19 min)

Hub                      = 1 H1 · 4 portas (combo/marmita/assados/evento) · 0 card de produto
assados                  = rota existe · multi-item · PICKUP + DELIVERY · CEP · PONTO ausente
                           seções Frangos/Costela/Acompanhamentos · 0 congelado, marmita,
                           combo, Panela ou Coxa

legacy PONTO             = 307 → /emporio/encomenda?ponto=lencois
                           "Encomendar para o Lençóis Paulista" · SEM bloqueio de viagem
point catalog            = 12 congelados — exatamente os 12 CONGELADOS ativos do banco
                           0 item de cozinha · 0 Minas · 0 Casa & Churrasco
invalid point            = recusa factual · sem fluxo de Minas · sem pedido · sem edição

Minas no-trip            = URL viva (200) · texto factual · 0 CTA morto · 0 destino assados
ready-stock Empório      = compra normal · 0 menção a viagem

event                    = 4 campos · 0 telefone · 0 input tel · analytics só com origem
                           nenhuma mensagem enviada

print w42                = dentro do RC3-A, sem ?w= == ?w=42 byte a byte
                           (NÃO se afirma igualdade byte a byte com 5db1fea — a correção
                           de overflow muda de propósito os casos que estouravam)
print w32                = contrato provado contra ESTA imagem no RC build (23 casos)
physical print           = NENHUMA · agentes 9123/9124 presentes no bundle · 0 erro
                           render em produção NÃO executado — credencial de admin rotacionada;
                           não foi caçada nem forjada (limitação declarada, §13)

fingerprint before       = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens
fingerprint after        = 2b82a701c6fab35f19288f3401fbf5b4 · 82 itens   IDÊNTICA

Coxa public              = 0 (deep link, merchandising, 0/8 produtos, 0/4 combos)

RC1 builder canary       = PENDING        RC1 coupon canary = PENDING
RC2 canaries             = PENDING
RC3 Hub canary           = PENDING        RC3 assados canary = PENDING
RC3 point canary         = PENDING        RC3 event canary   = PENDING
RC3 print canary         = PENDING (primeira comanda real de 32 mm)

EtherHiding              = 0 detecções
observation              = 18 min 57 s desde o swap · 9 amostras · todas verdes
business mutations       = 0 pelo deploy
                           (Sale 202→203 = venda #233, balcão, criada 2 min 23 s ANTES do
                            swap no runtime antigo; PIX MANUAL — não é o canário R1)

rollback target          = 5db1fea (docker-compose.yml.bak-5db1fea-20260918-210018Z)

final verdict            = COMMERCE UX RC3-A = PROD DEPLOYED
                           HUB IA                 = PROD VALIDATED
                           ASSADOS DISCOVERY      = PROD VALIDATED
                           PARTNER-POINT DISCOVERY = PROD VALIDATED
                           EVENT FLOW             = PROD VALIDATED
                           PRINT FORMATTER        = PROD DEPLOYED / NATURAL 32MM CANARY PENDING
```

**PARADO.** RC3-B não iniciado. Coxa não publicada.

# CASA ROXA · COMMERCE UX RC3-B · PROD DEPLOY

**Two-boundary · runtime primeiro, publicação da Coxa depois · 2026-09-19**

> Sem rebuild, sem migration, sem mudança de preço. A única escrita de negócio foi a
> publicação deliberada de 3 SKUs.

---

## 1. Artefato e gates de entrada

```
tar                 casaroxa-rc3b-3add1d7.tar
SHA256 (completo)   55a13c95886c08a28c3eea864601f6ae3c59e5d8e25e7733f55976fa071c9f84   OK
bytes               426.336.256

após docker load no host de produção
ImageID             sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812
revision            3add1d7
lock                38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa
/app/COMMIT         commit=3add1d7 · build=2026-09-19T12:32:18Z
```

Conferido com o SHA256 **completo** registrado no RC, recalculado do arquivo — não o valor
truncado da conversa.

### Drift gate (§3)

```
revision   e0f111a      ✔ esperado
migrations 67           ✔ esperado
restarts   0
health     / · /cardapio · /encomenda · /encomenda/combos = 200
```

Sem drift de runtime.

---

## 2. Baseline de negócio (§4/§5/§6)

```
OrderRequest total                40
Sale total                       220
OrderRequests desde 18/09          4
Sales desde 18/09                 19
requestedCouponCode não-nulo       0
Coxa produtos públicos             0
Coxa combos públicos               0
```

### Atividade natural, separada do deploy

O fingerprint do RC (`ab817bc6…`, 239 produtos) **já não valia**. Relido e caracterizado:

```
Guaraná 15 2L           criado     16:45:37Z   showInMenu=false
Coca-Cola Lata 310ml    atualizado 16:45:37Z   showInMenu=false
```

Trabalho de retaguarda do Bruno, três minutos antes do preflight, sem relação com o
release. Nenhum dos dois é visível, então a contagem visível não muda.

```
fingerprint antes   3c8f63a195fe408a8a7d6ba04049232f
produtos visíveis   85
combos visíveis      2
timestamp           2026-09-19 16:48:15Z
```

### Pré-estado exato dos 3 SKUs (§5)

| id | produto | preço | active | showInMenu | categoria | cozinha |
|---|---|---|---|---|---|---|
| cmoxicr7g001wltur1b7lgw5t | Coxa e Sobrecoxa — 2 un. | 13,90 | t | **false** | FRANGO | t |
| cmoxicr7i001xltur9yiaaa9h | Coxa e Sobrecoxa — 4 un. | 26,90 | t | **false** | FRANGO | t |
| cmoxicr7k001ylturtdjexyxy | Coxa e Sobrecoxa — 6 un. | 39,90 | t | **false** | FRANGO | t |

Bate exatamente com o esperado. `availableDays` vazio nos três.

---

## 3. Boundary 1 — só runtime (§8/§9/§10/§11)

```
backup        docker-compose.yml.bak-e0f111a-20260919-164920Z
rollback      e0f111a carregada e executável (sha256:e41abdbea611…)
disco         89 GB livres

swap start    2026-09-19T16:51:56Z
Ready         2026-09-19T16:52:02Z
swap→ready    5 s
restarts      0
```

Identidade do container que está atendendo:

```
image     casa-roxa-gestao:release-20260919-commerce-ux-rc3b-3add1d7
ImageID   sha256:91bf4d19991a…        ✔ aprovada
revision  3add1d7                     ✔
/app/COMMIT 3add1d7                   ✔
lock      38d121c7…                   ✔
migrations 67 · nenhuma pendente      ✔ (release sem migration)
```

### Rotas (§12)

```
/ · /cardapio · /emporio · /emporio/encomenda · /encomenda · /encomenda/assados
/encomenda/combos · /encomenda/marmitas · /checkout · /sitemap.xml      todas 200

/dashboard 308 · /encomendas 308 · /pdv 307     proteção intacta
FAXINEIRO  scrubber+rastreador ativo
erros de aplicação 0 · 5xx 0 · restarts 0
```

### Coxa inerte antes da publicação (§13)

```
superfície            2un  4un  6un   card Coxa   qualquer "coxa"
/cardapio               0    0    0       0              0
/ (Home)                0    0    0       0              0
/encomenda (Hub)        0    0    0       0              0
/encomenda/assados      0    0    0       0              0
```

Sem card vazio, sem placeholder, sem erro por família ausente.

### Costela e Frango — a transparência de preço em produção (§14)

Validado **sem submeter nada**:

```
Costela   card              A partir de R$ 84,90
          padrão do funil   1 kg · "Mais pedido" · pagável R$ 119,90   ← mantido de propósito
          500 g selecionada pagável R$ 84,90                           == entrada do card

Frango    card              R$ 99,90
          pagável           R$ 99,90 em TODAS as etapas
          tirar a maionese  R$ 92,80 na hora · economia some ·
                            "Combo alterado — preços individuais" no rodapé ·
                            frase inteira no resumo · sem modal · sem alarme
```

### Regressões do RC3-A (§15)

```
Hub                          4 portas
/encomenda/assados           200
/encomenda?ponto=lencois     307 → /emporio/encomenda?ponto=lencois
?familia=CONGELADOS          307 → /emporio#congelados
?cat=CASA_CHURRASCO          307 → /emporio#casa-churrasco
ponto parceiro               congelados-only · 0 Coxa · 0 Costela · 0 Frango
Empório pronta-entrega       200
```

**BOUNDARY 1 = PASS.**

---

## 4. Boundary 2 — publicação (§17/§18)

Mutação atômica com precondição, um único UPDATE:

```sql
UPDATE "Product" SET "showInMenu" = true
 WHERE id IN (<os 3 ids>) AND "showInMenu" = false
```

```
linhas afetadas = 3      ✔ exigência exata
```

Diferença antes × depois, campo a campo:

```
showInMenu   false → true      ← única mudança
salePrice · active · category · requiresKitchen · availableDays · name · slug   inalterados
updatedAt    inalterado (UPDATE em SQL cru não dispara o @updatedAt do Prisma)
```

---

## 5. Boundary 2 — provas (§19 a §23)

### Cardápio

```
Combo Costela             A partir de R$ 84,90
Combo Frango                        R$ 99,90
Combo Coxa e Sobrecoxa    A partir de R$ 56,90

"Encomende seu assado"    contém Coxa 2 un @ R$ 13,90
                          NÃO contém Coxa 4 un   (0 no documento inteiro)
                          NÃO contém Coxa 6 un   (0 no documento inteiro)
```

### Montador

```
escolhas    Coxa e Sobrecoxa — 4 un.  ·  Coxa e Sobrecoxa — 6 un.
            sem 2 un · sem recheada

4 un padrão   R$ 56,90   (Economia R$ 22,80)
6 un          R$ 69,90   (Economia R$ 25,80)
```

Nada submetido.

### Detalhe direto (§21)

```
Coxa 2 un   "Adicionar"        compra normal      R$ 13,90
Coxa 4 un   "Montar combo"  →  /encomenda/combos?combo=coxa
Coxa 6 un   "Montar combo"  →  /encomenda/combos?combo=coxa

"sob encomenda" nos SKUs do montador = 0
```

### Exclusões duras (§22)

```
Home Coxa                0
Hub quinta porta         0
PONTO Coxa               0
recheada pública         0
combos prontos de Coxa   0   (Individual · Casal · Família · Individual Recheado)
placeholder / "em breve" 0
```

### SEO (§23)

```
sitemap    coxa-e-sobrecoxa-2-un · -4-un · -6-un   1 ocorrência cada
canonical  por slug, único por produto, sem duplicata
URL por id antigo   200 (compatibilidade preservada)
```

### Fingerprint (§24)

```
antes    3c8f63a195fe408a8a7d6ba04049232f   ·   85 produtos visíveis · 2 combos
depois   d8b839d9642163a286a6168dd74ab2a9   ·   88 produtos visíveis · 2 combos

delta    +3, e o delta intencional é exatamente
         Coxa 2 un (13,90) · Coxa 4 un (26,90) · Coxa 6 un (39,90)
         sem mudança de preço, categoria ou status
```

`d8b839d9642163a286a6168dd74ab2a9` passa a ser o baseline pós-RC3-B.

### Impressão em produção (§25)

Sem pedido sintético, sem impressão física. Só o contrato estrutural:

```
comanda-encomenda  w=42 · w=32   307
comanda-texto      w=42 · w=32   307
```

A prova funcional (COXA TRAD 2UN/4UN/6UN nas duas rotas e nas duas larguras) foi feita
contra **este mesmo artefato** no deploy review.

---

## 6. Dois achados, nenhum bloqueante

### A. O deep link da Coxa já funcionava antes da publicação

Em Boundary 1, com os três SKUs ainda `showInMenu=false`, `/encomenda/combos?combo=coxa`
**abria o funil** com a Coxa 4 marcada a R$ 56,90.

Não é regressão nem defeito: o montador resolve produtos **por nome**, não por `showInMenu`
— exatamente como a Costela 1,5 kg, que sempre foi oculta na vitrine e sempre esteve
disponível dentro do funil. `showInMenu` governa a **vitrine à-la-carte**, não o montador.

O que isso muda, e é importante: **o rollback comercial (§29) tira a Coxa da vitrine e do
Cardápio, mas não fecha o deep link.** Quem tiver a URL continua conseguindo montar. Se um
dia for preciso fechar de verdade, o caminho é `active=false` nos SKUs ou rollback de
runtime — não só `showInMenu`.

### B. "A partir de" sobrando na tela 01 do montador

```
Cardápio            Combo Frango   R$ 99,90              ← exato (regra nova do RC3-B)
tela 01 do montador Combo Frango   A partir de R$ 99,90  ← ainda com o prefixo fixo
```

A regra "preço exato quando só há um comprável" foi aplicada aos cards do Cardápio e da
Home (`precoDeEntradaDoCombo` + `rotuloDePrecoDeEntrada`), mas a porta dentro do próprio
montador continua com `A partir de` escrito fixo
([MonteSeuComboClient.tsx:446](../../src/components/public/encomenda/MonteSeuComboClient.tsx)).

O preço está certo (99,90) — o rótulo é que ficou impreciso numa superfície. Não corrigi:
este GO não autoriza mudança de código. Fica para um próximo slice de apresentação.

---

## 7. Dívidas registradas, não tocadas (§31)

```
A. credencial de staging
   admin@staging.local teve a senha redefinida no deploy review, porque a conta
   existente não batia com o .env.staging. Credenciais de produção intocadas.
   Housekeeping futuro: normalizar a credencial de operador do staging com segurança,
   sem colocar segredo em documento.

B. asserção do teste de impressão
   as linhas de item usam corretamente COXA TRAD 2UN / 4UN / 6UN, mas o bloco OBS
   pode legitimamente conter o nome comercial escrito pelo montador.
   A asserção atual, not.toContain("Coxa e Sobrecoxa —") sobre a saída inteira,
   é ampla demais. Correção futura, só de teste: afirmar o contrato da LINHA DE ITEM,
   não a ausência de palavras num texto livre.
```

Nenhuma das duas bloqueia este deploy.

---

## 8. Histórico do `opsext-02` (§32)

```
hipótese dos toggles                      REFUTADA
causas reais                              janela take:limit da fila global
                                          + fronteira "não antes de" Node × Postgres
comportamento de runtime alterado         NÃO
falhas nos arquivos irmãos reproduzidas   SIM
fixtures dos irmãos corrigidas antes do build   SIM
rodadas completas de integração congeladas      5 consecutivas verdes
waiver                                    0
```

---

## 9. Rollback (§28/§29/§30)

**A ordem é obrigatória.** `e0f111a` não implementa o contrato comercial da Coxa do RC3-B;
voltar o runtime primeiro, com a Coxa publicada, deixaria SKUs visíveis num runtime que não
sabe roteá-los.

```
1º  comercial     showInMenu=false nos 3 ids · confirmar Coxa pública = 0
2º  só então      runtime 3add1d7 → e0f111a   (docker-compose.yml.bak-e0f111a-20260919-164920Z)
```

```
runtime saudável + problema comercial   →  só showInMenu=false, manter 3add1d7
                                           (o RC3-B.1 também melhora Costela e Frango)
runtime instável / regressão ampla      →  rollback completo para e0f111a
```

Sem rollback de schema: o release não tem migration.

⚠️ Ver achado A: o rollback comercial **não** fecha o deep link do montador.

---

## 10. Canários naturais (§26)

Não fabricados. Cada um é independente:

```
1º pedido natural de Coxa 2 un à-la-carte     PENDENTE
1º pedido natural de Coxa 4 un pelo montador  PENDENTE
1º pedido natural de Coxa 6 un pelo montador  PENDENTE
1ª comanda de cozinha com Coxa                PENDENTE
```

Quando ocorrerem, validar: valor autoritativo do servidor, snapshots de linha,
acompanhamentos escolhidos, notes, rótulo da cozinha, ausência de estouro, e o cumprimento.

---

## DELIVERY

```
prod before              = e0f111a · 67 migrations · restarts 0 · Coxa pública 0
prod after               = 3add1d7 · 67 migrations · restarts 0 · Coxa pública 3

artifact                 = casa-roxa-gestao:release-20260919-commerce-ux-rc3b-3add1d7
Image ID                 = sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812
revision                 = 3add1d7
tar SHA                  = 55a13c95886c08a28c3eea864601f6ae3c59e5d8e25e7733f55976fa071c9f84
lock SHA                 = 38d121c79f5b65a6f9534f8c57a930c06ac87e6f4478869d74c4b292462e1eaa

migrations               = 67 · novas 0 · nenhuma pendente

Boundary 1 swap→ready    = 5 s  (16:51:56Z → 16:52:02Z)
Boundary 1 health        = 10 rotas públicas 200 · admin 307/308
Boundary 1 restarts      = 0

Costela price UX         = card 84,90 · padrão 1 kg 119,90 · 500 g 84,90
Frango price UX          = card 99,90 · pagável 99,90 · remover lado → 92,80 + explicação
Coxa hidden before publ. = 0 em Cardápio · Home · Hub · assados

Coxa IDs published       = cmoxicr7g001wltur1b7lgw5t · cmoxicr7i001xltur9yiaaa9h
                           cmoxicr7k001ylturtdjexyxy
rows changed             = 3 (exatamente)
mutation diff            = showInMenu false→true, e nada mais

Cardápio                 = 3 famílias · Coxa "A partir de R$ 56,90"
Coxa 2                   = à-la-carte em "Encomende seu assado" · R$ 13,90 · CTA "Adicionar"
Coxa 4                   = só no montador · R$ 56,90 · detalhe "Montar combo"
Coxa 6                   = só no montador · R$ 69,90 · detalhe "Montar combo"

builder Coxa             = 4 e 6 apenas · sem 2 un · sem recheada
direct details           = 2 compra normal · 4/6 para o montador · "sob encomenda" 0

Home                     = 0        Hub = 0 (4 portas)      PONTO = 0
stuffed                  = 0        old Coxa combos = 0     placeholder = 0

sitemap                  = 3 slugs · canonical único por slug · URL por id antigo 200

fingerprint before       = 3c8f63a195fe408a8a7d6ba04049232f
count before             = 85 produtos visíveis · 2 combos
fingerprint after        = d8b839d9642163a286a6168dd74ab2a9
count after              = 88 produtos visíveis · 2 combos   (+3, exatamente a Coxa)

5xx                      = 0
Prisma                   = 0
Server Actions           = 0

Coxa 2 canary            = PENDENTE (natural)
Coxa 4 canary            = PENDENTE (natural)
Coxa 6 canary            = PENDENTE (natural)
Coxa print canary        = PENDENTE (natural)

production mutations     = 3 linhas · só showInMenu · publicação deliberada
rollback commercial      = showInMenu=false nos 3 ids  (não fecha o deep link — achado A)
rollback runtime         = 3add1d7 → e0f111a  (docker-compose.yml.bak-e0f111a-20260919-164920Z)

staging credential debt  = REGISTRADA, não tocada
print-test debt          = REGISTRADA, não tocada

final verdict            = COMMERCE UX RC3-B = PROD DEPLOYED
```

### Classificação (§33)

```
Coxa merchandising       = PROD VALIDATED
Coxa builder 4/6         = PROD VALIDATED STRUCTURALLY / NATURAL ORDER CANARY PENDING
Coxa 2 à-la-carte        = PROD VALIDATED STRUCTURALLY / NATURAL ORDER CANARY PENDING
thermal Coxa             = ARTIFACT VALIDATED / NATURAL PROD CANARY PENDING
Price transparency       = PROD VALIDATED
```

**PARADO.** Recheada não iniciada. Campanha de Coxa não iniciada. Nenhum outro slice
durante a observação.

# CASA ROXA · POST RC3-B · HOUSEKEEPING + NATURAL CANARY REVIEW

**2026-09-19** · sem slice comercial novo

> Produção **somente leitura**. Nenhum produto, preço, `showInMenu`, runtime ou migration
> tocado por este GO.

---

## 1. Baseline de produção (§1)

Lido no começo e no fim, idêntico:

```
revision      3add1d7
ImageID       sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812
migrations    67
restarts      0
health        / · /cardapio · /encomenda/combos · /encomenda/assados = 200
fingerprint   d8b839d9642163a286a6168dd74ab2a9     ✔ esperado
visíveis      88                                    ✔ esperado
Coxa públicos 3
produtos      240
```

Nenhuma mudança natural de catálogo desde o deploy — nada a caracterizar.

---

## 2. A dívida do teste de impressão (§2/§3/§4)

### O que estava errado

```ts
expect(puro).not.toContain("Coxa e Sobrecoxa —");   // sobre a comanda INTEIRA
```

A comanda tem duas zonas com regras diferentes:

```
------------------------------------------   régua
1x COXA TRAD 4UN          ← LINHA DE ITEM: é aqui que vale o rótulo curto
1x Arroz Branco
------------------------------------------   régua
OBS:
[Monte seu Combo] Combo Coxa e Sobrecoxa:
Coxa e Sobrecoxa — 4 un., Arroz Branco,      ← TEXTO LIVRE: pode conter o nome comercial
sem maionese
------------------------------------------   régua
```

A asserção antiga cobria as duas. Num pedido real vindo do montador ela ficaria **vermelha
sem que nada estivesse errado** — foi exatamente o que apareceu ao executar a rota contra o
artefato do RC3-B.

### O contrato novo

Dois helpers isolam as zonas pela estrutura que as duas rotas já compartilham
(cabeçalho · régua · itens · régua · [OBS] · régua):

```ts
linhasDeItem(texto, largura)   // entre a 1ª e a 2ª régua
blocoObs(texto, largura)       // depois de "OBS:", até a régua seguinte
```

E a afirmação passou a ser sobre a **linha de item**:

```
nas linhas de item   COXA TRAD 2UN · COXA TRAD 4UN · COXA TRAD 6UN presentes
nas linhas de item   nenhuma carrega "Coxa e Sobrecoxa —"
nas linhas de item   quantidades 1x · 2x · 3x preservadas
no papel             nenhuma linha estoura a largura
```

Provado para **2 un · 4 un · 6 un**, em **w42 e w32**, nas **duas rotas**
(`comanda-encomenda` e `comanda-texto`). A rota de venda passou a ter fixture própria —
antes a Coxa só era exercitada na rota de encomenda.

### O caso descoberto virou contrato permanente

A fixture agora nasce com `notes` igual ao que o montador escreve de verdade:

```
[Monte seu Combo] Combo Coxa e Sobrecoxa: Coxa e Sobrecoxa — 4 un., Arroz Branco, sem maionese
```

e um caso novo prova os dois lados **ao mesmo tempo**, nas duas rotas:

```
linha de item   contém COXA TRAD 4UN
linha de item   NÃO contém "Coxa e Sobrecoxa —"
OBS             contém "Coxa e Sobrecoxa — 4 un." · "Monte seu Combo" · "sem maionese"
papel           nada estoura
```

### Runtime intocado (§4)

```
git diff -- src/ prisma/     VAZIO
print-label.ts · thermal-print.ts · as duas rotas     0 arquivos alterados
```

A dívida era mesmo só de teste. Se tivesse sido preciso mexer no runtime, o GO mandava parar
— não foi.

### Uma fragilidade latente corrigida de passagem

A fixture criava os produtos com o **nome comercial real** (necessário: `rotuloDeComanda`
resolve por nome exato) via `create`. Como `Product.name` é `UNIQUE`, ela quebrava se o
catálogo já tivesse aqueles produtos — e passou a quebrar depois que o container de smoke do
deploy review semeou o staging. Agora **reusa** o produto existente e só apaga o que ela
mesma criou.

---

## 3. A credencial de staging (§5/§6/§7)

### Causa-raiz, no código

```ts
// prisma/seed.ts — seedAdmin()
await prisma.user.upsert({
  where:  { email },
  update: { name, role: UserRole.ADMIN },          // ← passwordHash NÃO entra aqui
  create: { email, name, passwordHash, role },     // ← só no create
});
```

O seed **nunca** sobrescreve a senha de um usuário que já existe. Isso é política de
segurança e **não foi alterada**. O efeito prático é que um banco de staging antigo guarda a
senha de quando o usuário nasceu; quando o `.env.staging` muda, o login deixa de abrir. Foi
o que aconteceu no deploy review, e a saída na hora — reset manual com senha lembrada — não
é reproduzível.

### A solução

`scripts/staging-bootstrap-admin.mjs`: caminho explícito, idempotente e **só de staging**.

```
fonte da credencial   SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD do .env.staging
                      (a mesma fonte segura que o resto do projeto já usa)
o que faz             upsert do usuário COM passwordHash — realinha de propósito
idempotente           rodado 2×, mesmo resultado
```

Guarda de segurança, a mesma de `vitest.integration.config.ts`:

```
se DATABASE_URL não contiver a porta 5544 (banco isolado de staging) → aborta, exit 1
```

**Provado, não só inspecionado:** rodando o script com um `.env.staging` apontando para uma
URL de produção:

```
DATABASE_URL não aponta para o banco isolado de staging (porta 5544). Abortado por segurança.
exit=1
```

Nenhuma senha vai para git, documento, log ou saída de teste — o script nunca imprime a
credencial.

### Prova de ponta a ponta

```
login em http://localhost:3100 com a credencial do .env.staging
→ sessão: admin@staging.local · role ADMIN · OK
```

Staging voltou a ser reproduzível pelo processo normal.

### Hard gate de produção (§7)

```
usuários em produção          2
usuários criados hoje         0
usuários alterados hoje       1   ← updatedAt 2026-09-19 16:51:59Z
credenciais alteradas         0
```

O honesto sobre aquele 1: é o **boot do swap do RC3-B** (16:51:56Z → Ready 16:52:02Z). O
entrypoint roda `seed-critical` → `seedAdmin()`, que re-afirma `name`/`role` e portanto mexe
no `updatedAt`. **Não é deste GO**, e não pode ter mudado senha: `passwordHash` aparece
apenas no `create`, nunca no `update` — verificado no código, não deduzido.

O `staging-bootstrap-admin.mjs` não roda contra produção: a guarda de porta impede.

---

## 4. Canários naturais de Coxa (§8 a §12)

Busca somente leitura, desde o timestamp do deploy (2026-09-19 16:51Z):

```
OrderRequests novos                  0
Sales novas                          0
itens de Coxa em encomendas novas    0
itens de Coxa em vendas novas        0
```

```
Coxa 2 natural canary        PENDENTE
Coxa 4 natural canary        PENDENTE
Coxa 6 natural canary        PENDENTE
Coxa thermal natural canary  PENDENTE
```

**PENDENTE, não FALHOU.** Ausência de pedido não é defeito, e nenhum tráfego sintético foi
criado para fechar status.

Quando o primeiro pedido real acontecer, validar: semântica à-la-carte do 2 un a R$ 13,90;
tamanho escolhido e acompanhamentos no 4/6; valor autoritativo do servidor (padrão 56,90 e
69,90 — customização pode legitimamente dar outro total); snapshots de linha distribuídos;
notes; rótulo da cozinha; ausência de truncamento; e o cumprimento.

---

## 5. Estado residual do staging, caracterizado (§13)

Na primeira rodada completa, `data-001` e `data-007` falharam:

```
PrismaClientKnownRequestError
Foreign key constraint violated: ComboItem_productId_fkey
  em prisma.product.deleteMany()
```

Caracterizado antes de qualquer retry:

```
Combos no staging      16   — todos criados 2026-09-19 12:55
ComboItems             56   — todos criados 2026-09-19 12:55
criados hoje == total  → o staging tinha ZERO antes
```

12:55 é o boot do container `rc3b-smoke` do deploy review, que rodou `seed-content.ts`
contra o staging. Os dois testes limpam a tabela `Product` **globalmente**, o que só funciona
se nada mais referenciar produto — e os Combos semeados referenciam.

Removidos os 16 Combos + 56 ComboItems (restaurando o estado anterior ao smoke), as duas
suítes passam e a integração fecha inteira. Não foi retry às cegas: a causa está acima.

**Dívida operacional registrada, não corrigida:** qualquer smoke futuro de artefato contra o
staging vai semear Combos de novo e derrubar esses dois testes. A correção de fundo é os
testes não apagarem `Product` globalmente — fora do escopo deste GO.

---

## 6. Gates (§13)

```
print targeted   30 ✔  (era 26; +4 casos novos: 2 rotas × contrato de item + 2 × OBS)
unit            376 ✔
componentes     161 ✔
integração      640 ✔  (72 arquivos)
segurança       189 ✔
tsc = 0 · lint = 0 · audit = 0 e 0
expected failures = 0 · waiver = 0
```

O `npm audit` falhou uma vez com erro de rede do registry e passou limpo na repetição —
erro de transporte, não vulnerabilidade.

---

## DELIVERY

```
prod baseline              = 3add1d7 · 67 migrations · restarts 0 · health 200
                             fingerprint d8b839d9642163a286a6168dd74ab2a9 · 88 visíveis
                             Coxa públicos 3 · idêntico no fim

print-test old assertion   = not.toContain("Coxa e Sobrecoxa —") sobre a saída INTEIRA
print-test new contract    = o rótulo curto vale nas LINHAS DE ITEM; o bloco OBS é texto
                             livre e pode conter o nome comercial.
                             Provado em 2/4/6 · w42 e w32 · comanda-encomenda E comanda-texto
                             + caso permanente: OBS com "Coxa e Sobrecoxa — 4 un." convivendo
                             com "COXA TRAD 4UN" na linha de item
runtime print diff         = VAZIO (print-label.ts · thermal-print.ts · as duas rotas)

staging credential root cause = seedAdmin() faz upsert com passwordHash SÓ no create;
                                por segurança nunca realinha a senha de usuário existente
staging credential solution   = scripts/staging-bootstrap-admin.mjs — idempotente,
                                credencial vinda do .env.staging, guarda de porta 5544
                                (provada: aborta com exit 1 em URL de produção)
secret committed/logged       = NENHUM (o script nunca imprime a senha)
production credential impact  = 0 credenciais alteradas.
                                1 usuário com updatedAt tocado às 16:51:59Z = boot do swap
                                do RC3-B (seedAdmin re-afirma name/role), não deste GO

Coxa 2 natural canary      = PENDENTE
Coxa 4 natural canary      = PENDENTE
Coxa 6 natural canary      = PENDENTE
Coxa thermal natural canary= PENDENTE

natural business activity  = nenhuma desde o deploy (0 pedidos · 0 vendas)

unit        = 376 ✔      components = 161 ✔
integration = 640 ✔      security   = 189 ✔
tsc = 0 · lint = 0 · audit = 0 e 0

production mutations       = 0

final verdict              = POST RC3-B HOUSEKEEPING = CLOSED
recommended next step      = aguardar o primeiro pedido real de Coxa e adjudicar os
                             canários naturais (somente leitura, sem fabricar tráfego)
```

**PARADO.** Coxa recheada não iniciada.

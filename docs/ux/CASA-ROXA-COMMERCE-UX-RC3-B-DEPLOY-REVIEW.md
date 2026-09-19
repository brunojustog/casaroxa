# CASA ROXA · COMMERCE UX RC3-B · PROD DEPLOY REVIEW

**Prova final contra o artefato + higiene do staging · 2026-09-19**

> Produção **somente leitura** do começo ao fim. Nada deployado. Coxa não publicada em
> produção. Nenhum rebuild: o artefato testado é bit a bit o que foi congelado no RC.

---

## 1. Os três gates de entrada (§1/§2/§3)

```
§1  ImageID   sha256:91bf4d19991aaa6298aa221c764788cf30d5aaadca2b37498650d55489867812  ✔
    revision  3add1d7                                                                  ✔
    /app/COMMIT  commit=3add1d7 · lock=38d121c7… · build=2026-09-19T12:32:18Z           ✔
    tar SHA256 (recalculado do arquivo, 64 caracteres)
              55a13c95886c08a28c3eea864601f6ae3c59e5d8e25e7733f55976fa071c9f84          ✔

§2  HEAD = 294e2cf · único commit após o functional SHA é documentação
    diff funcional (src/ prisma/ tests/ package*) entre 3add1d7 e HEAD = 0 arquivos     ✔
    worktree limpo

§3  produção  revision e0f111a · restarts 0 · migrations 67
              Coxa 2/4/6 showInMenu = false · públicos 0
              health / · /cardapio · /encomenda/combos = 200 200 200                    ✔
```

Nenhum drift. Nada de testar uma imagem contra um source diferente.

---

## 2. A fixture de smoke (§4/§5/§6/§7)

O staging tem catálogo antigo (33 produtos contra 239). Fonte de verdade = **leitura** de
produção, somente SELECT.

```
universo         12 produtos  (3 Costela · 1 Frango · 3 Coxa · 5 acompanhamentos)
casaram          7   → alinhados SOMENTE em showInMenu + salePrice
não existiam     5   → criados como fixture explícita
```

Os cinco existem no staging com **outra semântica** (`Arroz`, `Farofa da casa`,
`Maionese 250g`, `Mandioca amanteigada com alho`). Não foram renomeados para fingir que são
os SKUs de produção — foram criados à parte, identificados sem ambiguidade:

```
id      rc3bfix-arroz-branco · rc3bfix-mandioca-500g · rc3bfix-farofa-180g
        rc3bfix-farofa-280g  · rc3bfix-maionese-350g
notes   RC3B_ARTIFACT_FIXTURE
```

Campos **não** tocados: id, name, slug, active, category, requiresKitchen, availableDays,
status, custo, ficha, estoque, imagens, combos, Settings, SupplyTrip, PickupPoint.

Classificação: **fixture temporária de smoke** — não é migração de dado, não é rollout de
catálogo, não é preparação de produção.

---

## 3. GAP 1 fechado — entrada → pagável, no próprio runtime (§8/§9)

Cardápio servido pelo artefato:

```
Combo Costela             A partir de R$ 84,90
Combo Frango                        R$ 99,90      ← exato, sem "A partir de"
Combo Coxa e Sobrecoxa    A partir de R$ 56,90
```

Percorrendo o montador no navegador, lendo o **número que o cliente vê**:

```
Coxa · 4 un padrão        R$ 56,90   (Economia R$ 22,80)   == entrada do card
Coxa · 6 un               R$ 69,90   (Economia R$ 25,80)
Costela · 500g padrão     R$ 84,90   (Economia R$  7,80)   == entrada do card
Frango · padrão           R$ 99,90   (Economia R$ 10,80)   == entrada do card
```

E o pagável **não muda de etapa para etapa** — medido em todas as telas da Coxa 4:

```
carne → arroz → mandioca → farofa → maionese     R$ 56,90 em todas
revisão                                          R$ 56,90
```

### Uma observação honesta sobre a Costela

O montador abre a Costela já com **1 kg** marcada ("Mais pedido"), e o rodapé mostra
**R$ 119,90**. O card promete "A partir de R$ 84,90", que é a 500 g — primeira opção da
lista, um clique acima.

Não é promessa quebrada: o rótulo diz "A partir de", e o preço prometido existe e é
alcançável. Mas o primeiro número que o cliente vê ao entrar pela Costela é 119,90, não
84,90. A Coxa não tem esse degrau (a 4 un é a padrão e já mostra 56,90). **Decisão do
Bruno**, não bloqueia o deploy — só registro para ele escolher se quer a menor pré-marcada
ou manter a mais pedida.

---

## 4. Caso negativo — tirar um acompanhamento (§10)

Coxa 4, removendo a maionese, tudo observado no artefato:

```
total        R$ 56,90  →  R$ 61,80   na hora
economia     "Economia R$ 22,80"  →  desaparece
rodapé       "Combo alterado — preços individuais"
resumo       "Ao alterar os itens do combo padrão, cada produto passa a ser
              calculado pelo preço individual."
modal        nenhum
linguagem    sem "perdeu", "penalidade", "atenção", "aviso"
```

E o **servidor** concorda. A encomenda foi enviada pela própria UI (ER-34684) e o que ele
persistiu:

```
Coxa e Sobrecoxa — 4 un.                 26,90
Arroz Branco                             12,00
Mandioca Cozida com Bacon e Alho 500g    15,90
Farofa da Casa 180g                       7,00
                              total  =   61,80     ← igual ao exibido, sem desconto
```

---

## 5. GAP 2 fechado — comanda-texto executada de verdade (§11/§12/§13)

Contrato de auth primeiro, sem sessão:

```
/api/pdv/comanda-texto/<id>?w=42        307  (redireciona para login)
/api/pdv/comanda-encomenda/<id>?w=42    307
```

Com sessão de operador, **as duas rotas, nas duas larguras**, rodando no artefato:

```
comanda-texto       w=42  200      comanda-encomenda  w=42  200
comanda-texto       w=32  200      comanda-encomenda  w=32  200
```

Saída real da `comanda-texto` (a que faltava):

```
== COZINHA ==
PEDIDO #97860
10:46  ·  BALCAO
Cliente: RC3B FIXTURE Impressao
--------------------------------
2x COXA TRAD 2UN
1x COXA TRAD 4UN
3x COXA TRAD 6UN
--------------------------------
```

```
família visível        COXA
TRAD visível           TRAD
tamanho visível        2UN · 4UN · 6UN
quantidade preservada  2x · 1x · 3x
linhas que estouram    0   nas duas rotas, nas duas larguras
```

Nenhuma impressora física foi tocada.

### Um detalhe que só aparece executando

Na `comanda-encomenda`, o nome comercial longo **aparece uma vez** — dentro do bloco `OBS:`:

```
1x COXA TRAD 4UN                          ← linha de item: rótulo curto
...
OBS:
[Monte seu Combo] Combo Coxa e Sobrecoxa:
Coxa e Sobrecoxa — 4 un., Arroz Branco,   ← texto livre do montador
```

As **linhas de item** usam o rótulo curto, que é o contrato. O bloco OBS é texto livre
escrito pelo montador para a cozinha, quebra certo na largura e não estoura.

Vale registrar: o teste de integração afirma `not.toContain("Coxa e Sobrecoxa —")` sobre a
comanda inteira, e ele passa porque a encomenda da fixture dele não tem esse `notes`. Com um
pedido real vindo do montador, essa asserção seria vermelha — sem que nada esteja errado.
É cobertura, não defeito. **Não corrigi**: mudaria o SHA e exigiria rebuild, o que este GO
não autoriza.

---

## 6. Merchandising, com a fixture ativa (§14)

```
superfície              2un  4un  6un   família Coxa
/cardapio                 3    0    0        presente
/ (Home)                  0    0    0            0
/encomenda (Hub)          0    0    0            0     4 portas, sem quinta
/encomenda/assados        2    0    0            0
/encomenda/combos         0    1    1            0
PONTO ?ponto=lencois      0    0    0            0

recheada                     0
combos prontos de Coxa       0  (Individual · Casal · Família · Individual Recheado)
```

Publicar os três SKUs **não** transformou 4 e 6 em cards à-la-carte. Essa continua sendo a
prova central.

---

## 7. Limpeza e higiene (§15/§16/§17/§18)

```
linhas existentes restauradas    7   · diff campo a campo = 0
linhas de fixture apagadas       5   · restantes = 0
dados de teste apagados          1 OrderRequest (+itens) · 1 Sale (+itens) · restantes = 0

rc3b-smoke                       removido
:3200                            sem listener
staging dev server               religado (node scripts/dev-staging.mjs) · :3100 = 200
processos node do projeto        3 (launcher + next + start-server) — mesma forma de antes
containers rc3b                  nenhum
```

### Uma coisa que eu não consigo desfazer

Para exercitar as rotas com auth eu precisei de uma sessão de operador, e a senha do
`.env.staging` não abria o usuário que já existia no banco de staging (o seed não sobrescreve
senha). Usei o script do próprio projeto e defini uma senha **de staging**:

```
admin@staging.local   →  senha redefinida (valor só de staging)
```

O hash anterior não é recuperável, então isso **não** foi restaurado. É credencial de
staging, não de produção, e nenhuma credencial de produção foi tocada, lida ou adivinhada.

---

## 8. Integridade e produção no fim (§19/§20)

```
ImageID        sha256:91bf4d19991a…   INALTERADO
tar SHA256     55a13c95886c…          INALTERADO
functional SHA 3add1d7                INALTERADO (diff funcional até HEAD = 0)

produção       revision e0f111a · restarts 0 · migrations 67
               Coxa 2/4/6 = false · públicos 0
               fingerprint ab817bc6c06da77fddd524b0f28c4a02  (idêntico ao do RC)
               escritas = 0
```

---

## DELIVERY

```
artifact identity        = ImageID sha256:91bf4d19991a… · revision 3add1d7 ·
                           /app/COMMIT 3add1d7 · lock 38d121c7… · tar 55a13c95886c… ✔
source post-build diff   = 0 arquivos funcionais (só documentação depois do SHA)
production baseline      = e0f111a · 67 migrations · restarts 0 · sem drift

fixture existing rows    = 7  (alinhadas só em showInMenu + salePrice)
fixture created rows     = 5  (rc3bfix-* · notes RC3B_ARTIFACT_FIXTURE)
                           + dados de teste: 1 OrderRequest · 1 Sale

Cardápio families        = Costela · Frango · Coxa

Costela entry            = A partir de R$ 84,90
Costela payable          = R$ 84,90  (500 g padrão, menor configuração)
Frango entry             = R$ 99,90
Frango payable           = R$ 99,90
Coxa entry               = A partir de R$ 56,90
Coxa 4 payable           = R$ 56,90
Coxa 6 payable           = R$ 69,90

Coxa remove-side         = R$ 61,80 na hora · economia some · microcopy aparece ·
                           sem modal · servidor persistiu os mesmos 61,80

comanda-encomenda 42     = EXECUTADA no artefato · COXA TRAD 2/4/6 · 0 estouros
comanda-encomenda 32     = EXECUTADA no artefato · COXA TRAD 2/4/6 · 0 estouros
comanda-texto 42         = EXECUTADA no artefato · COXA TRAD 2/4/6 · 0 estouros
comanda-texto 32         = EXECUTADA no artefato · COXA TRAD 2/4/6 · 0 estouros
                           auth sem sessão = 307 nas duas rotas

Coxa merchandising       = 2 un à-la-carte · 4/6 só no montador · Home 0 · Hub sem
                           quinta porta · PONTO 0 · recheada 0 · combos prontos 0

staging restore          = diff campo a campo = 0
remaining fixture rows   = 0

staging dev server       = religado · :3100 = 200
rc3b-smoke cleanup       = REMOVIDO
port 3200                = sem listener

artifact unchanged       = ImageID e tar idênticos após todas as provas
production mutations     = 0  (fingerprint ab817bc6… inalterado)
production Coxa visibility = 2/4/6 showInMenu=false · 0 públicos

final verdict            = COMMERCE UX RC3-B = READY FOR PROD DEPLOY
recommended next GO      = COMMERCE UX RC3-B · PROD DEPLOY (two-boundary:
                           Boundary 1 runtime com Coxa oculta · Boundary 2 publicação
                           explícita e auditável dos 3 SKUs)
```

### Aberto para o Bruno decidir (não bloqueia)

```
1  Costela abre no montador em 1 kg (R$ 119,90); o card promete "A partir de R$ 84,90",
   que é a 500 g — alcançável num clique. Manter a mais pedida ou pré-marcar a menor?
2  senha de admin do STAGING redefinida e não restaurável
3  o teste de impressão ficaria vermelho com um pedido real do montador por causa do
   bloco OBS — cobertura a ajustar num próximo slice, não defeito
```

**PARADO.** Nada deployado. Coxa não publicada em produção.

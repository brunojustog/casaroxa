# 108 — RC E-A · TAXONOMY COMPATIBILITY FOUNDATION · SCHEMA 57

**Data:** 2026-09-03 · **Status:** RC preparado — **NÃO deployado** · **Escopo:** foundation + read-compat apenas (E-B e Fase F fora)

## 1. Por que existe uma E-A separada (veredito real do E.1, doc 107 §16)

Lido do doc, não inferido do plano:

```
6b1633b + schema57 empty                = PASS  (migration sozinha é rollback-safe)
6b1633b + schema57 + CASA_CHURRASCO row = FAIL  (Prisma Client 56: "Value 'CASA_CHURRASCO' not found in enum
                                                 'ProductCategory'" → `/` e `/cardapio` HTTP 500, admin /produtos quebra)
```

Logo `6b1633b` **não é rollback seguro depois da ativação** (E-B cria rows CASA_CHURRASCO). A E-A existe para se tornar o
novo alvo de rollback **antes** de qualquer row existir: lê a categoria funcionalmente, não a grava, não reclassifica nada.

## 2. Base exata e port

```
source base       = 6b1633b (produção atual, schema 56, já contém DATA-056 submission idempotency)
branch            = rc/e-a-taxonomy-foundation   (worktree F:\tmp\rcx-rc-ea)
UX de origem      = ux/target-architecture @ 6e5794d (schema 57 em staging) — usada só como fonte de hunks
artefato          = construído SOMENTE do RC (nunca da branch UX)
```

### 2.1 Matriz de port (diff 6e5794d vs base UX pré-E, classificado hunk a hunk)

| Classe | Hunks na UX | Decisão E-A | Como entrou |
|---|---|---|---|
| SCHEMA FOUNDATION | `prisma/schema.prisma` (+enum `CASA_CHURRASCO`, +`Product.subcategory String?`), migration `20260903140000_data057_casa_churrasco_subcategory` | **PORTADO verbatim** | `git diff 6b1633b 6e5794d -- prisma/schema.prisma <migration>` → `git apply` (19 linhas, exatamente 1 migration) |
| READ COMPATIBILITY | `PRODUCT_CATEGORY_LABEL.CASA_CHURRASCO` (enums.ts); `CATEGORY_ORDER` do public-menu; `CategoryKey`+`CATEGORY_LABEL` do EncomendaClient; ready-check da IA atendente | **PORTADO** (mínimo) | edições pontuais; sem isso `getPublicMenu` **descartava a categoria silenciosamente** (`CATEGORY_ORDER.filter`) = item perdido = FAIL do ponto 12 |
| ACTIVATION (env gate `src/lib/taxonomy-activation.ts`, `writableCategories`, aliases do importer sob env) | — | **NÃO portado** | E-A usa composição hardcoded (§4); nenhuma flag/env nova |
| DATA RECLASSIFICATION (`scripts/data/reclassify-casa-churrasco.mjs`, `revert-*`, mapa de 13 IDs) | — | **NÃO portado** | fica para E-B; 0 updates nesta release |
| ADMIN WRITE (campo/datalist `subcategory` no ProductForm, filtro `subcategory`, `listProductSubcategories`, plumbing no service, importer map) | — | **NÃO portado** | subcategory não é gravável em E-A; coluna fica NULL |
| PUBLIC UX (4 famílias `FAMILY_OF_CATEGORY`, cards da Home, agrupamento por subcategoria no Cardápio/Empório, `catalog-taxonomy.ts`, Fase C/D inteiras) | — | **NÃO portado** | não existem em prod (6b1633b tem a Home/Cardápio antigos); nada disso é necessário para compat |
| COPY/POLISH (`pluralizeItens`, guard do `.0`) | — | **NÃO portado** | bug existe em 6b1633b mas não é compat; fica para o release UX |
| TEST | testes UX (fase C/D/E) | **NÃO portados**; novo `tests/integration/rc-ea-read-compat.test.ts` escrito para o RC | §7 |
| DOC | 102–107 | este doc 108 | — |

Arquivos alterados no RC (além da migration nova): `prisma/schema.prisma`, `src/lib/enums.ts`,
`src/server/services/public-menu.service.ts`, `src/components/public/encomenda/EncomendaClient.tsx`,
`src/server/ai/attendant.service.ts`, `src/schemas/product.schema.ts`, `src/components/products/ProductForm.tsx`.
Nenhum arquivo de checkout/order/sale/idempotência tocado.

## 3. Schema 57 · migration · zero reclassificação

```
migration nova (sobre 056)            = 20260903140000_data057_casa_churrasco_subcategory   (exactly 1)
conteúdo                              = ALTER TYPE "ProductCategory" ADD VALUE 'CASA_CHURRASCO';
                                        ALTER TABLE "Product" ADD COLUMN "subcategory" TEXT;
migration antiga de 612bda9 included  = NO
cherry-pick migration antiga          = NO
UPDATE/DELETE de dados na migration   = 0
```

### 3.1 Validação (DBs isolados, porta 5544)

| Cenário | Resultado |
|---|---|
| clean 0→57 (`casa_roxa_ea0`) | 57 migrations aplicadas; catálogo: enum `ProductCategory` com 9 valores incl. `CASA_CHURRASCO`; `Product.subcategory` `is_nullable=YES` |
| prod-like 56→57 (`casa_roxa_rc`, estava em 56 do RC anterior, com histórico semeado) | `Applying migration 20260903140000…` → 57 |

Contagens prod-like (antes → depois): **Product 8 → 8 · Sale 2 → 2 · OrderRequest 1 → 1** (zero perda).
Pós-migration: `subcategory IS NULL` = 8/8 · rows `CASA_CHURRASCO` = **0** · distribuição por categoria inalterada
(EMPORIO 5, FRANGO 3). Confirmado via `pg_enum`/`information_schema`, não só pelo Prisma schema.

### 3.2 Data mutation da E-A em produção (esperado e intencional)

```
Product category updates   = 0
Product subcategory backfill = 0
deletes                    = 0
production CASA_CHURRASCO rows after E-A = 0
```

Os carvões (3) e as panelas (10) permanecem `EMPORIO` até E-B.

## 4. Write prevention — read-compatible, write-not-exposed (sem feature flag)

Auditoria de todo caminho que grava `Product.category` em 6b1633b:

| Caminho | Como chega a categoria | E-A |
|---|---|---|
| `actions/products.ts` create/update → `product.service` | `productFormSchema.safeParse(raw)` | **refine hardcoded** recusa `CASA_CHURRASCO` ("A categoria Casa & Churrasco ainda não está ativada para cadastro.") — vale para request direto, não só para o `<option>` |
| `ProductForm` (UI) | `CATEGORIES = enumOptions(...)` | option **filtrada** da lista; na edição de uma row já CC (cenário pós-rollback) a option atual é mantida para o select não "cair" em FRANGO e corromper a row ao salvar outro campo — mas o servidor continua recusando a gravação com CC |
| `importers/xlsx-importer.ts` | `mapEnum(label, PRODUCT_CATEGORY_MAP) ?? "FRANGO"` | mapa **sem** alias CC (aliases ficaram na UX sob env) → nenhuma planilha produz CC (label desconhecido cai no default pré-existente) |
| `ai-action.service` / `tools.write.ts` | só `salePrice` (`update_product_price`) | não toca categoria |
| `recipe.service` / `recalculation.service` | só `totalCost` | não toca categoria |
| `prisma/seed.ts` | 0 refs a CASA_CHURRASCO | — |

`subcategory`: **nenhum** write exposto (form, filtro, service, importer não conhecem o campo). Rows produtivas ficam NULL.

## 5. Read compatibility com row CASA_CHURRASCO (o teste mais importante)

Fixture em DB isolado schema 57: `category=CASA_CHURRASCO`, `subcategory="Carvão"` (+ uma caçarola "Panelas de Ferro"),
executando o **RC E-A** (não a branch UX).

### 5.1 Serviços (`rc-ea-read-compat.test.ts`)

| Superfície | Resultado |
|---|---|
| `prisma.product.findUnique` / `getProductById` (admin detail) | lê `CASA_CHURRASCO` + `Carvão` |
| `getPublicMenu` (Home/Cardápio) | categoria presente, `label = "Casa & Churrasco"`, item **presente** (não some) |
| `getPublicMenuItem` (detalhe público) | ok; `getEmporioMenu` não vaza CC para o Empório |
| `listProducts` (admin list, todos e filtro `category=CASA_CHURRASCO`) | row retornada |
| `createPublicOrder` com item CC + item Empório (cart/checkout carrega o Product) | Sale criada com 2 itens, incluindo o CC |

### 5.2 HTTP real (`next dev` do RC, porta 3002, DB `casa_roxa_ea57http` com 2 rows CC)

| Rota | HTTP | Evidência |
|---|---|---|
| `/` | 200 | label "Casa & Churrasco" renderizado (Home antiga lista categorias, não todos os itens) |
| `/cardapio` | 200 | "HTTP-Carvão 4kg" e "HTTP-Caçarola de Ferro" presentes sob "Casa & Churrasco" |
| `/cardapio?cat=CASA_CHURRASCO` · `?cat=CONGELADOS` | 200 · 200 | item CC presente · Lasanha presente |
| `/cardapio/produto/<ccId>` | 200 | detalhe do carvão |
| `/emporio` | 200 | Queijo presente; carvão **ausente** (correto: CC não é Empório) |
| `/encomenda`, `/checkout`, `/meus-pedidos` | 200 | — |
| `/api/public/google-catalog`, `/api/public/meta-catalog` | ver §5.3 | — |
| `/produtos`, `/produtos/<ccId>`, `/produtos/novo`, `/pdv`, `/vendas`, `/encomendas` | 307 → `/login` | RBAC intacto; leitura admin provada em nível de serviço (login por senha não é feito pelo agente) |

```
500 = 0 · Prisma enum errors (log + bodies) = 0 · item silently lost = NO
```

### 5.3 Feeds de catálogo

| Feed | HTTP | Row CC | Nota |
|---|---|---|---|
| `/api/public/google-catalog` | 200 | ausente | filtro explícito `category in [EMPORIO, CONGELADOS]` (pré-existente) — exclusão estrutural, não crash. Incluir CC no feed é decisão de E-B/Marketing |
| `/api/public/meta-catalog` | 200 | **presente** | sem filtro de categoria; a row CC entra normalmente |

Erro de enum em ambos = 0.

## 6. Semântica de rollback futura (pós-E-B)

```
APP → E-A · DB permanece 57 · rows CASA_CHURRASCO permanecem
```

E-A trata essas rows **funcionalmente** (§5): aparecem no Cardápio sob o label humano, abrem no detalhe, entram no
carrinho/checkout, aparecem no admin. Não desaparecem, não quebram. O que E-A não faz é *criar* novas rows CC nem
expor subcategory — por isso é uma janela segura para virar alvo de rollback.

Rollback **da própria E-A** (se necessário): APP → 6b1633b com DB 57 = PASS, **desde que** nenhuma row CC exista —
garantido em E-A porque nenhum caminho de escrita a produz (§4). Nunca remover o valor do enum no Postgres.

## 7. Testes e gates

__TESTS__

## 8. D regression · admin/operação

O RC não toca `order-request.service`, `public-order.service`, `submission-idempotency.ts`, rotas `/api/public/order*`,
schemas de submissão, checkout, sales-event, cart. Os testes DATA-056 do próprio 6b1633b (`rc-submission-idempotency`,
`rc-route-replay`, `rc-salesevent-idempotency`) foram reexecutados no RC (§7). PDV/vendas/encomendas/stock/loyalty/R1/
capability/RBAC: cobertos pela suíte de integração baseline de 6b1633b reexecutada no RC; nenhum admin UX de B/C/D foi
puxado da branch.

## 9. Dependências · supply chain · identidade do artefato

__ARTIFACT__

## 10. Veredito

__VERDICT__

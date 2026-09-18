# CASA ROXA — COMMERCE UX RC1

**Tipo:** discovery + arquitetura de informação + desenho técnico.
**Status:** NADA implementado. NADA alterado em produção por este documento. Sem migration.
**Data:** 2026-09-18 · **Base de código:** branch `feat/combo-funnel`, runtime de produção `6b597c7`.
**Método:** leitura do código real (4 varreduras independentes) + censo do catálogo e das vendas em produção (somente `SELECT`, agregados, sem dado pessoal).

---

## 0. VEREDITO

| Frente | Classificação |
|---|---|
| Correções de UI/contrato já evidenciadas (SLICE 0) | `READY_FOR_IMPLEMENTATION` |
| Motor único de builders (SLICE A) | `READY_FOR_IMPLEMENTATION` |
| Home (SLICE B) | `READY_FOR_IMPLEMENTATION` (parte já commitada em `815c904`, não publicada) |
| Cardápio (SLICE C) | `READY_FOR_IMPLEMENTATION` |
| Encomenda hub (SLICE E) | `READY_FOR_IMPLEMENTATION` |
| Empório (SLICE D) | `NEEDS_BUSINESS_DECISION` (viagem a Minas + destino dos congelados) |
| Combo Coxa/Sobrecoxa (SLICE F) | `NEEDS_BUSINESS_DECISION` (preço fechado + porção da recheada) |
| Mudança de schema / migration | **NÃO NECESSÁRIA** em nenhum slice |

**Próximo GO recomendado:** `SLICE 0 + SLICE A` (correções + motor único), porque todo o resto depende do motor e as correções são independentes e de risco baixo.

---

## 1. CENSO — O QUE EXISTE HOJE

### 1.1 Rotas públicas (`src/app/(site)`)

| Rota | Arquivo | Natureza |
|---|---|---|
| `/` | `page.tsx` | Home contextual (`deriveCommerceContext`) |
| `/cardapio` | `cardapio/page.tsx` | Vitrine com abas de família + chips de categoria/subcategoria |
| `/cardapio/produto/[id]`, `/cardapio/combo/[id]` | detalhe | Aceita **slug ou id**; página indexável de TODO produto, inclusive empório |
| `/emporio` | `emporio/page.tsx` | Vitrine própria (categoria `EMPORIO` é excluída do cardápio) |
| `/emporio/encomenda` | `emporio/encomenda/page.tsx` | Encomenda atrelada a `SupplyTrip` (viagem a Minas) |
| `/encomenda` | `encomenda/page.tsx` + `EncomendaClient.tsx` | Catálogo em acordeão + data livre por lead time |
| `/encomenda/combos` | `combos/page.tsx` + `MonteSeuComboClient.tsx` | Funil guiado (9 telas) |
| `/encomenda/marmitas` | `marmitas/page.tsx` + `MonteSuaMarmitaClient.tsx` | Funil guiado (sábado) |
| `/checkout`, `/checkout/sucesso`, `/checkout/pagamento/[saleId]` | checkout | Venda imediata OU encomenda agendada |
| `/encomenda/[id]`, `/pedido/[id]` | rastreio | `noindex`, com gate de capability |

Serviços centrais: `public-menu.service.ts` (toda a leitura pública), `order-request.service.ts` (encomenda), `public-order.service.ts` (venda imediata), `supply-trip.service.ts`, `kitchen-schedule.ts`, `public-commerce.ts`, `catalog-taxonomy.ts`, `cart.ts`, `delivery-area.ts`, `analytics-events.ts`.

### 1.2 Censo do catálogo (produção, hoje)

Produtos **ativos e visíveis no cardápio**: 82.

| Família | Itens no cardápio |
|---|---|
| Empório | 51 |
| Congelados | 12 |
| Casa & Churrasco | 10 |
| **Refeição (frango + costela + acompanhamentos)** | **9** |

Ou seja: **89% do que o cliente vê em `/cardapio` é "levar pra casa"**; a comida de domingo — o que mais fatura — ocupa 9 linhas no fim da página.

Coxa/Sobrecoxa: 8 produtos cadastrados, **todos com `showInMenu = false`** (2/4/6 unidades com foto; "por kg" 44,90; "Recheada Assada" 49,90 por kg, sem foto).
Combos (entidade `Combo`): 14 ativos, só 2 visíveis (`Combo Costela 1kg` 119,90 e `Combo Frango` 99,90). Existem **4 combos de coxa já cadastrados e ocultos** (Individual 29,90 · Casal 49,90 · Família 69,90 · Individual Recheado 35,90).

### 1.3 Censo comercial (60 dias, vendas concluídas)

| Família | Receita |
|---|---|
| Combos | R$ 3.986 |
| Frango | R$ 3.046 |
| Costela | R$ 2.194 |
| Empório | R$ 1.994 |
| Congelados | R$ 1.421 |
| Acompanhamentos | R$ 980 |
| Casa & Churrasco | R$ 775 |
| Bebidas | R$ 171 |

- **Domingo = 74% da receita** (R$ 11.209, ticket R$ 99,20); sábado R$ 2.674 (ticket R$ 60,76).
- **Attach rate**: 86 pedidos com carne principal → só **25 (29%)** levaram acompanhamento e **7 (8%)** levaram bebida.
- Encomendas pelo site: 11 em 30 dias.

> **Ressalva metodológica (obrigatória):** a série é curta (~7 semanas de operação real) e enviesada pelo que está *visível* hoje. Os números acima sustentam **priorizar combos e attach**; não sustentam concluir que "empório vende pouco" — empório tem 51 itens visíveis e converte menos por item, o que é um dado de exposição, não de demanda. Tratar como **comportamento observado**, não como estratégia.

### 1.4 Testes existentes nessas áreas

Cobrem: `deriveCommerceContext` (estados da cozinha, fuso SP), taxonomia/subcategoria, idempotência de `createPublicOrderRequest`/`createPublicOrder` (incl. rota com CAPI/push 1×), capacidade/oversell, segurança de acesso guest, e o domínio puro dos funis (`precoCombo`, `distribuirDesconto`, `lerMontagemMarmita`).

**Sem cobertura:** `kitchen-schedule` como sujeito (só como fixture), `cart.ts`, `delivery-area.ts`, qualquer componente de `src/components/public/**` (a suíte de componentes só cobre admin/primitivas), `sitemap`/`robots`, `analytics-events.ts`, e o ramo de lead time de `/encomenda`. Não há E2E de navegador.

---

## 2. PROBLEMAS ENCONTRADOS (com evidência)

Ordenados por impacto comercial. Todos verificados no código; nenhum corrigido neste GO.

| # | Problema | Evidência | Efeito |
|---|---|---|---|
| P1 | **Delivery de `/encomenda` está quebrado.** O cliente não tem campo de CEP, mas o schema público exige CEP de Jaú para `DELIVERY` | `EncomendaClient.tsx:237-255` (payload sem `cep`) vs `order-request.schema.ts:128-136` | Quem escolhe entrega nessa tela recebe erro `"cep: No momento entregamos só em Jaú…"` e não consegue pedir |
| P2 | **"Pedido com pelo menos 0h de antecedência"** | `Settings.orderLeadTimeHours = 0` em produção; `encomenda/page.tsx:106` e `EncomendaClient.tsx:478`; `0 ?? 48 === 0` | Texto sem sentido na tela; `minDate` do input aponta para a hora corrente |
| P3 | **Cupom some no caminho agendado do checkout** | `CheckoutClient.tsx:477-505` (não envia `couponCode`) vs `:547` (envia no imediato) | Cliente vê desconto na tela, e a encomenda nasce sem ele |
| P4 | **Funis não têm porta de entrada** além da home | Nenhum link para `/encomenda/combos`/`/marmitas` no header, footer ou `/encomenda` | O ativo comercial mais forte fica escondido |
| P5 | **Duas URLs canônicas para o mesmo item** | `sitemap.xml/route.ts:56` usa `item.id`; `MenuItemCard.tsx:17` e feed Google usam `slug ?? id`; nenhuma `generateMetadata` declara canonical | Diluição de SEO |
| P6 | **Cardápio soterrado** | `CATEGORY_ORDER` (`public-menu.service.ts:266-276`) + censo 1.2 | 73 de 82 itens visíveis não são refeição |
| P7 | **"Promoção" sem promoção** | `HeroSidePanel` (`(site)/page.tsx`) estampa o selo `PROMOÇÃO` sempre que `heroPromo*` está preenchido | Hoje o card é "Monte seu combo", que **não é promoção** — claim artificial |
| P8 | **Campanha stale no topo** | Até 18/09 o hero exibia "AGOSTO É MÊS DE SORTEIO" apontando para `/sorteio` sem rifa aberta | Espaço nobre apontando para nada (já trocado em produção, mas a causa permanece: texto livre em `Settings`, sem validade) |
| P9 | **"só aos sábados" hard-coded** | `(site)/page.tsx:102` | Se a marmita mudar de dia, a home mente |
| P10 | **Empório fora do sitemap** e sem detalhe próprio | sitemap usa `getPublicMenu()` (exclui `EMPORIO`); cards linkam para `/cardapio/produto/...` | 51 itens sem indexação direta |
| P11 | **Viagem a Minas sem viagem** | `SupplyTrip`: **0 registros** em produção; `listOpenSupplyTrips` filtra `AGENDADA` + `cutoffAt > now` | A seção "sob encomenda" do empório não tem para onde enviar |
| P12 | **Casa & Churrasco carregado e nunca exibido em `/encomenda`** | `encomenda/page.tsx:31` carrega tudo que não é EMPORIO; `EncomendaClient.tsx:43-50` não tem `CASA_CHURRASCO` no `CATEGORY_ORDER` | Itens invisíveis por acoplamento entre query e array literal |
| P13 | **Feed Meta sem `CASA_CHURRASCO`** | `meta-catalog/route.ts:23-32` | `product_type = "Outros"` quebra conjuntos de anúncio |
| P14 | **Zero instrumentação dentro do cardápio** | Nenhum `data-umami-event` nos chips de família/categoria/subcategoria | Não dá para medir a jornada de descoberta |
| P15 | **Dois motores de data convivendo** | `/encomenda` usa lead time + `datetime-local` no fuso do navegador (`EncomendaClient.tsx:73-76`); checkout e funis usam slots de cozinha em SP | Respostas diferentes para "para quando?" |

---

## 3. ARQUITETURA-ALVO DE INFORMAÇÃO (TARGET IA)

Princípio: **a pergunta do site passa a ser "como você quer resolver sua refeição?"**. Catálogo vira consequência, não vitrine principal.

### 3.1 HOME

- **Propósito:** levar à decisão em um toque; status operacional presente mas discreto.
- **Seções (ordem):**
  1. `CommerceHero` enxuto: chip de status (compacto) + título curto + **2 CTAs** (primário = builder; secundário = cardápio/WhatsApp). Sem bloco textual longo.
  2. **Montadores** — Combo Costela, Combo Frango (e Marmita quando o dia permite), com foto real e preço de combo.
  3. "O que você procura hoje?" — famílias (descoberta secundária).
  4. Campanha/sorteio **somente quando ativo** (banner abaixo das famílias).
  5. Prova social (Google) + info prática.
- **Hierarquia de CTA:** builder > cardápio > WhatsApp.
- **Mobile:** cards empilhados, imagem 16:10, CTA de 48px dentro do card.
- **Fonte de dados:** `getPublicMenu` (fotos/preços), `MSC_*` (preço de combo), `getPublicCommerceContext` (status), `listOpenRaffles`.
- **Semântica do CTA por disponibilidade:**

| Estado (`deriveCommerceContext`) | Rótulo | Destino |
|---|---|---|
| `ABERTA` e há slot hoje | **Pedir pra hoje** | builder (data já sugere hoje) |
| `PAUSADA` (cardápio fechado) | **Encomendar** | builder |
| `FECHADA` com slots futuros | **Encomendar** + "próximo dia: sábado" | builder |
| Sem slots (`days = []`) | **Ver próximas datas** / WhatsApp | `/encomenda` ou WhatsApp |

### 3.2 CARDÁPIO (`/cardapio`) — vira "refeições"

- **Propósito:** jornada de refeição, não catálogo geral.
- **Seções:** 1) Monte seu Combo (Costela · Frango · Coxa) · 2) Monte sua Marmita · 3) Encomende seu assado (catálogo real de `FRANGO`/`COSTELA`/`SUINOS`) · 4) Acompanhamentos e bebidas.
- **Sai da vitrine:** Congelados, Empório, Casa & Churrasco (passam a viver em `/emporio`).
- **Não sai do site:** as URLs `/cardapio/produto/<slug|id>` **continuam existindo e indexáveis** — muda a descoberta, não o catálogo técnico.
- **Fonte:** `getPublicMenu()` com `CATEGORY_ORDER` reduzido às famílias de refeição + config dos builders.

### 3.3 EMPÓRIO (`/emporio`)

- **Propósito:** "o que posso comprar agora".
- **Seções:** 1) Congelados da casa · 2) Sabores de Minas (pronta entrega) · 3) Casa & Churrasco · 4) outros de pronta entrega · 5) **secundária**: "Não encontrou? Encomende para a próxima viagem a Minas" — renderizada **apenas se houver `SupplyTrip` aberta** (hoje não há).

### 3.4 ENCOMENDA (`/encomenda`) — vira hub

- **Propósito:** roteador de fluxo, não segundo catálogo.
- **Conteúdo:** 4 cards — Monte seu Combo · Monte sua Marmita · Carnes e assados (catálogo atual, que permanece como fluxo avançado) · Pedido maior/evento.
- **Recomendação de interação (mobile):** **cards**, não tabs nem wizard. Tabs escondem opção; wizard adiciona um passo antes do desejo.

### 3.5 BUILDERS

Jornada canônica única: **ESCOLHA → PERSONALIZE → PARA QUANDO → CONFIRA → SEUS DADOS**.
Dados pessoais **só no penúltimo passo** (já é o comportamento atual dos dois funis — preservar).

---

## 4. WIREFRAMES TEXTUAIS

### 4.1 Home — mobile (~390px)
```
┌─────────────────────────────┐
│ [logo]  Início Cardápio 🛒  │
├─────────────────────────────┤
│ ● Cozinha aberta · sáb 7–14 │  ← chip discreto, 1 linha
│ Assados fresquinhos          │  ← h1 curto
│ [ Pedir pra hoje → ]         │  ← CTA semântico
│ [ Ver cardápio ]  [WhatsApp] │
├─────────────────────────────┤
│ MONTE O SEU                  │
│ ┌─────────────────────────┐ │
│ │ [foto costela 16:10]    │ │
│ │ Combo Costela            │ │
│ │ costela + 4 acompanh.    │ │
│ │ a partir de R$ 84,90     │ │
│ │ [ Montar agora → ]       │ │
│ └─────────────────────────┘ │
│ ┌ Combo Frango … R$ 99,90 ┐ │
│ ┌ Marmita (só sábado)     ┐ │  ← condicional
├─────────────────────────────┤
│ O que você procura hoje?     │
│ [Congelados] [Empório] [C&C] │
├─────────────────────────────┤
│ 🎟 Sorteio da semana (se ativo)│
│ ⭐ Avaliações Google          │
│ 📍 Onde · ⏰ Horário · Como   │
└─────────────────────────────┘
```

### 4.2 Home — desktop
```
┌──────────────────────────────────────────────────────────┐
│ chip status        │                                      │
│ h1 + 2 CTAs        │   [ foto do combo / campanha ativa ] │
├──────────────────────────────────────────────────────────┤
│ MONTE O SEU                                               │
│ [ Combo Costela ] [ Combo Frango ] [ Marmita (sáb) ]      │  ← 3 col
├──────────────────────────────────────────────────────────┤
│ O que você procura hoje?  [4 cards de família]            │
│ Sorteio (se ativo) · Avaliações · Info                    │
└──────────────────────────────────────────────────────────┘
```

### 4.3 Cardápio — mobile
```
┌─────────────────────────────┐
│ Cardápio                     │
│ ● Cozinha aberta hoje        │
├─────────────────────────────┤
│ 1. MONTE SEU COMBO           │
│ [Costela] [Frango] [Coxa]    │  ← carrossel/stack de 3
├─────────────────────────────┤
│ 2. MONTE SUA MARMITA         │
│ [ card marmita · sáb ]       │
├─────────────────────────────┤
│ 3. ENCOMENDE SEU ASSADO      │
│ [Frango inteiro R$54,90]     │
│ [Costela 1kg R$79,90] …      │  ← MenuItemCard atual
│ [ Ver todos os assados → ]   │
├─────────────────────────────┤
│ 4. ACOMPANHAMENTOS E BEBIDAS │
│ [Arroz] [Mandioca] [Farofa]  │
│ [Maionese] [Bebidas]         │
├─────────────────────────────┤
│ Quer levar pra casa?         │
│ [ Ir ao Empório → ]          │  ← ponte, não catálogo
└─────────────────────────────┘
```

### 4.4 Empório
```
┌─────────────────────────────┐
│ Empório — pronta entrega     │
│ 1. CONGELADOS DA CASA        │
│ 2. SABORES DE MINAS          │
│ 3. CASA & CHURRASCO          │
│ 4. OUTROS                    │
├─────────────────────────────┤
│ (só se houver viagem aberta) │
│ Não encontrou?               │
│ Encomende para a próxima     │
│ viagem a Minas — até <data>  │
│ [ Ver lista da viagem → ]    │
└─────────────────────────────┘
```

### 4.5 Encomenda hub
```
O que você quer encomendar?
[ 🍖 Monte seu Combo   → /encomenda/combos ]
[ 🍱 Monte sua Marmita → /encomenda/marmitas ]
[ 🔥 Carnes e assados  → catálogo de encomenda ]
[ 🎉 Pedido maior / evento → formulário curto → WhatsApp ]
```

### 4.6 Combo builder (mantido, com resumo sticky)
```
← Combo Costela            Etapa 2 de 6
▓▓▓▓░░░░░░░░
Quanto de arroz?
Deixamos a sugestão marcada.
[foto] Arroz Branco · porção        ✔
       + R$ 12,00
       ⭐ Sugerido para 1 kg de costela
[ Não quero arroz ]
▸ Seu combo até agora
──────────────────────────────
Total do combo R$ 91,90 [ Continuar ]   ← sticky
```

### 4.7 Marmita builder
```
← Monte a sua marmita      Etapa 3 de 6
Quer maionese?
[foto maionese] Quero maionese  ✔  (incluso)
[foto pote vazio] Sem maionese
──────────────────────────────
Total da marmita R$ 28,00 [ Continuar ]
```

---

## 5. ARQUITETURA DE COMPONENTES

Base: **reutilizar o que existe**; criar pouco.

| Componente | Situação | Papel no alvo |
|---|---|---|
| `monte-ui.tsx` (`c`, `fmt`, `ICONES`, `Svg`, `Tile`, `TotalVal`, `PortaFoto`, `Lista`) | **existe** (extraído em `31e9582`) | Base visual dos dois builders |
| `MonteSeuCombo.module.css` | existe | Folha única dos builders (porte do protótipo) |
| `BuilderShell` | **novo** | Máquina de passos, URL `?etapa=`, rascunho, guardas, resumo, data, dados, envio |
| `BuilderConfig` (dado) | **novo**, em `src/domain/builders/*` | Descreve cada builder (ver §6) |
| `MontadorCard` | **existe** (home, commit `815c904`) | Card de entrada nos builders (home, cardápio, hub) |
| `KitchenChip` / `AvailabilityChip` | existe (home) | Status discreto, reaproveitado no cardápio |
| `MenuItemCard` / `MenuItemDetail` | existe | Seções 3 e 4 do cardápio e empório, sem mudança de contrato |
| `SubcategorySelect`, `catalog-taxonomy` | existe | Empório (agrupamento) |
| `CartProvider` e checkout | existe | Inalterados nos slices propostos |
| `SectionHeader` | novo, trivial | Título + chip + link "ver todos" |

---

## 6. BUILDER ENGINE — DESENHO

**Arquitetura atual**
- `MonteSeuComboClient.tsx` (~1.000 linhas) e `MonteSuaMarmitaClient.tsx` (~850 linhas).
- Peças **já compartilhadas**: `monte-ui.tsx` + CSS module.
- Peças **duplicadas** (≈70% do corpo): máquina de etapas com `?etapa=` + `pushState`; `Draft` + `reached`; `localStorage`; guardas de navegação; cabeçalho/progresso; resumo recolhível + aside; revisão com "Alterar"; extras com stepper; tela de data (dias + horário); tela de dados (nome, WhatsApp, retirada/entrega, CEP, observação); montagem de `notes`; `submissionId`; POST; `trackLead`.
- Preço: **combo** = `src/domain/monte-seu-combo.ts` (`precoCombo`, `distribuirDesconto`, testado); **marmita** = preço fixo do produto, sem módulo.
- Disponibilidade: ambos usam `generateKitchenDays` no server component; marmita filtra por `availableDays`.
- Submissão: ambos criam `OrderRequest` via `POST /api/public/order-request`; combo manda `monteSeuCombo` (servidor recalcula preço); marmita manda linhas de produto.

**Abstração-alvo (a menor sustentável)**

```
BuilderShell (1 componente client)
   ├── consome BuilderConfig (objeto TS, versionado no repo)
   ├── usa monte-ui + CSS module (inalterados)
   └── delega:
         preço        → estratégia do config (combo | fixo)
         validação    → schema Zod já existente + regras do config
         disponibilidade → dias/slots vindos do server component (availableDays ∩ kitchen)
         submissão    → mapper do config → payload de /api/public/order-request
```

Formato do config (data-driven **em código**, sem banco):

```ts
type BuilderConfig = {
  id: "combo" | "marmita";
  rota: string;                 // /encomenda/combos
  titulo: string;               // "Monte seu combo"
  ancora: {                     // 1º passo: a proteína/mistura
    tipo: "porta" | "lista";    // combo tem tela 01 (portas); marmita entra direto
    familias: AncoraFamilia[];  // costela | frango | coxa …
  };
  grupos: OptionGroup[];        // acompanhamentos
  extras: AddonGroup[];         // bebidas, sobremesa, porções extras
  preco:
    | { modo: "combo"; tabela: Record<string, { comboCents: number; padrao: … }> }
    | { modo: "fixo" };         // marmita: preço do produto
  agenda: { restringePor: "availableDays" | "cozinha" };
  envio: { prefixoNotes: string; formato: "combo" | "linhas" };
};

type OptionGroup = {
  key: string;                  // arroz | maionese …
  pergunta: string;             // "Quanto de arroz?" | "Quer arroz?"
  tipo: "escolha-unica" | "sim-nao";
  opcoes: { produto: string; selo?: "sugerido" }[];
  permiteRemover: boolean;      // "Não quero arroz"
};
```

**Responsabilidades (alvo)**

| Responsabilidade | Onde fica | Por quê |
|---|---|---|
| Preço | `src/domain/*` (puro, testado) | Já é assim no combo; servidor é a autoridade |
| Validação | Zod (`order-request.schema.ts`) + regras do config | Servidor nunca confia no cliente |
| Disponibilidade | Server component (kitchen ∩ `availableDays`) | Fuso e cutoff já resolvidos em `kitchen-schedule` |
| Submissão | Mapper por config → `createPublicOrderRequest` | Serviço já aceita linhas de produto e o bloco de combo |

**Opções avaliadas**

| Opção | Veredito |
|---|---|
| **Config em TS (recomendada)** | Zero migration, versionada, testável, review no PR. Trocar preço/ordem = 1 arquivo |
| Config no banco + admin | Boa quando o Bruno quiser editar sozinho. Custo: schema + tela + validação. **Adiar** |
| Componente React reusável sem config | Vira props gigante; repete o problema |
| Framework genérico de builders | Complexidade sem demanda — **rejeitado** |

---

## 7. COXA/SOBRECOXA — GAP ANALYSIS

| Item | Situação | Classificação |
|---|---|---|
| Produtos assados (2/4/6 un., por kg, recheada) | Existem, ativos, **ocultos** | `configuration gap` (dado) |
| Preço de combo | Existem 4 combos ocultos (29,90 / 49,90 / 69,90 / 35,90 recheado) como referência | `NEEDS_BUSINESS_DECISION` (preço fechado no builder) |
| Variante "tradicional × recheada" | Suportado pelo modelo (são produtos distintos) | `already supported` |
| Recheada vendida **por kg** | Builder precisa de porção fechada | `NEEDS_BUSINESS_DECISION` |
| Foto da recheada | Não existe | `configuration gap` |
| Acompanhamentos | Mesmos 4 do combo | `already supported` |
| Disponibilidade | Sem `availableDays` → todo dia de cozinha | `already supported` |
| Estoque | `StockMovement` é por **ingrediente**; builder não baixa estoque | `already supported` (nada a fazer) |
| Representação no pedido/admin/cupom | Linhas de produto (igual ao combo atual) | `already supported` |
| Builder aceitar 3ª família | Hoje é `costela | frango` no código | `frontend-only gap` (resolvido pelo SLICE A) |
| Schema | — | **sem `schema gap`** |

---

## 8. MUDANÇAS DE DADOS

```
schema change required      = NÃO
DB migration required       = NÃO
catálogo/config             = SIM (fotos da coxa recheada; preço fechado dos combos de coxa;
                                   showInMenu se a coxa também for vendida avulsa;
                                   Settings.orderLeadTimeHours ≠ 0 OU esconder o texto)
admin changes               = OPCIONAL (não há tela para orderLeadTimeHours hoje;
                                   PickupPoint também não tem CRUD)
analytics changes           = SIM (eventos novos, ver §9)
```

Nenhum slice proposto exige `ALTER TABLE`. Se no futuro o Bruno quiser editar os builders sozinho, aí sim entra schema (config no banco) — **fora deste GO**.

---

## 9. ANALYTICS · SEO · MOBILE · PERFORMANCE · ACESSIBILIDADE

**Analytics.** Infra já cobre Pixel + GA4 + Umami com fila de retry e CAPI deduplicado (`lead-<id>`, `purchase-<id>`). Padrão existente: `snake_case` no Umami com propriedade `familia` (`montador_click`, `category_click`). Eventos a acrescentar, seguindo esse padrão (sem duplicar o que já existe):

| Evento | Onde |
|---|---|
| `montador_click` + `familia=costela|frango|coxa|marmita` | já existe na home; **reusar** no cardápio e no hub, mudando só `origem` |
| `builder_step` + `{builder, etapa}` | cada avanço no `BuilderShell` |
| `builder_removeu_item` + `{builder, item}` | "Não quero X" (sinal de margem) |
| `builder_extra_add` + `{builder, item}` | upsell aceito |
| `builder_data_escolhida` + `{builder, hoje: true|false}` | mede o pedido para o mesmo dia |
| `builder_concluido` | complementa `trackLead` (que já dispara Lead/CAPI) |

**SEO.** Regras: (1) nenhuma URL de produto morre; (2) declarar `canonical` em `/cardapio/produto/[id]` e `/cardapio/combo/[id]` usando `slug`; (3) alinhar sitemap para `slug ?? id`; (4) incluir `/emporio` e `/encomenda/*` no sitemap; (5) `ItemList`/`Product` JSON-LD é oportunidade (hoje só existe `Restaurant`); (6) ao tirar Congelados/C&C da vitrine do cardápio, manter link interno a partir do `/emporio` e da home para não perder profundidade de crawl.

**Mobile (360/390/430).** Alvos: card 16:10 com CTA de 48px; resumo sticky com total à esquerda e botão à direita (já implementado nos builders); chips de opção com toque ≥44px; data em lista vertical (não date-picker nativo); evitar drawer para seleção principal.

**Performance.** Todas as rotas são `force-dynamic`; `/cardapio` faz 5 queries por request. A nova seção de builders **não** adiciona query (usa o menu já carregado). Ganho esperado: a vitrine de refeição carrega menos cards que a atual de 82 itens. Manter `unoptimized` nas imagens (padrão atual) e `loading="lazy"`.

**Acessibilidade.** Builders usam `input[type=radio]` + `label`, foco visível e `aria-label` nos steppers — preservar. Pendências conhecidas: contraste do chip âmbar sobre branco e `aria-live` no total quando muda.

---

## 10. SLICES DE IMPLEMENTAÇÃO

| Slice | Escopo | Depende de | Risco | Testes | Rollback |
|---|---|---|---|---|---|
| **0 — Correções** | P1 (CEP em `/encomenda`), P2 (texto 0h), P3 (cupom no agendado), P9 (texto do sábado), P12 (C&C invisível) | — | Baixo | Unit de `delivery-area`; integração do payload de encomenda com CEP; teste do ramo de lead time | Swap de imagem |
| **A — Motor único** | `BuilderShell` + `BuilderConfig`; combo e marmita passam a usar o shell; sem mudança visual | 0 | **Médio** (coração comercial) | Domínio já testado; + testes de componente do shell (passos, remover item, persistência) e 1 integração ponta a ponta por builder | Swap de imagem; funis atuais ficam no git |
| **B — Home** | Hero enxuto, CTA semântico por disponibilidade, cards dos montadores, sorteio abaixo, sem selo "Promoção" indevido | A (para o 3º card) | Baixo | Componente da home; smoke visual | Swap |
| **C — Cardápio** | 4 seções; sai Congelados/Empório/C&C da vitrine; canonical + sitemap por slug | A, B | **Médio-alto** (SEO) | Teste de `getPublicMenu` por família; sitemap; canonical | Swap + `CATEGORY_ORDER` de volta |
| **E — Encomenda hub** | 4 cards; catálogo atual vira "Carnes e assados" | A | Baixo | Componente + link interno | Swap |
| **D — Empório** | Seções de pronta entrega; viagem só se aberta; `/emporio` no sitemap | Decisão do §11 | Médio | `getEmporioMenu`; render condicional de viagem | Swap |
| **F — Coxa/Sobrecoxa** | 3ª família no builder + dados (foto, preço, porção) | A + decisão do §11 | Baixo | Preço no domínio; integração de pedido | Remover família do config |
| **G — Analytics e polimento** | Eventos do §9, acessibilidade, `Product` JSON-LD | B, C, E | Baixo | Unit de analytics | Swap |

---

## 11. DECISÕES DE NEGÓCIO NECESSÁRIAS

Só o que **não** dá para descobrir no código ou nos dados:

1. **Combo de Coxa/Sobrecoxa — preço fechado.** Referência dos combos ocultos: Individual R$29,90 · Casal R$49,90 · Família R$69,90 · Individual Recheado R$35,90. Mantemos esses valores no builder?
2. **Coxa recheada — porção.** Hoje é "por kg" (R$49,90/kg). No builder precisa de porção fechada (ex.: 500g). Qual porção e preço?
3. **Congelados — onde ficam.** Recomendo **mover a vitrine** para `/emporio` mantendo o tipo de encomenda `SEMANAL` (não `EMPORIO`), porque o tipo `EMPORIO` amarra a data à viagem a Minas e pula a validação do ponto parceiro. Confirma?
4. **Viagem a Minas.** Não há nenhuma viagem cadastrada. A seção "sob encomenda" deve (a) sumir enquanto não houver viagem, ou (b) virar lista de interesse por WhatsApp?
5. **Pedido maior/evento.** Formulário curto no site (nome, data, quantidade, o que precisa) e depois WhatsApp, ou WhatsApp direto?
6. **Antecedência.** Está em 1h (aplicado a pedido seu). Confirmar, e dizer se quer horários de 30 em 30 minutos em vez de 1 em 1 hora.

---

## 12. RISCOS DE UX E MITIGAÇÃO

| Risco | Mitigação |
|---|---|
| Deep links quebrados (`?familia=CONGELADOS` etc.) | Manter a rota respondendo; redirecionar família movida para `/emporio` |
| Regressão de SEO ao esvaziar o cardápio | URLs de produto intactas; canonical por slug; `/emporio` no sitemap; links internos cruzados |
| Carrinho incompatível | Nenhum slice altera `cart.ts` nem o checkout |
| Bug de estado no builder unificado | SLICE A não muda visual nem regra de preço; testes de componente antes; dois funis reais no staging |
| Disponibilidade divergente | Uma única fonte (`kitchen-schedule`) alimentando home, cardápio e builders; `/encomenda` passa a exibir o mesmo texto |
| Perda de analytics | Eventos novos são aditivos; `trackLead`/CAPI intactos |
| Operação não acompanhar | Comanda da cozinha já imprime a montagem; nada muda no admin |
| Otimizar para 7 semanas de dados | Combos/attach viram hipótese medida por evento, não verdade absoluta (§1.3) |

---

## 13. ANTES → DEPOIS

| Página | Hoje | Alvo |
|---|---|---|
| **Home** | Bloco textual grande + card com selo "Promoção" que não é promoção; sorteio já esteve stale no topo | Status discreto, 2 CTAs, 2–3 cards de montador com foto real; campanha só quando ativa |
| **Cardápio** | 82 itens, 89% "levar pra casa"; refeição soterrada | 4 seções de refeição; empório/congelados/panelas viram ponte para `/emporio` |
| **Empório** | Vitrine única; "sob encomenda" sem viagem cadastrada; fora do sitemap | Pronta entrega primeiro, em 4 blocos; viagem só quando existir; indexável |
| **Encomenda** | Segundo catálogo, delivery quebrado por falta de CEP, "0h de antecedência" | Hub de 4 caminhos; catálogo vira o fluxo avançado; textos corretos |
| **Builders** | Dois clientes quase iguais (~1.850 linhas somadas) | Um shell + dois arquivos de configuração; 3ª família (coxa) vira config |

---

## 14. ENTREGA FINAL (resumo pedido no GO)

```
current architecture   = §1 (rotas, serviços, censo de catálogo e vendas, testes)
target IA              = §3 (Home, Cardápio, Empório, Encomenda, Builders)
combo builder current  = §6 (9 telas, preço no domínio, envio por config do servidor)
marmita builder current= §6 (mesma máquina, preço fixo, só sábado)
reusable builder target= BuilderShell + BuilderConfig em TS (sem banco)
Coxa/Sobrecoxa support = §7 — configuração + 2 decisões de negócio; sem schema
schema change required = NÃO
migration required     = NÃO
SEO impact             = §9 (canonical, sitemap por slug, /emporio indexável, nenhuma URL morre)
analytics impact       = §9 (6 eventos aditivos, CAPI intacto)
mobile impact          = §9 (cards 16:10, sticky total, alvos ≥44px)
wireframes             = §4
component architecture = §5
implementation slices  = §10 (0, A, B, C, E, D, F, G)
business decisions     = §11 (6 perguntas)
technical blockers     = nenhum bloqueador técnico; P1/P2/P3 são bugs a corrigir no SLICE 0
final verdict          = §0
recommended next GO    = SLICE 0 + SLICE A
```

---

## 15. EMENDAS (pós-RC1)

### 15.1 Home — primeiro bloco comercial (decisão do Bruno, 18/09/2026)

O primeiro bloco comercial da Home são **dois cards: Combo Costela e Combo Frango** —
desktop lado a lado, celular empilhados. **Sai** o bloco "Praticidade pra sua semana" e a
marmita **deixa de ser card principal** (continua no funil e no cardápio). O sorteio segue
fora de evidência, aparecendo só quando houver campanha ativa. Implementação = SLICE B;
o commit `815c904` (Home com cards de combo, link direto `?combo=` e "Hoje —" na data)
está commitado e **não publicado**, e deve ser incorporado nesse slice.

### 15.2 Correção do censo do §1 (reconciliação pedida no GO do SLICE 0+A)

O RC1 afirmou "82 itens visíveis, 89% levar pra casa". O 82 é o **catálogo vendável**
(`active` + `showInMenu` + preço > 0), não o que o cardápio mostra: `getPublicMenu()`
exclui `EMPORIO`. Números reais de produção (somente leitura, 18/09/2026):

- `/cardapio` = **31 produtos + 2 combos** (12 congelados, 10 Casa & Churrasco,
  4 acompanhamentos, 3 costela, 2 frango);
- `/emporio` = **51** produtos;
- dentro do cardápio, **71%** (22/31) é "levar pra casa" e só 9 itens são refeição pronta.

A tese da IA-alvo não muda (a refeição pronta é minoria na vitrine), mas o número correto
para o cardápio é **71%**, não 89% — este último vale para o catálogo inteiro (73/82).
Detalhe em `CASA-ROXA-COMMERCE-UX-RC1-SLICE0-A.md` §7.

### 15.3 Estado dos bugs do §1/§10 depois do SLICE 0

P1 ✅ corrigido · P2 ✅ corrigido · P3 ✅ corrigido **com ressalva** (intenção do cupom vai
na observação; persistir de verdade exige 3 colunas em `OrderRequest`) · P9 ✅ corrigido no
funil da marmita (na Home o texto só existe no `815c904`, não publicado) ·
P12 ✅ classificado SUPERSEDED_BY_TARGET_IA (só a higiene do payload foi feita) ·
P5 (sitemap por id × links por slug) segue **aberto**, para o slice de SEO.

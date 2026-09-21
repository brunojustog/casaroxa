# Inventário de autoridade das rotas administrativas

**Data:** 2026-09-21 · Levantamento, não aplicação. Nada foi endurecido ainda — o addendum
§14 é explícito: não adivinhar, não quebrar fluxo legítimo por suposição.

---

## Correção de um alarme anterior

Antes deste levantamento eu disse ao Bruno que "o menu esconde, a página não bloqueia" e
deixei implícito um risco de escalada de privilégio. A parte das **páginas** está certa. A
implicação estava errada, e a medição mostra o porquê:

| Camada | Estado real |
|---|---|
| Server actions | **134 no total · 103 com `requireRole("ADMIN")` · 25 só `requireAuth()`** |
| Arquivos de action sem nenhum gate de papel | **2**: `cash.ts` (3 actions) e `chat.ts` (2 actions) |
| Páginas `(app)` | **88 no total · 5 com gate de papel · 83 só autenticação** |

Ou seja: **a camada de mutação está bem protegida.** Um OPERADOR não altera preço, não
cancela venda, não cria usuário — as actions recusam. `/usuarios` renderiza, mas
`createUserAction`/`updateUserAction` exigem ADMIN.

A exposição real é **de leitura**: as páginas mostram custo, CMV, DRE, margem, dado de
cliente e histórico de compra para qualquer usuário autenticado que digite a URL. É
divulgação de informação, não escalada de privilégio. Sério o bastante para tratar, menos
grave do que eu havia sugerido.

---

## Classificação

### ADMIN_ONLY — dinheiro, custo, configuração, dado pessoal

`resultado` (DRE) · `custos-fixos` · `simulador` · `cenarios` · `metricas` ·
`financeiro/conciliacao` · `fiscal` · `ingredientes` (custo unitário) ·
`fichas-tecnicas` (CMV) · `produtos` e `combos` (preço, margem) · `compras` ·
`fornecedores` · `viagens` · `importar` · `relatorios` · `clientes` (dado pessoal +
histórico) · `usuarios` · `configuracoes` · `aprovacoes-ia` · `campanhas` ·
`carrinhos-abandonados` · `marketing` ✔ · `produtos/exigem-receita` ✔

✔ = já protegido.

### ADMIN_OR_OPERADOR — operação diária legítima

`pdv` · `pdv-cliente` · `caixa` · `hoje` · `agenda` · `vendas` · `pedidos` ·
`encomendas` · `pre-vendas` · `producao` · `cozinha` · `cozinha/receitas` ✔ ·
`estoque` · `inventarios` · `notificacoes`

Quebrar estes com `requireRole("ADMIN")` pararia o balcão. O `cash.ts` sem gate de ADMIN é
**correto**: abrir caixa, sangria e fechamento são trabalho de operador.

### SERVER_INTERNAL — autenticação própria, não de sessão

`/api/cron/*` (segredo de cron) · `/api/public/webhook/asaas` (assinatura do provedor) ·
`/api/public/whatsapp-webhook` (segredo do wuzapi)

Não transformar em rota de sessão. Já têm mecanismo próprio (há suíte de segurança
cobrindo: `opsext-02-cron-auth`, `pay-01-webhook-fail-open`, `ai-03-webhook-replay`).

### PUBLIC — cliente final

`/encomenda/*` · `/cardapio` · `/emporio` · `/api/public/order*` · rastreio de pedido

**Não** endurecer. São a loja.

---

## AUTHORIZATION_REVIEW_REQUIRED

Rotas cuja intenção eu não consigo determinar do código, e onde adivinhar quebraria
produção. Registradas, não alteradas:

| Rota | A dúvida |
|---|---|
| `dashboard` | Mostra receita e alvo do mês. O operador precisa ver faturamento? |
| `clientes` / `clientes/[id]` | O balcão precisa consultar cliente (fidelidade, telefone) — mas a tela também traz histórico completo de compra. Talvez precise de uma visão reduzida em vez de bloqueio. |
| `vendas` / `vendas/[id]` | Operador registra venda pelo PDV; precisa rever venda passada? |
| `estoque/lancar` | Lançar perda/ajuste é operação de cozinha ou controle de ADMIN? |
| `avaliacoes` · `sorteios` | Operacional ou marketing? |
| `assistente` (chat IA) | Ver abaixo — é o caso mais delicado. |

### `assistente` — o chat IA interno

`chat.ts` usa só `requireAuth()`. O executor **gata as tools destrutivas** por papel
(`if (tool.requiresRole === "ADMIN" && ctx.userRole !== "ADMIN")`), então um OPERADOR não
cancela venda nem altera preço pelo chat.

Mas as tools **read-only ficam livres** por desenho. Um OPERADOR autenticado pode pedir ao
chat: `list_customers`, `get_customer`, `get_dashboard_summary`,
`calculate_suggested_price`, `list_recent_purchases` — ou seja, obter por conversa
exatamente o que as páginas ADMIN_ONLY mostram.

Isso significa que **proteger as páginas sem tratar o chat deixa a porta aberta ao lado.**
As duas coisas são o mesmo problema e precisam da mesma decisão. Não é um ajuste mecânico:
exige dizer quais fatos um OPERADOR pode obter, por qualquer caminho.

---

## Recomendação de ordem

1. Decidir as ambíguas com o Bruno (uma conversa curta, não uma inferência).
2. Endurecer as ADMIN_ONLY inequívocas — as de custo/DRE/fiscal/configuração.
3. Tratar `assistente` na mesma passada, com política de leitura por papel.
4. Testes por rota: `não autenticado → nega`, `papel errado → nega`,
   `papel certo → funciona`, e o caller legítimo existente continua passando.

**Nada aplicado neste GO.** Produção intocada.

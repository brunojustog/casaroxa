# PAY-09 — IDOR de guest por conhecimento do ID · REPRODUÇÃO (staging)

**Data:** 2026-08-27 · **Escopo:** reproduzir (não corrigir) a autorização de
guest baseada só em conhecer `saleId`/`resourceId`. Sem código de correção, sem
deploy. Banco = staging (5544). Anthropic/Asaas mockados.

---

## A. Fluxo atual

Depois de PAY-03/PAY-04, o acesso **autenticado** (com sessão de cliente) já exige
**posse**: o serviço compara `actingCustomerId` (cliente logado) com o dono do
recurso e nega se diferente; a PII do tracking foi minimizada. O gate é literalmente:

```ts
if (resource.customerId && input.actingCustomerId && input.actingCustomerId !== resource.customerId)
  throw new BusinessError("Você não tem acesso…");
```

**O buraco:** para **guest** (sem sessão), `actingCustomerId = null` → a condição é
falsa → o gate **não dispara**. Além disso, vários endpoints de leitura não têm gate
nenhum (consultam por id direto). O id é `cuid` (não enumerável), mas **vaza** por
link compartilhado, WhatsApp, `Referer`, print de tela, histórico. Quem obtém um id
consegue **ler** e, em alguns casos, **agir** sobre o recurso de terceiro. O próprio
código já reconhece a dívida: *"a autorização forte de guest é o access token de
capability"* (comentário em `initiateOrderRequestDepositPayment`).

## B. Endpoints afetados

| # | endpoint | método | auth | identificador | dados expostos | efeito | risco |
|---|---|---|---|---|---|---|---|
| 1 | `/api/public/sale/[id]` | GET | guest ok (autenticado não-dono → 404, PAY-04) | `Sale.id` cuid | número, status, progresso, **itens (nome/qtd/preço)**, total, cancelamento | leitura | **MÉDIO** |
| 2 | `/api/public/reorder/[saleId]` | GET | **nenhuma** | `Sale.id` | número, **itens que a vítima pediu** (nome/qtd/preço atual) | leitura | **MÉDIO** |
| 3 | `/api/public/payments/[saleId]/status` | GET | **nenhuma** | `Sale.id` | status do pagamento, status da venda, número, paidAt | leitura | **MÉDIO** |
| 4 | `/api/public/payments/by-id/[paymentId]/status` | GET | **nenhuma** | `OnlinePayment.id` | status, saleStatus, número, raffleConfirmed, paidAt | leitura | **MÉDIO** |
| 5 | `/api/public/order-request/[id]/payment-status` | GET | **nenhuma** | `OrderRequest.id` | `paid`, status do sinal | leitura | BAIXO-MÉDIO |
| 6 | `/api/public/payments/initiate` | POST | guest ok (autenticado não-dono → PAY-03) | `Sale.id` (body) | **invoiceUrl/pixPayload/value** da cobrança PENDENTE alheia | escrita (cria/recupera cobrança) | **ALTO** |
| 7 | `/api/public/order-request/[id]/pay` | POST | guest ok (autenticado não-dono → PAY-03) | `OrderRequest.id` | pixPayload/invoiceUrl/value do sinal | escrita (cria cobrança de sinal) | **ALTO** |
| 8 | `/api/public/payments/pay-card` | POST | **nenhuma** (sem posse nem token) | `Sale.id` (body) | `{paid,status}` | escrita (paga venda alheia com cartão do atacante, **usa PII/CPF da vítima como holder**) | MÉDIO-ALTO (rate-limit IP+saleId 3/10min) |

Observação: 6 e 7 têm gate de posse que só vale para sessão autenticada; guest
passa. 2, 3, 4, 5, 8 não têm gate algum.

## C. Reprodução (adversarial) — `tests/security/pay-09-guest-idor.test.ts`

Importa os **handlers reais** das rotas (padrão do `pay-04-idor-read.test.ts`),
mockando `auth-helpers`/`customer-session`/`whatsapp`/`asaas` (custo zero, sem
rede). Semeia vítima **B** (dona) + estranho autenticado **C** + `Sale` de B com
itens e cobrança **PIX PENDENTE** (invoiceUrl/pixPayload) + `OrderRequest` de B com
sinal PENDENTE. Cobre os 8 vetores pedidos:

1. **guest A lê recurso de guest B** → `sale/[id]` e `reorder/[saleId]` devolvem o
   pedido de B (VERMELHO).
2. **guest A consulta status de pagamento de B** → 3 endpoints de status devolvem
   status/número de B (VERMELHO).
3. **guest A usa `reorder/[saleId]` de B** → itens vazam (VERMELHO).
4. **IDs sequenciais/previsíveis** → `Sale/OnlinePayment/OrderRequest.id` são `cuid`
   (não enumeráveis); `Sale.number` é `autoincrement` mas **não** é chave de lookup
   dos endpoints → enumeração impraticável; o vetor é vazamento de link/Referer/print
   (VERDE, caracterização).
5. **alterar/usar CPF de terceiro** → CPF divergente enviado pelo guest no `initiate`
   **não sobrescreve** o CPF da vítima (PAY-03 segura); `pay-card` usa o CPF da
   **própria vítima** como holder (atacante não injeta) → sem corrupção de CPF
   (VERDE). Ressalva: o atacante ainda **dispara uma cobrança usando a PII da
   vítima** no gateway.
6. **minimização de PII** → nenhuma resposta guest expõe nome/telefone/endereço/CPF;
   o que vaza é **conteúdo do pedido + valores + status** (VERDE).
7. **replay** → repetir a leitura devolve os mesmos dados, sem lockout (VERDE).
8. **escrita concorrente** → `initiate` sobre cobrança PENDENTE **retorna a
   existente** (idempotente), não cria cobrança dupla; a atomicidade de recebimento
   é do webhook (DATA-006). Concorrência aqui **não** escala o dano (observação de
   leitura de código; sem teste dedicado).

**Resultado:** 7 testes **VERMELHOS INTENCIONAIS** (provam a vuln) + 7 VERDES
(limites/controles que seguem valendo).

## D. Testes vermelhos (intencionais)

1. `GET sale/[id]` — guest lê itens+total do pedido alheio.
2. `GET reorder/[saleId]` — guest lê o que a vítima pediu.
3. `GET payments/[saleId]/status` — guest vê status+número alheio.
4. `GET payments/by-id/[paymentId]/status` — guest vê status por paymentId alheio.
5. `GET order-request/[id]/payment-status` — guest vê status do sinal alheio.
6. `POST payments/initiate` — guest **recupera a cobrança PIX PENDENTE da vítima**
   (invoiceUrl/pixPayload) — sequestro de cobrança.
7. `POST order-request/[id]/pay` — guest **passa pelo gate de posse** da encomenda
   alheia (o terceiro autenticado é barrado; o guest não).

## E. Impacto

Qualquer pessoa que obtenha um `saleId`/`paymentId`/`orderRequestId` (link
encaminhado, print, `Referer`, WhatsApp) pode: **ler o pedido de outro cliente**
(itens, valores, status de pagamento/entrega); **recuperar a cobrança PIX pendente
de terceiro** (copia-e-cola / invoiceUrl) e **iniciar cobranças** em pedidos/encomendas
alheias; e **pagar a venda de outro cliente** com cartão (usando a PII da vítima como
holder no gateway). Não há corrupção de CPF (PAY-03) nem vazamento de identidade
(PAY-04), e os ids não são enumeráveis — mas o modelo "conhecer o id = autorização"
é quebrado. Severidade prática: **MÉDIA-ALTA** (privacidade do pedido + manipulação
de cobrança), limitada pela não-enumerabilidade e pelo rate-limit do cartão.

## F. Proposta — capability token (NÃO implementar agora)

Arquitetura esperada: **`resourceId + accessToken`**, onde `accessToken` é:
- **opaco, aleatório, alta entropia** (ex.: 32 bytes `crypto.randomBytes` → base64url),
- **não derivado do id** (nem hash do id, nem sequencial),
- **armazenado com hash** quando possível (guardar `sha256(token)`; o valor cru só
  viaja no link),
- **por recurso** (`Sale.accessToken`, `OrderRequest.accessToken`) — segue o padrão
  do `Sale.npsToken`/`review/[token]` que já existe no projeto.

O fluxo guest passa a **exigir** o token: `GET …?t=<token>` / body `{ accessToken }`,
comparado em tempo constante contra o hash. O gate de posse evolui para
`dono_autenticado OU sha256(tokenApresentado) === recurso.accessTokenHash`. Endpoints
de leitura hoje sem gate (2,3,4,5) passam a exigir o token; escrita (6,7,8) idem.

## G. Compatibilidade / backfill

- **Backfill**: migração gera `accessToken` para todos os `Sale`/`OrderRequest`
  existentes (e persiste o hash). Links já enviados **não têm** o token.
- **Janela de compatibilidade**: por um período configurável, aceitar acesso sem
  token com **degradação** (ex.: só tracking minimizado, nunca escrita), logando uso
  legado; comunicar/rerenviar links novos (com token) nos canais ativos.
- **Novos links**: todo link público passa a embutir o token desde o deploy.
- **Escrita** (`initiate`/`pay`/`pay-card`): exigir token **desde o início** (o dano
  maior é aqui) — sem janela de tolerância para escrita.
- Segue o gancho já existente: `actingCustomerId` evolui para aceitar
  `OR providedToken === resource.accessToken`.

## H. Riscos residuais (mesmo com token)

- **Token na URL** vaza por `Referer`, histórico, print, encaminhamento — igual ao
  id hoje, porém revogável/escopável (mitigar: `Referrer-Policy: no-referrer`, token
  só no path/hash, expiração/rotação, escopo por ação).
- **Janela de compatibilidade** reabre o IDOR temporariamente para leitura de
  recursos antigos — manter curta e sem escrita.
- **pay-card** dispara cobrança usando PII da vítima no gateway mesmo com token do
  atacante-que-tem-o-link — token resolve o "estranho aleatório", não o
  "quem recebeu o link"; considerar exigir também um fator do dono para escrita
  sensível.
- Enumeração continua impraticável (cuid), mas **não** é a defesa — o token é.

---

**Gates (staging):** `tsc --noEmit` 0 · lint 0 · **security: 115 verdes + 1 skipped
(oráculo AI-05) + 7 VERMELHOS INTENCIONAIS (pay-09)** · unit 32 · integração 10.
Sem correção, sem RC, sem deploy. Aguardando ordem para o lote de correção do PAY-09.

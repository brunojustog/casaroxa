# Decisão sobre MCP

**Veredito: MCP não é necessário no runtime de atendimento nesta fase.**

## Por quê

O MCP resolve **interoperabilidade entre processos** — expor ferramentas a um cliente que
você não controla, cruzando uma fronteira de rede ou de confiança.

Aqui não existe essa fronteira. O agente roda **dentro do Next.js da Casa Roxa**, no mesmo
processo que os serviços de domínio. A cadeia é:

```
OpenAI Responses API  →  function tool  →  Agent Tool Gateway  →  serviço de domínio
```

O gateway é uma chamada de função TypeScript, com tipo verificado em build. Pôr MCP no meio
acrescentaria um servidor, um transporte, serialização, autenticação e um ponto de falha —
para conectar código a código que já se enxerga. Seria complexidade sem problema
correspondente.

Um sinal concreto: o `tsc` já garante hoje que uma tool não pode chamar um serviço com
assinatura errada. Via MCP essa verificação viraria validação de schema em runtime — uma
garantia mais fraca do que a que já temos.

## O que poderia virar tool MCP depois

Se um dia houver consumidor externo (um agente da Anthropic ou da OpenAI operando a Casa
Roxa de fora, um parceiro, uma automação do Bruno fora do app), os candidatos naturais são
as tools **somente-leitura e públicas**:

- `searchProducts`, `getProduct`, `getProductMedia`
- `getPublicMenu`, `getAvailableSlots`, `getStoreHours`
- `getOrderStatus` (com identidade comprovada)

São as que já não expõem nada além do que o site público mostra.

## O que nunca deve ser exposto amplamente

- qualquer write de pedido (`confirmOrder`, `createOrderDraft`)
- qualquer coisa que toque pagamento, estorno ou `SalePayment`
- as 33 tools de admin (`update_product_price`, `cancel_sale`, `register_stock_movement`,
  `draw_raffle`, custo e CMV)
- `list_customers` / `get_customer` — dado pessoal de terceiro

## Fronteira de autenticação que seria necessária

Se um dia houver servidor MCP: identidade por credencial própria (não a sessão do Bruno),
escopo por tool, allowlist explícita de tools expostas (fail-closed — tool nova nasce **não**
exposta), rate limit por credencial, e auditoria ligando cada chamada externa a um
`AgentRun`. Nada disso se justifica antes de existir um consumidor real.

## Preparação feita agora

Nenhuma, além do desenho. O `AgentTool<Input, Output>` do gateway já carrega `name`,
`description`, schema de entrada e saída, `readOnly` e nível de risco — que é exatamente o
metadado que um adapter MCP futuro precisaria. Um adapter seria um mapeamento fino sobre o
registro existente, não uma reescrita.

**Não** foi criado servidor MCP operacional, conforme MASTER GO §25.

# Decommission da Anthropic — inventário, alcance real e plano

**Data:** 2026-09-24 · **Decisão do Bruno:** toda IA passa a ser **OpenAI-only**.
**Produção: 0 mutações. RC `18f4a61` preservado e NÃO deployado.**

---

## 1. Entrega §20

```
ANTHROPIC DECOMMISSION REPORT   = este documento

local exposed key revoked       = NÃO — fingerprint 85ac154d3da2 ainda HTTP 200

Anthropic production callers    = 3 (attendant.service · chat.service · description.service)
production-reachable callers    = 3 de 3 (todos com rota/UI ativa)

legacy attendant dependency     = REAL, porém de raio mínimo: 10 respostas na história
                                  inteira, TODAS para 1 conversa (telefone ...2710 = o
                                  telefone de teste do Bruno), última em 2026-08-27
internal chat dependency        = ZERO uso efetivo: 2 ChatMessage, ambas USER, nenhuma
                                  resposta do modelo, nenhum AiUsageLog. Nunca completou
                                  uma chamada em produção
description-generation dep.     = DESCONHECIDA — não há telemetria nenhuma
other dependencies              = nenhuma (sem HTTP direto, sem outros wrappers)

features to retire              = atendente legado · chat interno /assistente
features requiring OpenAI migr. = geração de descrição (ou aposentar — decisão do Bruno)

@anthropic-ai/sdk removable now? = NÃO. Bloqueador: os 3 callers ainda existem e compilam
                                   contra o SDK. Sai quando os 3 saírem.

production Anthropic secret removable now? = NÃO AINDA. Remover hoje quebraria em silêncio
                                   o botão de descrição, que é o único caller cujo uso eu
                                   não consigo medir

target router owners            = HUMAN · NEW_AGENT · NONE
                                  (LEGACY só como degrau de rollback durante a migração)

RC 18f4a61 reusable components  = praticamente tudo (§6)
RC components to discard        = a premissa de que o LEGACY continua na arquitetura-alvo

new proposed G0.8 release shape = §7

F2 diff                         = 0 vs b50cb24
global gates                    = tsc 0 · lint 0 · audit 0 · unit 660/46 ·
                                  components 201/21 · security 453/40 · integration 676/75
production mutations            = 0

READY TO BUILD OPENAI-ONLY G0.8? = SIM, tecnicamente
blockers                        = (1) revogar a chave local exposta
                                  (2) sua decisão sobre chat interno e geração de descrição
```

---

## 2. Inventário completo (§3) e alcance medido (§4)

Nenhum uso foi inferido por existência de arquivo. Cada linha foi traçada até o caller e,
onde havia telemetria, medida em produção.

| CALLER | FEATURE | ALCANÇÁVEL EM PROD? | VISÍVEL AO USUÁRIO? | HABILITADO? | ANTHROPIC NECESSÁRIA? | PRECISA DE OPENAI? | PODE SER APOSENTADO? |
|---|---|---|---|---|---|---|---|
| `src/server/ai/attendant.service.ts` | atendente legado do WhatsApp | **SIM** — webhook público | **SIM** (cliente final, em tese) | SIM (`aiAttendantEnabled=true`) | sim, hoje | **não** — o agente novo o substitui | **SIM** |
| `src/server/ai/chat.service.ts` | `/assistente` — chat interno do admin | **SIM** — rota + item na sidebar | SIM (só admin) | SIM | sim, hoje | decisão sua | **SIM**, recomendado |
| `src/server/ai/description.service.ts` | botão "gerar descrição" em `ProductForm` e `ComboEditor` | **SIM** | SIM (admin) | SIM | sim, hoje | decisão sua | talvez |

### O que a produção mostra

```
AiUsageLog                    10 linhas em toda a história · US$ 0,148 no total
  claude-sonnet-4-6            5   (ATTENDANT_MODEL=claude-sonnet-4-6 em prod)
  claude-haiku-4-5             5
  origem                      100% `wa:` → TODAS do atendente do WhatsApp
  última chamada              2026-08-27  (28 dias atrás)

WaMessage ASSISTANT           10, para 1 (uma) conversa
  telefone                    ...2710  =  exatamente o telefone de teste do Bruno

ChatConversation              2 · ChatMessage 2, AMBAS role=USER
  respostas do modelo         0 · AiUsageLog correspondente 0
```

**Três leituras que mudam o plano:**

1. **O atendente legado nunca falou com um cliente real.** Dez respostas, uma conversa, o
   seu próprio número. O AI-SAFE-001 estava aberto esse tempo todo e mesmo assim ninguém
   de fora foi atendido — porque a lista de teste nunca esteve vazia.

2. **O chat interno nunca funcionou em produção.** Duas mensagens suas, nenhuma resposta,
   nenhum registro de uso. Ele é a única superfície de IA com **ferramentas de ESCRITA**
   (cancelar venda, alterar preço, movimentar estoque, enviar WhatsApp, sortear rifa).
   Aposentá-lo não é limpeza: é remover a maior superfície de risco do sistema, e ela
   nunca entregou valor.

3. **A geração de descrição é invisível.** Não escreve `AiUsageLog`, não deixa rastro. Não
   consigo provar que você usa nem que não usa — e é por isso que ela, e só ela, bloqueia a
   remoção da chave de produção.

---

## 3. Chave local exposta (§1) — ainda pendente

```
fingerprint 85ac154d3da2 → HTTP 200 → UTILIZÁVEL
```

Conforme o §1, **não** é preciso criar substituta. A ação é só revogar:

1. `console.anthropic.com/settings/keys`
2. revogar/deletar a chave de desenvolvimento
3. me avisar — eu confirmo com `node scripts/verificar-chave-anthropic.mjs .env`
   (precisa dar **HTTP 401**) e então removo a linha `ANTHROPIC_API_KEY=` do `.env` local

---

## 4. A política agora é executável (§9/§12)

Criei `tests/security/ai-provider-policy.test.ts` em vez de só um documento — documento não
impede ninguém de escrever `new Anthropic(...)` amanhã.

O formato é de **catraca**, não proibição seca:

```
lista explícita dos 3 legados vivos
  ↓
uso NOVO de Anthropic          → vermelho na hora
legado removido do código      → obriga a apagar a linha da lista
lista vazia                    → exige remover @anthropic-ai/sdk do package.json
```

Proibição seca ficaria vermelha desde o primeiro commit e acabaria desativada. A catraca
torna o progresso do decommission visível em vez de vago.

O mesmo arquivo fixa duas regras permanentes do §6:

```
o agente novo não toca Anthropic em lugar nenhum
falha do agente novo NUNCA cai em outro provedor — o fallback é determinístico
nenhum pool, nenhuma rotação silenciosa entre fornecedores
```

---

## 5. Reavaliação do RC `18f4a61` (§13)

**Preservado, não deployado, não sobrescrito.** O que ele tem de errado é uma premissa, não
código: ele foi montado assumindo que o legado Anthropic continua na arquitetura-alvo.

```
APROVEITAR (tudo isto continua válido)
  runtime OpenAI do agente novo      src/ai/customer/**
  tools cx_ read-only                registry + tools.read + tools.fulfillment
  F2 (guardião, action-claim, preço) diff 0 vs b50cb24
  roteador de posse                  inbound-owner + inbound-router.service
  marca d'água                       ai-rollout
  endurecimento de telefone          legacy-eligibility
  AI-SAFE-001 · AI-SAFE-002          fechados
  autoridade pública de vitrine      public-merchandise
  URL canônica                       canonical-url
  ponte                              new-agent-bridge
  isolamento de segredo em teste     provedor-proibido + setup-segredos

DESCARTAR
  a premissa de que LEGACY é parte do destino
  (o código legado sai por aposentadoria, não por reescrita — §7 é explícito: NÃO trocar
   o cliente Anthropic por OpenAI dentro do legado só para mantê-lo vivo)
```

---

## 6. Sequência de decommission (§11) — sem inverter a ordem

```
1. revogar a chave LOCAL exposta                      ← pendente, é você
2. decidir chat interno e geração de descrição        ← pendente, é você
3. aposentar o atendente legado + chat interno        ← release OpenAI-only
4. provar em produção: chamadas Anthropic = 0
5. remover ANTHROPIC_API_KEY do app.env
6. revogar a chave de PRODUÇÃO
```

O passo 4 antes do 5 existe para não quebrar em silêncio algo que eu não medi. Hoje o único
candidato a essa surpresa é o botão de descrição.

---

## 7. Forma proposta da próxima release (§18)

```
roteador                LIVE
agente novo (OpenAI)    PRESENTE, com caminho real
F2                      PRESENTE, congelada

rollout                 OFF
segredo OpenAI          AUSENTE

atendente legado        APOSENTADO
  → dono possíveis passam a ser HUMAN · NEW_AGENT · NONE
  → mensagem de cliente continua sendo GRAVADA (histórico e origem de anúncio intactos)
  → nenhuma resposta automática, que é o estado efetivo de hoje

chat interno /assistente  APOSENTADO (recomendação forte: remove ~18 tools de escrita)
geração de descrição      sua decisão: migrar para OpenAI ou desativar com aviso honesto
```

**Consequência de aposentar o legado, dita sem rodeio:** ninguém passa a receber resposta
automática no WhatsApp. Na prática isso já é verdade há 28 dias, e o único número que já
recebeu alguma foi o seu.

---

## 8. O que NÃO foi feito (§17/§21)

```
deploy ..................................... NÃO
mutação de Settings de produção ............ NÃO
revogação da chave Anthropic de PRODUÇÃO ... NÃO
provisionamento de segredo OpenAI .......... NÃO
ativação do agente novo .................... NÃO
G1 ......................................... NÃO iniciada
catálogo ................................... intocado
remoção de código legado ................... NÃO (o §5 manda medir antes)
```

Produção segue em `09b2d2e`, restarts 0.

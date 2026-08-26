# 21 — LOTE 3 / AI-02 + AI-04 — IMPLEMENTAÇÃO (staging) — NÃO deployado

> Protocolo de aprovação em duas etapas para tools destrutivas do chat, **estendendo e conectando** o `AiActionApproval` existente (não um sistema paralelo). Correção do AI-02 (execução destrutiva sem confirmação de backend) e do AI-04 (approval engine desconectado) de uma vez. Banco = staging isolado (5544). **Sem deploy.**
>
> Gates: security **12 arquivos/43** · integração 10/10 · unit 32/32 · tsc 0 · lint 0.

## 1) Arquitetura — antes × depois

**Antes (AI-02/AI-04):**
```
LLM emite tool_use(destrutiva)
  → executeToolUse: gate role(ADMIN) + sessão → tool.run()  ◀── EXECUTA DIRETO
  (confirmação só no system prompt; AiActionApproval existe mas ninguém chama)
```

**Depois:**
```
LLM emite tool_use(destrutiva)
  → executeToolUse: gate role + sessão
     → tool.destructive? → proposeToolApproval()  ◀── NÃO executa; cria proposta PENDING
        (vinculada: toolName+argsHash+nonce+requestedById+expiresAt)
     → devolve ao chat "AGUARDANDO_APROVACAO_HUMANA"
  ────────────────────────────────────────────────────────────────
  Humano em /aprovacoes-ia → server action approveAiActionAction (requireRole ADMIN)
     → approveAction(): revalida binding → CLAIM ATÔMICO (PENDING→APPROVED) → tool.run()
        (o MESMO executor do chat; sem lógica paralela)
```

Uma tool destrutiva ficou **tecnicamente impossível** de executar pelo LLM: o único caminho de execução é `approveAction`, atrás de uma server action autenticada.

## 2) Mudanças no `AiActionApproval`

**Schema** (`prisma/schema.prisma`) — campos aditivos (nada removido; kinds legados intactos):
| campo | uso |
|---|---|
| `toolName String?` | nome da tool destrutiva (kind=`CHAT_TOOL`) |
| `argsHash String?` | SHA-256 do JSON canônico dos argumentos normalizados |
| `nonce String?` | uso único / anti-replay |
| `requestedById String?` + relação `requestedBy` | quem originou a proposta (usuário do chat), distinto de `decidedBy` |
| índices | `@@index([toolName])`, `@@index([status, expiresAt])` |
| enum | `AiActionKind += CHAT_TOOL` |

**Serviço** (`src/server/services/ai-action.service.ts`):
- `proposeToolApproval()` — nova entrada (fase 1).
- `approveAction(id, approver, opts?)` — assinatura mudou de `(id, userId)` para receber o **approver revalidado** `{id, role, active}`; agora faz claim atômico + revalidação de binding + executor `CHAT_TOOL`.
- `executeChatTool()` — executa `tool.run` do registro único (import dinâmico, sem ciclo).
- `resolveDestructiveTool()` — garante que `toolName` é registrada **e** destrutiva.
- `listActions`/`getActionById` incluem `requestedBy`.

**Novos utilitários:** `src/server/ai/args-hash.ts` (canonicalização + hash), `src/server/ai/describe-tool-effect.ts` (descrição humana do efeito concreto).

## 3) Fluxo de proposal (fase 1)

`executeToolUse` (`chat.service.ts`), para `tool.destructive === true`:
1. Passou pelos gates de **role (ADMIN)** e **sessão** — OPERADOR nem propõe.
2. `proposeToolApproval({ toolName, args, requestedById: ctx.userId, conversationId })`:
   - valida que a tool é registrada e destrutiva;
   - **normaliza** os args (`canonicalize`: chaves ordenadas, sem `undefined`) e grava em `payload`;
   - calcula `argsHash = sha256(canonicalJson(args))`;
   - gera `nonce`; define `expiresAt` (+24h);
   - monta `summary` humano via `describeToolEffect` (recurso, valor atual→novo, consequência);
   - cria `AiActionApproval` **PENDING** kind=`CHAT_TOOL`.
3. Retorna ao chat `{status:"AGUARDANDO_APROVACAO_HUMANA", approvalId, resumo}`. **Nada muda no domínio.** O system prompt instrui o modelo a **não** dizer que foi feito.

## 4) Fluxo de confirmação (fase 2)

Só por **server action autenticada da UI** (`approveAiActionAction` → `requireRole("ADMIN")`, que revalida no banco: usuário existe + `active` + role atual — AUTH-02). Texto no chat ("confirmo/sim/pode fazer") **não** confirma nada. Em `approveAction`, antes de consumir a proposta, revalida (para `CHAT_TOOL`):
- proposta existe e está **PENDING**; **não expirada**;
- `approver.active !== false` (defesa em profundidade);
- **toolName** confere (registrada + destrutiva);
- **argsHash** confere — recomputa `sha256(payload)` e compara com o gravado (payload adulterado → nega);
- **role atual** do approver permite a tool (`requiresRole` vs `approver.role`);
- `opts.expectToolName`/`opts.expectArgsHash` (se informados) batem — impede reusar a approval de uma ação para outra.

## 5) Fluxo de execução

Só o vencedor do claim executa, via `executeAction(kind=CHAT_TOOL) → executeChatTool(toolName, payload, approver)`:
- resolve a tool no **registro único** (`TOOLS_BY_NAME`) e chama `tool.run(payload, { userId: approver.id, userRole: approver.role })` — exatamente o executor que o chat usaria. **Sem re-implementar a lógica** (evita o sistema paralelo).
- roda sob a autoridade do **approver humano** (o `userId` auditado é o de quem confirmou).
- sucesso → status **EXECUTED** + `result`; erro → **FAILED** + `failureMessage`.

## 6) Proteção contra replay / concorrência

**Claim atômico** — a transição PENDING→APPROVED é um `updateMany` condicional:
```ts
updateMany({ where: { id, status: PENDING, expiresAt: { gt: now } },
            data:  { status: APPROVED, decidedAt, decidedById } })
// count === 1 → vencedor executa;  count === 0 → no-op/erro
```
- **Concorrência:** N confirmações simultâneas da mesma proposta → o Postgres serializa o `UPDATE ... WHERE status=PENDING`; exatamente **uma** casa (count=1) e executa `tool.run` **uma vez**; as outras veem status≠PENDING (count=0) e são recusadas **antes** de qualquer efeito. Provado com 10 concorrentes → 1 efeito.
- **Replay:** aprovar de novo depois de EXECUTED → não está mais PENDING → count=0 → no-op. A revalidação de `argsHash` mata replay com payload adulterado; o `nonce` fica gravado por proposta (uso único por construção do claim).
- **Expiração:** o claim exige `expiresAt > now`; expirada vira EXPIRED e é recusada. Cron `expire-ai-actions` (já existente) varre PENDING vencidas.

## 7) Testes

`tests/security/` (Postgres real, 5544):
- **`ai-02-destructive-no-confirm.test.ts`** — o gate: tool destrutiva via `executeToolUse` **nunca** executa; vira proposta.
  1. execução direta → PENDING, venda ABERTA; 2. injeção 2ª ordem → não executa + read-tool embrulhado em `dados_consultados`; 3. "confirmo" textual → não executa; estrutural → **as 10** destrutivas viram proposta; +OPERADOR nem propõe.
- **`ai-02-approval-binding.test.ts`** — o protocolo:
  4. replay → 2ª negada; 6. confirmação de outra ação (argsHash alheio) → negada; 7. confirmador OPERADOR não herda privilégio do proponente → negado; 8. expirada → negada (EXPIRED); **9. 10 concorrentes → exatamente 1 efeito**; 10. role ADMIN→OPERADOR → negado; 11. usuário desativado → negado; 12. args adulterados → negado; 13. mesma approval para outra tool → negada.

Suítes completas: **security 12/43 · integração 10/10 · unit 32/32 · tsc 0 · lint 0.**

## 8) Migrations

- Arquivo de migração criado para o runbook de prod: `prisma/migrations/20260826140000_ai02_approval_binding/migration.sql` — `ALTER TYPE AiActionKind ADD VALUE 'CHAT_TOOL'` + 4 colunas + 2 índices + FK `requestedById→User (SET NULL)`.
- **Aplicado no staging via `prisma db push`** (o staging não tem histórico de migrations — foi criado por push). Para produção, aplicar a migração acima com `migrate deploy` na janela de deploy (a coluna é aditiva; nenhuma reescrita de dados). O `ADD VALUE` de enum roda fora de uso na mesma transação (seguro no PG12+).

## 9) Riscos residuais

- **Ações não destrutivas** seguem executando direto no chat (escopo: só destrutivas). `create_coupon`, `set_*_show_in_menu`, `update_sale_progress` etc. não passam pela fila — por decisão.
- **Sem dedup de propostas:** o modelo pode gerar propostas duplicadas se chamar a tool 2×; cada uma é uma aprovação separada (o humano rejeita as sobrando). Dedup por (toolName+argsHash+conversation) fica para depois.
- **Neutralização de tool-result** é defesa em profundidade, **não** a barreira — a barreira é o gate server-side. Só read-tools são embrulhados; conteúdo ainda trafega (não pode ser apagado), só marcado como dados.
- **AI-03 / AI-05** seguem OPEN (não neste lote): webhook WhatsApp (token na URL/replay) e teto de custo/rate-limit da IA.
- **Legado `AiActionApproval`** (kinds CREATE_COUPON/UPDATE_PRODUCT_PRICE/…): mantidos e funcionais, mas continuam sem claim atômico próprio no caminho legado (não usados pelo chat). Se forem reativados, aplicar o mesmo claim.
- **Deploy pendente:** nada em produção. Requer aprovação + migração na janela.

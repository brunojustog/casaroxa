# 22 — LOTE 3.1 — Hardening da aprovação em duas etapas (staging) — NÃO deployado

> Endurece o protocolo do LOTE 3 (AI-02/AI-04) antes de release. Escopo fechado: TTL curto, estado EXECUTING, política de crash/resultado incerto, ownership pessoal, auditoria. **AI-03/AI-05 não entram.** Banco = staging isolado (5544). **Sem deploy.**
>
> Gates: security **13 arquivos/50** · integração 10/10 · unit 32/32 · tsc 0 · lint 0.

## A. Máquina de estados final

```
                         claim atômico
   PENDING ───────────────────────────────▶ EXECUTING ──ok──────────▶ EXECUTED
     │  (updateMany where status=PENDING           │
     │   AND expiresAt>now → EXECUTING)             ├─{ok:false}/BusinessError──▶ FAILED   (falha CONHECIDA, sem efeito)
     │                                              ├─erro inesperado (throw)───▶ NEEDS_REVIEW (resultado INCERTO)
     │                                              └─processo caiu (sweep)─────▶ NEEDS_REVIEW
     ├── expiresAt<now ─────────▶ EXPIRED
     └── admin rejeita ─────────▶ REJECTED
```
- Enum `AiActionStatus += EXECUTING, NEEDS_REVIEW`. `APPROVED` mantido só para linhas legadas históricas (o fluxo novo não passa por ele).
- **Claim atômico** agora é `PENDING → EXECUTING` (antes ia direto a APPROVED). Grava `approvedById`, `decidedById`, `decidedAt`, `executingAt`. Só `count===1` executa `tool.run`.
- Sucesso → `EXECUTED` (+`executedAt`,`result`). Falha → `FAILED`/`NEEDS_REVIEW` (+`failedAt`,`failureMessage`).

## B. Política de crash / resultado incerto

Regra: **nunca reexecutar automaticamente** uma ação destrutiva; distinguir falha conhecida de resultado incerto.
- **FAILED (conhecida, seguro):** a tool retornou `{ok:false, erro}` — convenção das write tools, cujas mutações rodam em `$transaction` (rollback → **sem efeito**). `executeChatTool` traduz esse `{ok:false}` num `BusinessError` → `approveAction` marca **FAILED**.
- **NEEDS_REVIEW (incerto):** um erro **escapou** (throw não capturado pela tool — infra, exceção inesperada, ponto não-transacional como envio externo). O efeito pode ter acontecido ou não → marca **NEEDS_REVIEW** para um humano checar. Não reexecuta.
- **Crash pós-claim:** se o processo cai depois do claim, a linha fica presa em `EXECUTING`. Como o claim exige `status=PENDING`, **nenhuma** nova confirmação a reexecuta. `sweepStuckExecuting(EXECUTING_STUCK_MINUTES=5)` move `EXECUTING` travadas → `NEEDS_REVIEW`. Roda no cron `expire-ai-actions` (junto da expiração), agora recomendado a cada 1–5 min.

## C. Ownership (política pessoal)

`approveAction` recusa se `action.requestedById && action.requestedById !== approver.id`: **só quem propôs confirma/executa.** Outro ADMIN não consome a proposta criada na sessão de outro ADMIN. (Se um dia quisermos aprovação por supervisor, vira feature explícita — não é o default.)

## D. TTL

- Constante central **`APPROVAL_TTL_MINUTES` (default 10 min)**, override `AI_APPROVAL_TTL_MINUTES`. `approvalExpiryFromNow()` é a única fonte do `expiresAt` (propose novo e legado).
- Proposta expirada **nunca** executa: pré-checagem marca `EXPIRED` e o próprio claim exige `expiresAt>now`.
- `EXECUTING_STUCK_MINUTES` (default 5 min) governa a varredura de travadas.

## E. Testes

`tests/security/ai-02-hardening.test.ts` (7, Postgres real):
- **TTL** default 10 e `expiresAt ≈ proposedAt+10min`;
- **estados** PENDING→EXECUTING→EXECUTED (auditoria: `executingAt`,`approvedById`,`executedAt` gravados);
- **ownership** A propõe / B tenta aprovar → negado;
- **já EXECUTING não reexecuta** (ação reivindicada é intocável; venda segue ABERTA);
- **crash/recovery** `sweepStuckExecuting` move EXECUTING travada → NEEDS_REVIEW (não executa);
- **política FAILED** (falha conhecida / BusinessError);
- **política NEEDS_REVIEW** (erro inesperado / throw).

Os **14** testes AI-02 anteriores seguem verdes (gate + binding/concorrência). Suítes: **security 13/50 · integração 10/10 · unit 32/32 · tsc 0 · lint 0.**

## F. Migration final

`prisma/migrations/20260826150000_ai02_hardening_executing/migration.sql`:
- `ALTER TYPE "AiActionStatus" ADD VALUE 'EXECUTING'` + `'NEEDS_REVIEW'`;
- `+approvedById TEXT`, `+executingAt TIMESTAMP(3)`, `+failedAt TIMESTAMP(3)`;
- `CREATE INDEX (status, executingAt)`; FK `approvedById→User (SET NULL)`.

Aplicada no **staging via `db push`** (staging sem histórico). Para produção: `migrate deploy` das DUAS migrações do LOTE 3 (`20260826140000` + `20260826150000`) na janela — tudo aditivo, sem reescrita de dados. `ADD VALUE` de enum fora de uso na mesma transação (seguro no PG12+).

## G. Riscos residuais

- **Auditoria sem segredos:** `payload` guarda só argumentos de tool (sem credenciais); `summary` é texto humano. Nenhuma tool destrutiva recebe segredo por argumento. Mantido como invariante.
- **`{ok:false}` = FAILED** assume que as write tools são transacionais (verdadeiro hoje). `send_whatsapp_message` só retorna `{ok:false}` quando o envio **não** ocorreu (status FAILED); um erro pós-envio escaparia como throw → NEEDS_REVIEW (correto).
- **Ownership pessoal** pode incomodar operação com vários admins (quem propôs precisa confirmar). É a política pedida; supervisor approval é evolução futura.
- **Sem dedup** de propostas duplicadas (LOTE 3) — inalterado.
- **TTL 10 min** exige o cron rodando com frequência (1–5 min) para varrer EXPIRED/EXECUTING; fora do caminho crítico.
- **AI-03 / AI-05** seguem OPEN (fora do escopo deste lote).
- **Deploy pendente** de aprovação; duas migrações aditivas na janela.

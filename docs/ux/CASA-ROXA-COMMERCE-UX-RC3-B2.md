# CASA ROXA · COMMERCE UX RC3-B.2

**Determinismo de teste · `opsext-02-outbox` · staging · 2026-09-19**

> Só teste. **Diff de aplicação vazio** (`src/`, `prisma/`), produção somente leitura,
> Coxa não publicada, nada buildado, nada deployado.

---

## 1. Primeiro: o diagnóstico anterior era meu, e estava errado

O RC3-B.1 registrou que a causa era "dependência não declarada dos
`Settings.whatsappNotify*`". O §1 deste GO mandava provar isso contra o código antes de
corrigir. Provei — e caiu:

```
tests/integration/opsext-02-outbox.test.ts:9
  vi.mock("@/server/services/whatsapp.service", … sendText: vi.fn(…))
```

O arquivo **já mocka `sendText`**, e `sendText` é o **único** consumidor de toggle no
caminho inteiro (`outbound-notification.service.ts` só repassa `toggleField`; quem lê
`Settings` é `isEventEnabled`, dentro do `sendText` real). Com o provider mockado os
toggles reais nunca são consultados. A rodada verde depois de ligar os toggles foi
coincidência, e eu a tratei como causa.

A leitura dos tempos também estava invertida. Medido agora:

```
19 ✔ em 1,85 s   ← ~1,7 s é a duração da rodada VERDE, não da falha
```

---

## 2. O que a aplicação garante (§1 — congelado antes de tocar em teste)

```
toggle OFF            → sendText devolve { status: "SKIPPED" } → linha vira SKIPPED   ✔ válido
toggle ON + provider  → { status: "SENT" }                     → linha vira SENT      ✔ válido
```

`claimAndProcessOne` mapeia os dois desfechos explicitamente
([outbound-notification.service.ts:144-166](../../src/server/services/outbound-notification.service.ts)).
**Nenhum bug funcional** — não houve motivo para STOP por §1.

---

## 3. A causa real: dois mecanismos, os dois medidos

### Mecanismo A — a fila é GLOBAL, o `cleanup()` é local

`dispatchOutbound` reivindica **toda** linha `PENDING` elegível — é exatamente o que o
cron faz em produção (`/api/cron/dispatch-outbound` chama `dispatchOutbound({limit:100})`).
O `cleanup()` do arquivo, porém, só alcança o próprio prefixo
(`recipient startsWith 559190` / `aggregateId startsWith opsext02i-`).

Intenção deixada por outro arquivo → é reivindicada pelo mesmo `dispatchOutbound`, o que
(a) consome a janela `take: limit` e deixa a linha do caso em `PENDING` e (b) infla `wa.sends`.

**Reproduzido deterministicamente.** Plantando 150 `PENDING` de outro dono (que o
`cleanup()` não alcança) e rodando o arquivo **isolado**:

```
antes do fix, com 150 contaminantes → 7 failed | 12 passed
   11)  expected 'PENDING' to be 'SENT'
   15)  expected 'PENDING' to be 'SENT'
   14)  expected 'PENDING' to be 'FAILED'
   16)  expected 'PENDING' to be 'NEEDS_REVIEW'
   SKIPPED expected 'PENDING' to be 'SKIPPED'
   17)  expected 1 to be +0
   11b) expected 7 to be 8
```

São as **mesmas 7 falhas** relatadas no RC3-B.1 — e sem nenhum toggle envolvido.

### Mecanismo B — dois relógios

```prisma
nextAttemptAt DateTime @default(now())     // relógio do POSTGRES
```
```ts
where: { status: "PENDING", nextAttemptAt: { lte: now } }   // `now` = new Date() do NODE
```

Medido nesta máquina, com o round-trip limitando a medida por cima
(`db − t1`, onde `t1` é o instante do Node **depois** da resposta):

```
Postgres 4-5 ms À FRENTE do Node — em 60/60 amostras
```

Consequência direta, medida:

```
linhas recém-criadas invisíveis para o próprio filtro do worker: 2 em 30
```

Uma linha despachada no mesmo instante em que nasce pode cair fora de
`nextAttemptAt <= now` e continuar `PENDING`.

> Correção de rumo honesta: mais cedo nesta investigação eu **descartei** a hipótese de
> relógio com a medida "0/40 no futuro". Aquela medida estava errada — eu comparava
> `nextAttemptAt` (início da transação do INSERT) com um `Date.now()` colhido **depois**
> do round-trip, e os ~7 ms de latência do driver mascaravam os 4-5 ms de diferença. O que
> denunciou o erro foi um dado do próprio teste: o caso 15, ao qual eu tinha acrescentado
> três `await` de diagnóstico, passava sempre enquanto os vizinhos falhavam — o atraso
> extra era o que tornava a linha elegível.

### Em produção nenhum dos dois é defeito

```
A  o worker DEVE drenar a fila inteira; `take: limit` é uma janela e o cron roda de novo
B  `nextAttemptAt` significa "não antes deste instante" — e é respeitado; a linha vence
   em milissegundos e sai no ciclo seguinte. Atraso limitado, nunca perda.
```

Fica registrado como observação de desenho (a aplicação mistura domínios de relógio:
default do banco + filtro do Node), **não** como bug. Por isso o §10 se manteve: diff de
aplicação vazio.

---

## 4. O fix (§2/§3 — a menor pré-condição, declarada)

Duas pré-condições, cada uma escrita no arquivo com o porquê:

```ts
// 1) estes casos afirmam o desfecho de UMA linha e a contagem EXATA de chamadas ao
//    provider → a fila precisa conter só o que o próprio caso criou
beforeEach(async () => { await prisma.outboundNotification.deleteMany({}); });

// 2) o caso quer uma linha ELEGÍVEL AGORA → ele diz isso, em vez de depender de dois
//    relógios concordarem
const VENCIDA = () => new Date(Date.now() - 60_000);
seedIntent(…, { nextAttemptAt: VENCIDA(), …extra })
```

Nada de "ligar todos os toggles", nada de preparação manual, nada de "rodar este arquivo
primeiro".

---

## 5. O comportamento descoberto virou contrato permanente (§4)

Três casos novos, para que isto nunca mais seja confundido com instabilidade:

```
contrato: a fila é GLOBAL          intenção de outro dono é drenada junto (wa.sends === 2)
                                   e o desfecho desta linha não muda
contrato: `take: limit` é JANELA   com backlog mais antigo, limit:2 deixa a nova em PENDING;
                                   o ciclo seguinte entrega → atraso, nunca perda
contrato: `nextAttemptAt` agenda   intenção futura não é reivindicada agora; entregue
                                   quando vence (`now` explícito)
```

E o caso de toggle ganhou a asserção que faltava — a que prova que o caminho
`OFF → SKIPPED` é de fato alcançável em produção:

```ts
expect(wa.lastInput?.toggleField).toBe("whatsappNotifyOrderRequestReady");
```

Os dois contratos de toggle já existiam no arquivo e continuam: `15)` (ON + sucesso → SENT)
e `SKIPPED` (OFF → SKIPPED).

---

## 6. Verificação (§7/§8/§9)

Sem retry seletivo, sem preparação manual, sem ordem privilegiada:

```
isolado                                    22 ✔
contaminado (150 PENDING de outro dono,
  replantados a cada rodada)               8 rodadas × 22 ✔        ← antes do fix: 7 falhas
ordem A→B (data-019 depois opsext-02)      27 ✔
ordem B→A (opsext-02 depois data-019)      27 ✔  (5 repetições)
suíte de integração completa               636 ✔  (5 de 6 rodadas — ver §7)
```

Gates:

```
unit         359 ✔ (32 arquivos)
componentes  156 ✔ (18 arquivos)   ← inclui as regressões do RC3-B e RC3-B.1
integração   636 ✔ (72 arquivos)   ← 633 + os 3 contratos novos
segurança    189 ✔ (22 arquivos)
tsc 0 · lint 0
```

---

## 7. O que NÃO está fechado — e eu não vou chamar de flake

Na **primeira** rodada da suíte completa depois do fix houve **1 falha**, e eu não capturei
a identidade dela. Nas **5 rodadas completas seguintes**: 636 ✔ cada. Não reproduzi, então
não afirmo qual foi.

O que eu sei, esse sim verificado: **o mesmo par de mecanismos existe em arquivos irmãos**,
que continuam com `cleanup()` por prefixo + `dispatchOutbound` global + `nextAttemptAt`
vindo do default do banco:

```
tests/integration/data-019-invariants.test.ts:129     cria a intenção via cancelSale e
                                                      despacha no instante seguinte
tests/integration/data-019-cancel-loyalty.test.ts:184
tests/integration/opsext-02-sending-before-io.test.ts
```

O caso `18)` do `data-019-invariants` é o candidato mais provável para aquela falha — mas
é hipótese, não prova, e fica registrada como hipótese. O conserto é o mesmo de uma linha
(`nextAttemptAt` explícito + posse da fila). **Não fiz**: o GO é `OPSEXT-02 OUTBOX`, e
expandir para outros arquivos é decisão do Bruno.

---

## 8. Produção

```
escritas em produção      = 0
runtime                   = e0f111a (inalterado)
Coxa                      = 0 de 8 produtos na vitrine
```

---

## DELIVERY

```
§1 application behavior   = toggle OFF → SKIPPED: VÁLIDO
                            toggle ON + provider OK → SENT: VÁLIDO
                            nenhum bug funcional → sem STOP por §1

root cause (corrigido)    = NÃO eram os toggles (o arquivo já mocka sendText).
                            A = fila GLOBAL: dispatchOutbound drena toda linha PENDING;
                                cleanup() do arquivo só alcança o próprio prefixo
                            B = dois relógios: nextAttemptAt = now() do POSTGRES,
                                filtro = now() do NODE; Postgres 4-5 ms à frente (60/60)

evidência A               = 150 PENDING de outro dono → 7 failed (as MESMAS 7 relatadas)
evidência B               = 2 em 30 linhas recém-criadas invisíveis ao filtro do worker

fix                       = só teste, duas pré-condições declaradas com o porquê:
                            (1) o bloco do worker é dono da fila (beforeEach purga)
                            (2) seedIntent nasce VENCIDA (nextAttemptAt explícito)
                            sem toggle, sem preparação manual, sem ordem privilegiada

contratos novos (§4)      = fila GLOBAL · `take: limit` é janela · `nextAttemptAt` agenda
                            + asserção de que o worker encaminha o toggleField correto

determinismo              = isolado 22 ✔ · contaminado 8×22 ✔ · A→B 27 ✔ · B→A 27 ✔ (5×)
suítes                    = unit 359 ✔ · componentes 156 ✔ · integração 636 ✔ · segurança 189 ✔
tsc = 0 · lint = 0

§10 application diff      = VAZIO (git diff -- src/ prisma/ → nada)
                            1 arquivo alterado no total: o próprio teste (+85 / −4)

aberto, reportado         = 1 falha não identificada na 1ª suíte completa pós-fix,
                            não reproduzida em 5 rodadas seguintes; NÃO chamada de flake.
                            3 arquivos irmãos mantêm o mesmo padrão latente (fora do escopo
                            deste GO) — data-019-invariants é o candidato mais provável

§13 linguagem             = "known flake" / "timing issue" / "random order issue" removidos
                            do RC3-B.1; o diagnóstico errado foi corrigido lá, no §9

production mutations      = 0

final verdict             = OPSEXT-02 DETERMINÍSTICO · causa real provada e fixada em contrato
```

**PARADO.** RC não buildado. Nada deployado. Coxa não publicada.

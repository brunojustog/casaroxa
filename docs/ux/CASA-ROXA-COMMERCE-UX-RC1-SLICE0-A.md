# CASA ROXA · COMMERCE UX RC1 — SLICE 0 + SLICE A

**Data:** 2026-09-18 · **Branch:** `slice0-a` (a partir de `6b597c7`, o runtime de produção)
**Commits:** `064de7e` (Slice 0 — correções) · `2645122` (Slice A — motor único)
**Produção:** INTOCADA. Nenhum deploy, nenhuma migration, nenhuma escrita: as únicas
consultas em prod neste GO foram `SELECT` (configuração de antecedência e censo do §7).
**Validação:** staging local (`dev-staging`, :3100, Postgres 5544).

---

## 1. Resumo

| | |
|---|---|
| Fase 0 (correções) | P1 ✅ · P2 ⚠️ corrigido de novo no Slice 0.1 · P3 ⚠️ mitigação, substituída pela solução estrutural no Slice 0.1 · P9 ✅ · P12 ✅ |
| Fase A (motor único) | `BuilderConfig` + `BuilderShell` entregues, visual preservado |
| Linhas dos funis | 2.054 → 1.472 (−28%), com motor compartilhado de 1.057 linhas |
| Terceira família (Coxa) | provada por teste, **não publicada** |
| Gates | unit 236 · componentes 68 · integração 543 · segurança 189 · tsc 0 · lint 0 |

O que **não** foi feito (limites do GO, todos respeitados): nova Home, novo Cardápio,
novo Empório, `/encomenda` como hub, publicação de Coxa/Sobrecoxa, mudança de preço,
mudança de catálogo, mudança de disponibilidade, migration, deploy.

---

## 2. Fase 0 — correções

### P1 · `/encomenda` não conseguia fazer entrega

**Sintoma.** A tela coletava rua, número, bairro e referência, mas **nunca enviava o CEP**.
O schema público (`publicOrderRequestSchema`) exige CEP de Jaú quando `deliveryMode=DELIVERY`.
Resultado: **toda** encomenda com entrega por essa página era recusada pelo servidor.

**Correção.** Campo CEP na seção de endereço (máscara `formatCep`, `autoComplete="postal-code"`),
entra no `canSubmit` **só como completude** (8 dígitos) e vai no POST já normalizado.
A regra territorial continua **só no servidor** — o cliente não duplica a lista de CEPs.

**RED → GREEN.** `tests/components/encomenda-client.test.tsx` — 5 falhas antes, 6 testes verdes depois:

- RED: com entrega preenchida (sem CEP), o botão "Enviar encomenda" ficava habilitado e o POST saía sem `cep`.
- GREEN: botão bloqueado sem CEP; POST leva `cep: "17201000"`; retirada não manda CEP;
  CEP de fora (01001000) passa pelo client e **quem recusa é o servidor** (mensagem exibida na tela).

**Evidência em staging.** Encomenda ER-22813 criada com `deliveryMode=DELIVERY`,
`address="Rua Teste"`, `neighborhood="Centro"` — fluxo que antes era impossível.

### P2 · "Pedido com pelo menos 0h de antecedência"

**Sintoma.** `Settings.orderLeadTimeHours = 0` em produção (é o valor de negócio correto:
o Bruno aceita pedido pro mesmo dia). O código fazia `settings?.orderLeadTimeHours ?? 48`,
e como `0 ?? 48 === 0`, a tela interpolava o número cru: *"Pedido com pelo menos 0h de antecedência"*.

**Correção.** `src/domain/lead-time.ts` — a copy tem piso de exibição de **1 hora**
(que é a antecedência real da operação: `kitchenCutoffHours = 1`, "30 min a 1 h" na fala do Bruno).
O valor gravado, a validação do servidor e a regra de negócio **não mudaram**.

**Verificado em staging com o valor de produção** (`orderLeadTimeHours = 0`):
"Pedido com **pelo menos 1 hora** de antecedência" no cabeçalho e no campo de data.
Com 48 continua "pelo menos 48 horas".

**Nota de configuração (RC1 §2 vs §11 — não era contradição).** São dois campos diferentes:
`orderLeadTimeHours` (antecedência da encomenda livre, hoje 0) e `kitchenCutoffHours`
(corte do slot de cozinha, hoje 1, alterado de 2 → 1 em 18/09 a pedido do Bruno).
Não existe tela admin para `orderLeadTimeHours` — só via banco.

### P3 · Cupom sumia no checkout agendado ⚠️ ressalva

**Sintoma.** No checkout, carrinho com item de cozinha vira encomenda agendada
(`POST /api/public/order-request`). Esse caminho **não mandava `couponCode`** — o cliente
via o desconto na tela, enviava o pedido e a intenção desaparecia. O caminho imediato
(`/api/public/order`) sempre mandou.

**Bloqueio técnico encontrado.** `OrderRequest` **não tem colunas de cupom**
(`couponId`/`couponCode`/`couponDiscount` existem só em `Sale`). Persistir o cupom na
encomenda exigiria **migration**, proibida neste GO (GO §8: reportar antes de ampliar escopo).

**Correção sem migration.** O payload do caminho agendado saiu do componente para
`src/domain/checkout-payload.ts` (função pura, testada) e a **intenção do cupom viaja na
observação**, que aparece na fila de `/encomendas` e na comanda:

```
[Cupom VOLTA10] cliente aplicou no site — conferir e lançar na confirmação.
```

Se a observação do cliente estourar os 500 caracteres do schema, quem é truncada é a
observação — a marca do cupom nunca. A tela passou a dizer a verdade: *"Como é uma
encomenda agendada, o desconto do cupom entra quando a Casa Roxa confirmar o pedido."*
O servidor segue sendo autoridade de validade, aplicabilidade, uso e valor do desconto.

**RED → GREEN.** `src/domain/checkout-payload.test.ts` — 3 falhas antes, 10 verdes depois.
**Evidência em staging:** encomenda ER-22814, `notes = "[Cupom VOLTA10] cliente aplicou no site …"`.

> **Pendência para um slice futuro (precisa de decisão do Bruno):** cupom de verdade na
> encomenda = 3 colunas em `OrderRequest` + aplicação automática na aprovação. Hoje o
> desconto depende de quem aprova lançar na venda.

### P9 · "sábado" escrito na mão no funil da marmita

**Sintoma.** O funil dizia "Pra qual sábado?", "Escolher o sábado e finalizar",
"Escolha o sábado e o horário" — mas o dia real vem de `Product.availableDays` ×
`Settings.kitchenHours`. Liberar marmita no domingo deixaria a tela mentindo.
(O "só aos sábados" da Home citado no RC1 **não existe no runtime de produção** — ele está
no commit `815c904`, que segue não publicado.)

**Correção.** `src/domain/kitchen-copy.ts`: `diaLabel(dias)` devolve o nome do dia quando a
cozinha roda num dia só ("sábado") e o genérico "dia" quando roda em mais de um. A página
calcula a partir dos dados e o funil só exibe. `NOME_DIA`/`ORDEM_DIAS` passaram a ser um
lugar só (antes havia cópia no funil do combo e no da marmita).

**Testes:** `src/domain/kitchen-copy.test.ts` (4) — inclusive o caso "liberou domingo → some o sábado".

### P12 · Casa & Churrasco carregado e nunca exibido em `/encomenda`

**Classificação: SUPERSEDED_BY_TARGET_IA** — o lugar da família na IA-alvo é o Empório
(RC1 §IA-alvo), não `/encomenda`. Aqui foi feita só a higiene: a query da página excluía
apenas `EMPORIO`, então os 10 produtos `CASA_CHURRASCO` da vitrine viajavam no payload e
**nunca eram renderizados** (a categoria não está em `CATEGORY_ORDER`). Agora a query usa
`notIn: ["EMPORIO", "CASA_CHURRASCO"]`. **Nada muda na tela** — some só o peso morto.

---

## 3. Fase A — motor único dos funis

### 3.1 O problema

`MonteSeuComboClient` (1.135 linhas) e `MonteSuaMarmitaClient` (919) eram ~70% a mesma
coisa em duas cópias: máquina de etapas, `?etapa=` na URL, voltar do navegador, rascunho em
localStorage com sanitização, guardas de etapa, tela de dia/horário, tela de dados +
endereço, rodapé com total, montagem da observação e envio da encomenda. Qualquer correção
tinha que ser feita duas vezes — e uma terceira família custaria mais 900 linhas.

### 3.2 A arquitetura entregue

A máquina virou **dado**, em TypeScript (sem banco, sem migration, sem admin):

```
src/domain/builder-config.ts    BuilderConfig + BuilderStepKind (união discriminada):
                                vitrine | escolha | revisao | resumo | agenda | dados.
                                Funções puras: chave do rascunho, progresso, etapa
                                alcançada, próxima/anterior, guardas de etapa.
src/domain/builders.ts          COMBO_BUILDER e MARMITA_BUILDER (os funis de hoje).
src/domain/builder-payload.ts   observação da cozinha, assinatura de idempotência e
                                corpo do POST — puro e testado.

src/components/public/builder/
  useBuilder.ts         useBuilderNav (URL + pushState + voltar do navegador),
                        useBuilderDraft (rascunho versionado por funil),
                        useGuardaDeEtapa.
  useBuilderCliente.ts  dados do cliente + validação (só em memória).
  BuilderShell.tsx      raiz, rodapé com total, cabeçalho/progresso, moldura do passo,
                        resumo recolhível, aside e cartão de resumo do pedido.
  BuilderEscolha.tsx    a tela de UMA decisão (lista de opções + "não quero").
  BuilderAgenda.tsx     dia e horário da cozinha.
  BuilderDados.tsx      dados do cliente, retirada/entrega, endereço, observações.
```

Cada funil ficou com **o que é dele**: o combo com preço de combo, sugestões por carne,
banner da sobremesa, extras e a revisão com desconto; a marmita com "quero/sem",
preço fechado e quantidade.

**Invariantes preservadas.** Mesmo DOM e mesmas classes do protótipo (nenhum redesenho);
chaves de rascunho iguais às que já estão nos aparelhos dos clientes
(`casaroxa_monte_combo_v2`, `casaroxa_monte_marmita_v1`) — ninguém perde o combo pela
metade; `trackLead` no mesmo ponto do fluxo (perda de evento = 0); servidor continua
autoridade de preço, disponibilidade, horário e validação — o navegador **não manda preço**
(teste explícito).

### 3.3 Métricas

| | Antes (`6b597c7`) | Depois (`2645122`) |
|---|---|---|
| `MonteSeuComboClient.tsx` | 1.135 | 835 |
| `MonteSuaMarmitaClient.tsx` | 919 | 637 |
| **Soma dos funis** | **2.054** | **1.472 (−28%)** |
| Motor compartilhado | — | 1.057 (625 componentes + 168 hooks + 264 domínio) |
| Custo de uma 3ª família | ~900 linhas novas | ~18 linhas de config + a página de dados |
| Duplicação das telas comuns | 2 cópias | 1 |

O total de linhas cresce (2.054 → 2.529) porque o motor é código novo e testável; o que
importa é que **o custo por funil caiu** e a lógica crítica saiu do componente para funções
puras com teste.

### 3.4 Prova da terceira família (Coxa e Sobrecoxa) — não publicada

Sem tocar em catálogo, disponibilidade ou rota, dois testes provam que uma família nova é
só uma config: `src/domain/builder-config.test.ts` (config `COXA` com 3 escolhas: chave de
rascunho própria, "Etapa X de 4", ordem das escolhas, guardas) e
`tests/components/builder-engine.test.tsx` (o motor roda essa config de ponta a ponta:
URL, voltar do navegador, rascunho, guarda de etapa). Nenhuma rota nova, nenhum produto novo.

### 3.5 Paridade

- `tests/components/monte-marmita.test.tsx` (6): abre na mistura com a mais pedida marcada,
  caminha pelas 5 escolhas guardando o "sem arroz", quantidade multiplica o total,
  envio manda `kind=SEMANAL`, `kitchenScheduled=true`, slot, itens e a observação
  `[Monte sua Marmita] 1) 1× Marmita de Costela G: sem arroz`, dispara `trackLead` e
  navega pro comprovante; entrega sem CEP não passa.
- `tests/components/builder-engine.test.tsx` (10): `?etapa=` na URL, **voltar do navegador
  real** (popstate), modo edição (`?edit=1`), "alcançado", guarda de URL colada,
  rascunho salvo/lido/descartado por versão, isolamento entre funis e aba anônima
  (localStorage bloqueado não derruba o funil).

### 3.6 Conferência visual (staging)

Percorridos os dois funis no navegador, tela a tela: combo 01→carne→arroz ("Não quero
arroz" + aviso "Sem arroz")→mandioca→farofa→maionese→revisão (com a dica do preço de combo)
→"Combo montado!"→data→dados→envio real (**ER-22815**, itens itemizados: Costela 1kg 139,90
+ Maionese 500g 22,90, preço vindo do servidor); marmita mistura→4 "quero/sem"→revisão com
"Sem arroz" e o stepper de quantidade, e o **voltar do navegador** devolvendo pra "Quer farofa?".
Larguras conferidas: 360, 390 e a largura do painel; o `aside` "Seu combo" (desktop)
continua no DOM com o total correto.

---

## 4. Gates

| Suíte | Resultado |
|---|---|
| `npx tsc --noEmit` | 0 erros |
| `npm run lint` | 0 avisos, 0 erros |
| unit (`vitest run`) | 236 ✅ (25 arquivos) — eram 181 |
| componentes | 68 ✅ (11 arquivos) — eram 46 |
| integração | 543 ✅ (65 arquivos) |
| segurança | 189 ✅ (22 arquivos) |

**Flake conhecido:** `opsext-02-outbox` e `data-006-webhook-concurrent` (suítes de
concorrência) falharam em execuções intermediárias e passaram isoladas e na re-execução
completa (543/543). Não têm relação com este slice — nenhum arquivo delas foi tocado.

**Ruído de ambiente (staging):** a suíte de integração apaga produtos; o `db:seed` recria
16 combos e o `clearAll` de `data-001`/`data-007` não limpa `ComboItem` → violação de FK.
Resolvido limpando os combos do banco de staging. Vale registrar como lição: **rodar o
seed no staging quebra a suíte de integração até limpar os combos**.

---

## 5. Achados novos (não corrigidos — fora do escopo deste GO)

1. **CEP não é persistido em lugar nenhum.** Nem `OrderRequest` nem `Sale` têm coluna de CEP:
   ele é só um portão de área de entrega. Quem entrega usa rua + número + bairro. É coerente
   entre os fluxos (não é regressão do P1), mas se o Bruno quiser o CEP na comanda, é coluna nova.
2. **Cupom na encomenda** (ver P3): precisa de 3 colunas em `OrderRequest` para deixar de
   depender de quem aprova.
3. **`orderLeadTimeHours` não tem tela admin** — só por banco. Se virar um número que o Bruno
   queira mexer, entra no formulário de configurações.

---

## 6. Emenda da Home ao RC1 (registro — implementação pendente)

Decisão do Bruno neste GO, incorporada à IA-alvo: o **primeiro bloco comercial da Home** são
**dois cards — Combo Costela e Combo Frango** (desktop lado a lado, celular empilhados);
sai o bloco "Praticidade pra sua semana" e a marmita deixa de ser card principal.
O commit `815c904` (Home com os cards de combo, link direto `?combo=` e "Hoje —" na data)
segue **commitado e não publicado**, aguardando o slice da Home.

---

## 7. Reconciliação do censo (§28 do GO)

O RC1 dizia "82 itens visíveis, 89% levar pra casa". O número 82 está certo como
**catálogo vendável**, mas **não é o que o cardápio mostra** — `getPublicMenu()` exclui
`EMPORIO`. Números reais de produção (consulta somente leitura, 18/09/2026):

| Categoria | Na vitrine (`active` + `showInMenu` + preço > 0) | Ativos |
|---|---|---|
| EMPORIO | 51 | 113 |
| CONGELADOS | 12 | 45 |
| CASA_CHURRASCO | 10 | 13 |
| ACOMPANHAMENTOS | 4 | 14 |
| COSTELA | 3 | 5 |
| FRANGO | 2 | 7 |
| SUINOS / EXTRAS / BEBIDAS | 0 | 9 / 13 / 13 |
| **Total produtos** | **82** | 232 |
| Combos | 2 | — |

**Leitura correta:**
- `/cardapio` mostra **31 produtos + 2 combos** (82 − 51 do Empório).
- `/emporio` mostra os **51** do Empório.
- Dentro dos 31 do cardápio, **22 são "levar pra casa"** (12 congelados + 10 Casa & Churrasco)
  e só **9 são refeição pronta** (2 frango + 3 costela + 4 acompanhamentos).
- Ou seja: a afirmação "89% levar pra casa" vale para o catálogo inteiro (73/82); dentro do
  cardápio a proporção é **71%** (22/31). O argumento da IA-alvo continua de pé — o cardápio
  está dominado por item de prateleira e a refeição pronta aparece pouco — mas o número certo é 71%.

---

## 8. Próximo GO recomendado

SLICE B (Home, já com a emenda do §6 e o deploy do `815c904` incorporado) → C (Cardápio) →
E (hub `/encomenda`) → D (Empório) → F (Coxa, que agora é config + página) → G (analytics).


---

## 9. Evolução depois do review (SLICE 0.1)

Este documento registra o Slice 0 e o Slice A **como foram entregues**. O review do Bruno
mudou duas classificações, e o SLICE 0.1 (`docs/ux/CASA-ROXA-COMMERCE-UX-RC1-SLICE0-1.md`)
substituiu as soluções abaixo — a história fica aqui, o contrato vigente está lá:

- **P2 (§2) — `NEEDS CORRECTION` → FIXED no Slice 0.1.** O piso de copy de 1 hora descrito
  acima **foi revertido**: anunciar "pelo menos 1 hora" com `orderLeadTimeHours = 0` é
  prometer uma restrição que o servidor não aplica. Regra vigente: a frase só aparece quando
  `orderLeadTimeHours > 0`; com 0, nenhuma copy de antecedência é renderizada.
- **P3 (§2) — `MITIGATED` → FIXED IN STAGING no Slice 0.1.** A marca `[Cupom X] …` na
  observação era **mitigação**, não solução: dependia de leitura humana. O Slice 0.1 criou
  `OrderRequest.requestedCouponCode` (migration aditiva) e passou a validar e consumir o
  cupom na aprovação, dentro da transação que cria a Sale, reusando `applyCouponInTransaction`
  (DATA-005). `appendCouponIntent` foi removido; nenhum fluxo lê cupom de `notes`.
  A encomenda ER-22814 de staging permanece com a marca antiga no texto como evidência
  desta fase.
- O restante deste documento (P1, P9, P12, motor único, métricas, censo) continua válido.

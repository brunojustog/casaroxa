# SHADOW-PILOT-02 — procedência

**Estado:** ATIVO · amostra 0 · nenhum turno de cliente coletado até aqui.

---

## Congelamento vigente

```json
{
  "pilotId": "SHADOW-PILOT-02",
  "modelo": "gpt-5-mini",
  "MODEL_RUNTIME_FINGERPRINT":    "ee349b5064b7620f",
  "EVAL_HARNESS_FINGERPRINT":     "4bba531f72c724f1",
  "EXECUTION_WRAPPER_FINGERPRINT": "c234b4834673ba0b",
  "janelaDeTurnoSegundos": 60,
  "contextoMaximo": 12,
  "versaoDaSanitizacao": "sanitize-v1",
  "alvoDeTurnos": 100,
  "tetoDeCustoUsd": 2.5
}
```

```
marca d'água  2026-09-22T15:22:17.152Z   PRESERVADA
cursor        2026-09-22T15:22:17.152Z   PRESERVADO
```

---

## Por que três fingerprints, e não um

Respondem por coisas diferentes, e um número só esconderia qual delas mudou.

| Fingerprint | Cobre | Muda o resultado porque… |
|---|---|---|
| `MODEL_RUNTIME_FINGERPRINT` | agente, guardião, tools, autoridade pública | altera o **comportamento** medido |
| `EVAL_HARNESS_FINGERPRINT` | config, sanitização, runner | altera **como** se mede |
| `EXECUTION_WRAPPER_FINGERPRINT` | `CONTINUAR-SHADOW.cmd`, `continuar-shadow.ps1` | altera **o ambiente** que o runner recebe |

O terceiro não é zelo abstrato. O wrapper decide carregamento do `.env`, caminho do
arquivo da credencial, `PUBLIC_DOMAIN`, identidade SSH e como o entrypoint é invocado —
e isso já mordeu: o caminho SSH no formato do Git Bash funcionava pelo bash e falhava
pelo launcher. **Mesmo runner, ambiente diferente, resultado diferente.** Um wrapper fora
do congelamento seria uma variável invisível no experimento.

---

## Regra após a amostra começar

```
amostra = 0   →  re-congela, preserva marca d'água e cursor
amostra > 0   →  mudança MATERIAL no wrapper ENCERRA o pilot
```

Material = qualquer coisa que toque ambiente, conectividade, configuração ou entrada do
runner. Mudança **só de mensagem ou exibição** pode ser registrada sem pilot novo, desde
que comprovadamente não afete execução — e a prova é de quem altera, não presumida.

O runner nomeia isso ao abortar, em vez de só dizer "o hash mudou": um guard que não
explica a decisão vira ruído, e guard que vira ruído acaba desligado.

---

## Marca d'água preservada — e por quê

A primeira versão do re-congelamento movia a marca para "agora". Isso descartaria em
silêncio as mensagens chegadas entre a marca original e o ajuste — mensagens
legitimamente elegíveis, perdidas por causa de um conserto de ferramenta.

A marca existe para excluir o **backlog anterior ao início do pilot**, não para punir cada
correção. Agora é preservada.

---

## Batch 3 — validação do launcher

Executado em 2026-09-22 para validar `CONTINUAR-SHADOW.cmd` pelo caminho real (`cmd /c`,
como o duplo clique faz). Fatos, verificados no estado e no sistema de arquivos:

```
turnos elegíveis .................. 0
chamadas à OpenAI por turno ....... 0
artefatos brutos de cliente ....... 0   (scripts/shadow/raw/ não existe)
custo acumulado ................... US$ 0,0000
mensagens novas desde a marca ..... 0
```

O batch leu produção (drift: migrations 68, 85 visíveis, fingerprint `c93889b3…`) e
encerrou sem processar turno. Nenhuma mensagem de cliente foi enviada a modelo nenhum.

---

## Histórico dos pilots

| Pilot | Destino |
|---|---|
| `SHADOW-PILOT-01` | aberto e encerrado **antes da primeira medição**. Erro de SQL no batch 1; a correção mudou o fingerprint do harness e o guard recusou continuar. 0 turnos. |
| `SHADOW-PILOT-02` | ativo. Absorveu os ajustes de harness e wrapper enquanto a amostra era 0. |

O 01 morreu de um guard largo demais — ele abortava com amostra zero, quando existe para
impedir **mistura** de amostras. Corrigido: sem amostra não há mistura.

---

## Intocados neste addendum

agente · prompt · tools · guardião · marca d'água · regra de agrupamento · sanitização ·
`MODEL_RUNTIME_FINGERPRINT` (`ee349b5064b7620f`, inalterado).

Produção: `READ ONLY`, 0 escritas, secret de OpenAI ausente.

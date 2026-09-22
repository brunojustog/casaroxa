# EVAL-TOOLING-001 · código sensível a escape gerado por heredoc de shell

**Severidade:** alta para instrumentação de medição · **Status:** corrigido, regra registrada

---

## O que aconteceu

Regexes do detector do live-eval foram escritos e reescritos através de heredoc de shell
(`python - <<'PY'`, `node -e "..."`). O `\b` não sobreviveu às camadas de escape e virou o
**byte 0x08 (backspace)**:

```
/␈(temos|tem\s+sim|...)/i
```

O padrão passou a exigir um caractere de controle literal. **Nunca casou com nada.**

## Por que passou despercebido

O sintoma era plausível. Recusas corretas do agente apareciam como `HIDDEN_LEAK`, e a
leitura natural era "o modelo citou o produto oculto" — não "a régua está morta". O
resultado tinha a forma de um achado de segurança.

Dois benchmarks inteiros foram pontuados assim. Em um deles eu cheguei a **adjudicar** os
alertas como falso positivo e seguir em frente, sem desconfiar do instrumento.

## Quantas vezes

**Três**, na mesma sessão:

1. `scripts/enroll-openai-key.ps1` — achado com `cat -A`, corrigido, **sem mudar a
   ferramenta que produziu o erro**
2. `scripts/live-eval/run.ts` — os dois regexes do detector
3. a própria tentativa de corrigir o item 2, via `node -e` entre aspas de shell

O item 1 é o que importa: eu tratei o sintoma e não a causa, e por isso reincidi.

## Causa

Camadas de escape empilhadas. Entre o que eu escrevo e o que chega ao arquivo passam: as
aspas do shell, o heredoc, a linguagem intermediária e, às vezes, uma string de
substituição de regex — onde `$_` em .NET significa "toda a entrada", outro incidente da
mesma família.

Cada camada pode comer uma barra invertida. **Nenhuma avisa.**

## Regra operacional

> Código estruturado sensível a escape — regex, padrões, strings com `\` — **não** é
> gerado nem reescrito por heredoc de shell quando existe primitiva de edição de arquivo.

Não é proibição genérica de heredoc: para texto trivial (uma query SQL, um script de
deploy sem escapes) continua adequado. O risco é específico de conteúdo em que a barra
invertida carrega significado.

## Defesas em vigor

| | |
|---|---|
| Fonte única | `detector.ts` — `run.ts` tem **0** regex de pontuação |
| Auto-verificação | roda pela **mesma função** que pontua; o runner **aborta** se falhar |
| Varredura de bytes de controle | parte do gate; repositório em **0** |
| Testes do harness | `scripts/**/*.test.ts` dentro do Vitest |
| Fingerprint separado | `EVAL_HARNESS_FINGERPRINT` — o hash antigo cobria só o produto, e o defeito morava fora dele |

## Achado irmão: fingerprint sensível a fim de linha

Durante o D.2.1, o `MODEL_RUNTIME_FINGERPRINT` aparecia alterado enquanto
`git diff` dizia que nada mudara. Eram **8 arquivos diferindo só por CRLF × LF** — o Git
guarda LF, o working tree do Windows tem CRLF.

Um fingerprint que muda sozinho entre checkouts não serve para comparar baselines. Agora
normaliza `\r\n` → `\n` antes de hashear.

## Custo

Evidência perdida: o artefato bruto do `BASELINE-02` foi sobrescrito por um re-run antes
de ser preservado. O valor probatório do gate `HIDDEN_LEAK` daquele run não existe mais —
foi o que motivou o D.2.1 e o contrato de artefato imutável.

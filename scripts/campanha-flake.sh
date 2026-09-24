#!/usr/bin/env bash
# G0.6 §7 — campanha capturada em matriz para a falha histórica não reproduzida da
# suíte de segurança.
#
# REGRA DO §8: PARA na primeira falha. Não existe "rodar até ficar verde" aqui — uma
# estatística bonita construída por insistência é pior que nenhuma, porque parece
# evidência.
#
# Cada execução grava um relatório JSON próprio, que sobrevive à sessão:
#   <destino>/<celula>-<n>.json
#
# A matriz também PROVA que cada botão pegou, em vez de confiar na flag:
#   - ordem       → sequência de arquivos registrada por execução
#   - paralelismo → sobreposição real de intervalos [start, end] entre arquivos
#
# Uso:  bash scripts/campanha-flake.sh [destino]
set -uo pipefail

DEST="${1:-./.campanha-flake}"
mkdir -p "$DEST"
CFG="vitest.security.config.ts"
FALHOU=0

# Lê o relatório e imprime uma linha de resumo + as provas de configuração.
resumir() {
  node -e '
const fs = require("fs");
const p = process.argv[1], celula = process.argv[2];
if (!fs.existsSync(p)) { console.log(`${celula} | SEM RELATORIO`); process.exit(3); }
const r = JSON.parse(fs.readFileSync(p, "utf8"));
const arquivos = (r.testResults || []).map(f => ({
  nome: f.name.split(/[\\/]/).pop(),
  ini: f.startTime,
  fim: f.endTime ?? (f.startTime + (f.endTime ?? 0)),
}));
// Sobreposicao = paralelismo de verdade.
let sobrepoe = 0;
for (let i = 0; i < arquivos.length; i++)
  for (let j = i + 1; j < arquivos.length; j++)
    if (arquivos[i].ini < arquivos[j].fim && arquivos[j].ini < arquivos[i].fim) sobrepoe++;
const ordem = arquivos.map(a => a.nome).join(",");
fs.writeFileSync(p.replace(/\.json$/, ".ordem.txt"), ordem);
console.log(`${celula} | testes=${r.numTotalTests} falhas=${r.numFailedTests} arquivos=${arquivos.length} paresSobrepostos=${sobrepoe}`);
for (const f of r.testResults || [])
  for (const a of f.assertionResults || [])
    if (a.status !== "passed")
      console.log(`   FALHA: ${f.name.split(/[\\/]/).pop()} > ${(a.ancestorTitles||[]).join(" > ")} > ${a.title}\n          ${(a.failureMessages||[]).join(" ").split("\n")[0]}`);
process.exit(r.numFailedTests > 0 ? 1 : 0);
  ' "$1" "$2"
}

# Executa e REGISTRA, sem interromper a campanha. Só para a célula diagnóstica.
rodar_sem_parar() {
  local celula="$1"; shift
  local saida="$DEST/$celula.json"
  npx vitest run --config "$CFG" --outputFile.json="$saida" "$@" > "$DEST/$celula.log" 2>&1
  resumir "$saida" "$celula"
}

rodar() {
  local celula="$1"; shift
  local saida="$DEST/$celula.json"
  npx vitest run --config "$CFG" --outputFile.json="$saida" "$@" > "$DEST/$celula.log" 2>&1
  resumir "$saida" "$celula"
  local st=$?
  if [ "$st" != "0" ]; then
    echo ">>> §8: PARANDO A CAMPANHA. Investigar ESTA falha: $saida"
    FALHOU=1
  fi
  return $st
}

echo "=================================================================="
echo " CAMPANHA DE CAPTURA — flake histórico da suíte de segurança"
echo " destino: $DEST"
echo "=================================================================="

echo
echo "── célula A — serial (padrão), ordem padrão ───────────────────────"
for i in 1 2 3 4 5; do rodar "A-serial-$i" --no-file-parallelism || break; done

if [ "$FALHOU" = "0" ]; then
  echo
  echo "── célula B — workers paralelos (DIAGNÓSTICO) ─────────────────────"
  echo "   A suíte inteira compartilha UM banco (staging 5544) e a linha Settings id=1."
  echo "   Rodar os arquivos em paralelo faz um medir o trabalho do outro. Esta célula não"
  echo "   é tentativa de reprodução: é a medição de POR QUE \`fileParallelism: false\`"
  echo "   existe. Falha aqui é resultado esperado e NÃO interrompe a campanha — mas fica"
  echo "   registrada com nome e asserção, como qualquer outra."
  B_FALHAS=0
  for i in 1 2 3; do
    rodar_sem_parar "B-paralelo-$i" --fileParallelism || B_FALHAS=$((B_FALHAS + 1))
  done
  echo "   → células B com falha: $B_FALHAS de 3"
fi

if [ "$FALHOU" = "0" ]; then
  echo
  echo "── célula C — ordem embaralhada (sementes distintas) ──────────────"
  for s in 11 22 33; do
    rodar "C-shuffle-$s" --no-file-parallelism --sequence.shuffle --sequence.seed="$s" || break
  done
fi

if [ "$FALHOU" = "0" ]; then
  echo
  echo "── célula D — cada arquivo de segurança ISOLADO ───────────────────"
  for f in tests/security/*.test.ts; do
    nome="$(basename "$f" .test.ts)"
    rodar "D-isolado-$nome" --no-file-parallelism "$f" || break
  done
fi

echo
echo "=================================================================="
if [ "$FALHOU" = "0" ]; then
  echo " CAMPANHA LIMPA — nenhuma falha em nenhuma célula."
  echo " Isso NÃO é causa-raiz. É ausência de reprodução."
else
  echo " CAMPANHA INTERROMPIDA por falha — ver acima."
fi
echo "=================================================================="
exit "$FALHOU"

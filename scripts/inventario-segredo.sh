#!/usr/bin/env bash
# G0.8-PRE §A1 — inventário de exposição de um segredo, SEM exibir o segredo.
#
# Regra absoluta deste script: o valor nunca é impresso, nunca vira argumento de linha de
# comando, nunca é escrito em arquivo. Ele é lido para uma variável, usado como padrão de
# busca via stdin do `grep -f -`, e descartado.
#
# A saída é só: FOUND / NOT FOUND por superfície, mais um FINGERPRINT seguro (sha256
# truncado) para que se possa falar da chave sem citá-la.
#
# Uso:  bash scripts/inventario-segredo.sh [NOME_DA_VAR]
set -uo pipefail

VAR="${1:-ANTHROPIC_API_KEY}"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"

VALOR="$(grep -m1 "^${VAR}=" "$RAIZ/.env" 2>/dev/null | cut -d= -f2- | tr -d '"'"'"'\r')"
if [ -z "$VALOR" ]; then
  echo "  ${VAR}: não encontrado em .env — nada a inventariar"
  exit 2
fi

FP="$(printf '%s' "$VALOR" | sha256sum | cut -c1-12)"
echo "=================================================================="
echo " INVENTÁRIO DE EXPOSIÇÃO — ${VAR}"
echo " fingerprint (sha256, 12): ${FP}"
echo " comprimento: ${#VALOR} caracteres"
echo " o VALOR não aparece nesta saída em nenhuma hipótese"
echo "=================================================================="

# Busca literal recebendo o padrão por stdin — nunca por argv.
existe_em() {
  local alvo="$1"
  [ -e "$alvo" ] || { echo "AUSENTE"; return; }
  if printf '%s\n' "$VALOR" | grep -qFf - "$alvo" 2>/dev/null; then echo "FOUND"; else echo "NOT FOUND"; fi
}

conta_em_dir() {
  local dir="$1"; shift
  [ -d "$dir" ] || { echo "AUSENTE"; return; }
  local n
  n="$(printf '%s\n' "$VALOR" | grep -rlFf - "$dir" "$@" 2>/dev/null | wc -l | tr -d ' ')"
  if [ "$n" = "0" ]; then echo "NOT FOUND"; else echo "FOUND ($n arquivo(s))"; fi
}

echo
echo "── 1. repositório (árvore de trabalho) ────────────────────────────"
echo "  fora de .env:                 $(printf '%s\n' "$VALOR" | { grep -rlFf - "$RAIZ" --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.next --exclude=.env 2>/dev/null | wc -l | tr -d ' '; } | sed 's/^0$/NOT FOUND/;s/^[1-9].*/FOUND/')"
echo "  em .env (esperado, é a fonte): $(existe_em "$RAIZ/.env")"
echo "  em .env.staging:               $(existe_em "$RAIZ/.env.staging")"

echo
echo "── 2. histórico do git ────────────────────────────────────────────"
echo "  .env alguma vez commitado:    $( [ -z "$(cd "$RAIZ" && git log --all --oneline -- .env 2>/dev/null)" ] && echo "NOT FOUND" || echo "FOUND" )"
# Prefixo do provedor é seguro de imprimir; pega QUALQUER chave Anthropic já commitada.
PREF="$(cd "$RAIZ" && git grep -l "sk-ant-" $(git rev-list --all 2>/dev/null | head -400) 2>/dev/null | wc -l | tr -d ' ')"
echo "  padrão 'sk-ant-' em 400 commits recentes: $( [ "$PREF" = "0" ] && echo "NOT FOUND" || echo "FOUND ($PREF)" )"

echo
echo "── 3. histórico de shell ──────────────────────────────────────────"
echo "  ~/.bash_history:              $(existe_em "$HOME/.bash_history")"
PS_HIST="$APPDATA/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt"
echo "  PowerShell PSReadLine:        $(existe_em "$PS_HIST")"

echo
echo "── 4. artefatos de teste / scratchpad ─────────────────────────────"
echo "  scratchpad da sessão:         $(conta_em_dir "${SCRATCH:-/nonexistent}")"
echo "  tests/ do repositório:        $(conta_em_dir "$RAIZ/tests")"
echo "  docs/ do repositório:         $(conta_em_dir "$RAIZ/docs")"

echo
echo "── 5. transcrições locais do Claude ───────────────────────────────"
echo "  projetos .claude:             $(conta_em_dir "${CLAUDE_PROJETOS:-/nonexistent}")"

echo
echo "── 6. produção (remoto) ───────────────────────────────────────────"
echo "  (verificado em passo separado — ver saída do inventário remoto)"
echo
echo "=================================================================="

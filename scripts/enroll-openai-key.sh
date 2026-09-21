#!/usr/bin/env bash
#
# Inserção da credencial da OpenAI — uma vez, por uma pessoa.
#
# Este script existe porque o Bruno não faz manutenção técnica de rotina, e o jeito
# "óbvio" de gravar um segredo é justamente o inseguro:
#
#   echo "sk-..." > arquivo        <- fica no histórico do shell
#   export OPENAI_API_KEY=sk-...   <- fica no histórico E em `ps`
#   nano arquivo                   <- some no swap do editor, permissão errada
#
# Aqui o valor é lido do terminal sem eco, nunca passa por argumento de linha de comando
# (`ps` não o vê), nunca vai para o histórico, nunca é impresso — nem em pedaço. Gravação
# atômica, permissão 0600 aplicada ANTES de o conteúdo existir no destino.
#
# Fora do runtime da aplicação de propósito: o app só lê o arquivo. Não existe endpoint
# web para cadastrar chave, e não deve existir.
#
# Uso:
#   ./scripts/enroll-openai-key.sh [caminho-de-destino]
#
set -euo pipefail

DESTINO="${1:-/opt/casaroxa/secrets/openai_api_key}"
DIR="$(dirname "$DESTINO")"

echo "Destino: $DESTINO"
echo

if [ ! -t 0 ]; then
  echo "ERRO: rode isto num terminal interativo." >&2
  echo "Ler de pipe arriscaria o valor ficar no histórico ou num arquivo intermediário." >&2
  exit 1
fi

mkdir -p "$DIR"
chmod 700 "$DIR" 2>/dev/null || true

# `read -s` não ecoa. `< /dev/tty` garante que vem do teclado, não de redirecionamento.
printf 'Cole a chave da OpenAI e tecle Enter (nada será exibido): '
IFS= read -rs CHAVE < /dev/tty
printf '\n'

if [ -z "${CHAVE:-}" ]; then
  echo "ERRO: valor vazio. Nada foi gravado." >&2
  exit 1
fi

# Única validação: não vazio. Não checamos prefixo nem tamanho — formato de chave muda
# com o tempo, e um validador desatualizado recusaria credencial boa.

# Gravação atômica: escreve num temporário no MESMO diretório (para o rename não cruzar
# sistema de arquivos) e só então move por cima. Nunca existe um destino meio escrito.
TMP="$(mktemp "$DIR/.openai_key.XXXXXX")"
chmod 600 "$TMP"
printf '%s' "$CHAVE" > "$TMP"
mv -f "$TMP" "$DESTINO"
chmod 600 "$DESTINO"

# Limpa a variável da memória do shell antes de sair.
unset CHAVE

BYTES="$(wc -c < "$DESTINO" | tr -d ' ')"
echo "Gravado."
echo "  permissão: $(stat -c '%a %U:%G' "$DESTINO" 2>/dev/null || stat -f '%Lp %Su:%Sg' "$DESTINO")"
echo "  tamanho:   ${BYTES} bytes"
echo
echo "O conteúdo NÃO é exibido — nem parcialmente. Um prefixo de chave ainda é chave."
echo "Para conferir se a aplicação enxerga:  credencial configurada = sim/não"

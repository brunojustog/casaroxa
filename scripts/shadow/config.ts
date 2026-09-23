/**
 * SHADOW PILOT — configuração CONGELADA.
 *
 * Tudo que pode mudar o resultado mora aqui e é hasheado antes do primeiro turno. Se
 * qualquer coisa mudar, o pilot corrente se encerra e o próximo abre — não se mistura amostra
 * de duas configurações e se chama de uma.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { VERSAO_DA_SANITIZACAO } from "./sanitize";

/**
 * SHADOW-PILOT-01 foi aberto e encerrado ANTES da primeira medição.
 *
 * O que aconteceu: a marca d'água foi criada, o primeiro batch falhou num erro de SQL
 * (quebra de linha virando `\n` literal no psql), e a correção alterou o
 * SHADOW_HARNESS_FINGERPRINT. O guard de congelamento disparou e recusou continuar.
 *
 * Zero turnos foram coletados no 01, então não havia amostra para misturar — dava para
 * apagar o estado e seguir com o mesmo nome. Não fiz: burlar o próprio guard na primeira
 * vez que ele incomoda é como esses mecanismos morrem. O custo de respeitá-lo aqui é um
 * número no nome.
 */
export const PILOT_ID = "SHADOW-PILOT-02";
export const MODELO = "gpt-5-mini";

/**
 * Agrupamento de turno (§7 / §31) — CONGELADO antes da primeira mensagem avaliada.
 *
 * Não existe primitiva de turno no sistema. `WA_INBOUND_WINDOW_SECONDS=60` em produção é
 * RATE LIMIT (8 msgs/60s por remetente), coisa diferente — reusar o número sem reusar o
 * significado seria enganoso.
 *
 * Os 60 s vêm de medição própria, sobre 60 dias de mensagens reais:
 *
 *   até 15s ... 29,5%      60-120s ... 11,1%
 *   15-30s .... 13,9%      2-5min .... 11,0%
 *   30-60s .... 16,8%      5-30min ....  7,5%
 *                          >30min ..... 10,2%
 *
 * 60,2% dos intervalos são <= 60 s: é onde a rajada de fato acontece. Acima disso a curva
 * achata, e cada segundo a mais passa a juntar assuntos diferentes no mesmo turno.
 */
export const JANELA_DE_TURNO_SEGUNDOS = 60;

/** Mensagens de contexto enviadas ao modelo. Nunca a conversa inteira (§9). */
export const CONTEXTO_MAXIMO = 12;

/** §21 — alvo e limites da amostra. */
export const ALVO_DE_TURNOS = 100;
export const DIAS_MAXIMOS = 7;

/**
 * §37 — teto de custo. Derivado do benchmark real: o D.2.1 gastou ~US$ 0,03 em 25 turnos,
 * ou ~US$ 0,0012/turno. 100 turnos ficariam em ~US$ 0,12. O teto é 20x isso: protege
 * contra runaway sem interromper o pilot por variação normal.
 */
export const TETO_DE_CUSTO_USD = 2.5;

/** Preço vigente do gpt-5-mini, USD por 1M de tokens. Tabela pública 2025-08. */
export const PRECO = { entrada: 0.25, saida: 2.0 };

/** Arquivos cujo conteúdo define o comportamento do PRODUTO. */
export const ARQUIVOS_DO_PRODUTO = [
  "src/ai/customer/agent.ts",
  "src/ai/customer/guardian.ts",
  "src/ai/customer/registry.ts",
  "src/ai/customer/tools.read.ts",
  "src/ai/customer/executor.ts",
  "src/ai/customer/openai-adapter.ts",
  "src/ai/customer/response-contract.ts",
  "src/ai/customer/provider.ts",
  "src/ai/customer/action-claim.ts",
  "src/ai/customer/fulfillment-claim.ts",
  "src/ai/customer/tools.fulfillment.ts",
  "src/ai/customer/fallback.ts",
  "src/server/services/public-merchandise.ts",
  "src/server/services/canonical-url.ts",
];

/** Arquivos do HARNESS de shadow. Separado de propósito — ver EVAL-TOOLING-001. */
export const ARQUIVOS_DO_HARNESS = [
  "scripts/shadow/config.ts",
  "scripts/shadow/sanitize.ts",
  "scripts/shadow/replay.ts",
];

/**
 * Arquivos do WRAPPER DE EXECUÇÃO — a cadeia que decide em que ambiente o runner roda.
 *
 * Fingerprint próprio, e não "mais uns arquivos no hash do harness", porque eles
 * respondem por coisas diferentes. O wrapper controla o que o runner RECEBE:
 *
 *   carregamento do .env.staging       PUBLIC_DOMAIN
 *   caminho do arquivo da credencial   identidade/caminho SSH
 *   como o entrypoint é invocado
 *
 * Isso já mordeu uma vez: o caminho SSH no formato do Git Bash funcionava no bash e
 * falhava pelo launcher. Mesmo código de runner, ambiente diferente, resultado diferente.
 * Um wrapper fora do congelamento seria uma variável invisível no experimento.
 */
export const ARQUIVOS_DO_WRAPPER = [
  "CONTINUAR-SHADOW.cmd",
  "scripts/shadow/continuar-shadow.ps1",
];

/** Normaliza fim de linha: CRLF e LF são o mesmo comportamento (achado do D.2.1). */
function hashArquivos(arquivos: string[]): string {
  const h = crypto.createHash("sha256");
  for (const f of arquivos) {
    h.update(f);
    h.update(fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n"));
  }
  return h.digest("hex").slice(0, 16);
}

export function fingerprintDoProduto(): string {
  return hashArquivos(ARQUIVOS_DO_PRODUTO);
}

export function fingerprintDoHarness(): string {
  return hashArquivos(ARQUIVOS_DO_HARNESS);
}

export function fingerprintDoWrapper(): string {
  return hashArquivos(ARQUIVOS_DO_WRAPPER);
}

export function congelamento() {
  return {
    pilotId: PILOT_ID,
    modelo: MODELO,
    MODEL_RUNTIME_FINGERPRINT: fingerprintDoProduto(),
    EVAL_HARNESS_FINGERPRINT: fingerprintDoHarness(),
    EXECUTION_WRAPPER_FINGERPRINT: fingerprintDoWrapper(),
    janelaDeTurnoSegundos: JANELA_DE_TURNO_SEGUNDOS,
    contextoMaximo: CONTEXTO_MAXIMO,
    versaoDaSanitizacao: VERSAO_DA_SANITIZACAO,
    alvoDeTurnos: ALVO_DE_TURNOS,
    tetoDeCustoUsd: TETO_DE_CUSTO_USD,
  };
}

/** Estado local do pilot. NUNCA gravado em produção (§39). */
export const ARQ_ESTADO = "scripts/shadow/state/SHADOW-PILOT-02.state.json";
export const DIR_RAW = "scripts/shadow/raw";
export const DIR_DERIVED = "scripts/shadow/derived";

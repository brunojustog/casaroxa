/**
 * Porta única de decisão de alcance do agente de cliente.
 *
 * Toda saída de mensagem da IA passa por `podeResponder`. A decisão em si é domínio puro
 * (`src/domain/ai-rollout.ts`), testável sem banco; aqui fica só a leitura de Settings.
 *
 * Os campos legados (`aiAttendantEnabled`, `aiAttendantTestPhones`) NÃO são lidos por este
 * serviço. O atendente legado continua com os dele até o GO de troca — misturar as duas
 * semânticas herdaria o fail-open que este módulo existe para eliminar.
 */
import { prisma } from "@/lib/prisma";
import { decidir, lerModo, permite, type Decisao, type ModoRollout } from "@/domain/ai-rollout";

export type ConfigDeRollout = {
  modo: ModoRollout;
  allowlist: string | null;
  ativadoEm: Date | null;
};

/**
 * Lê a configuração. Qualquer falha de leitura vira OFF — se não dá pra saber o modo,
 * o alcance é zero. Fail-closed vale também para erro de infraestrutura.
 */
export async function lerConfigDeRollout(): Promise<ConfigDeRollout> {
  try {
    const s = await prisma.settings.findUnique({
      where: { id: 1 },
      select: { aiRolloutMode: true, aiRolloutAllowlist: true, aiActivationAt: true },
    });
    return {
      modo: lerModo(s?.aiRolloutMode),
      allowlist: s?.aiRolloutAllowlist ?? null,
      ativadoEm: s?.aiActivationAt ?? null,
    };
  } catch {
    return { modo: "OFF", allowlist: null, ativadoEm: null };
  }
}

/**
 * @param mensagemEm quando a mensagem DO CLIENTE chegou — não "agora". É o que impede o
 *   backlog histórico de virar resposta (AI-SAFE-003).
 */
export async function podeResponder(args: {
  telefone: string;
  mensagemEm: Date;
  config?: ConfigDeRollout;
}): Promise<Decisao> {
  const cfg = args.config ?? (await lerConfigDeRollout());
  return decidir({
    modo: cfg.modo,
    allowlist: cfg.allowlist,
    telefone: args.telefone,
    mensagemEm: args.mensagemEm,
    ativadoEm: cfg.ativadoEm,
  });
}

export async function capacidadeLiberada(
  capacidade: "responder" | "rascunho" | "confirmar_pedido" | "followup",
): Promise<boolean> {
  const cfg = await lerConfigDeRollout();
  return permite(cfg.modo, capacidade);
}

/**
 * Ativa um modo e CARIMBA a marca d'água no mesmo instante.
 *
 * Os dois andam juntos de propósito: ativar sem carimbar deixaria o passado elegível, que
 * é exatamente o AI-SAFE-003. Por isso não existe setter só do modo.
 *
 * A marca só avança — reativar não reabre mensagem antiga que já ficou para trás.
 */
export async function ativarModo(modo: ModoRollout, agora: Date = new Date()) {
  const atual = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { aiActivationAt: true },
  });
  const marca =
    atual?.aiActivationAt && atual.aiActivationAt > agora ? atual.aiActivationAt : agora;

  return prisma.settings.update({
    where: { id: 1 },
    data: {
      aiRolloutMode: modo,
      aiActivationAt: modo === "OFF" ? atual?.aiActivationAt ?? null : marca,
    },
    select: { aiRolloutMode: true, aiActivationAt: true },
  });
}

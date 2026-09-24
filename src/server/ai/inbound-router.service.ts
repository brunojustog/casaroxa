/**
 * Leitura de estado para o roteador de entrada. A decisão em si é domínio puro
 * (`src/domain/inbound-owner.ts`); aqui só se lê Settings e se chama.
 *
 * KILL SWITCH — por que este arquivo é curto de propósito:
 *
 *   `Settings` é lido do banco A CADA MENSAGEM, sem memo de módulo, sem `unstable_cache`,
 *   sem revalidação por tempo. A rota do webhook é `force-dynamic` e o cliente Prisma não
 *   tem `$extends` nem middleware de cache. Portanto `aiRolloutMode = 'OFF'` passa a valer
 *   na PRÓXIMA mensagem, sem redeploy e sem restart.
 *
 *   Qualquer cache introduzido aqui — inclusive "só por 30 segundos, para aliviar o banco" —
 *   transforma o desligamento numa promessa com prazo. Se isso um dia for necessário por
 *   carga, o kill switch precisa de um caminho de invalidação próprio e de uma nova prova.
 */
import { prisma } from "@/lib/prisma";
import { decidirDono, type Roteamento } from "@/domain/inbound-owner";

export type EntradaDaMensagem = {
  telefone: string;
  /** Quando a mensagem DO CLIENTE chegou. */
  mensagemEm: Date;
  /** `WaConversation.handedOff`. */
  conversaEntregueAHumano: boolean;
};

export async function decidirDonoDaResposta(msg: EntradaDaMensagem): Promise<Roteamento> {
  let s: {
    aiRolloutMode: string | null;
    aiRolloutAllowlist: string | null;
    aiActivationAt: Date | null;
    aiAttendantEnabled: boolean;
    aiAttendantTestPhones: string | null;
  } | null;

  try {
    s = await prisma.settings.findUnique({
      where: { id: 1 },
      select: {
        aiRolloutMode: true,
        aiRolloutAllowlist: true,
        aiActivationAt: true,
        aiAttendantEnabled: true,
        aiAttendantTestPhones: true,
      },
    });
  } catch {
    // Não dá para saber o alcance => ninguém responde. Vale para o legado também: se o
    // banco não responde, deixar o atendente falar seria decidir no escuro.
    return {
      dono: "NONE",
      sombra: false,
      codigo: "settings_unreadable",
      motivo: "falha ao ler Settings — fail-closed",
    };
  }

  return decidirDono({
    telefone: msg.telefone,
    mensagemEm: msg.mensagemEm,
    conversaEntregueAHumano: msg.conversaEntregueAHumano,
    rollout: {
      modo: s?.aiRolloutMode ?? null,
      allowlist: s?.aiRolloutAllowlist ?? null,
      ativadoEm: s?.aiActivationAt ?? null,
    },
    legado: {
      habilitado: s?.aiAttendantEnabled ?? false,
      telefonesDeTeste: s?.aiAttendantTestPhones ?? null,
    },
  });
}

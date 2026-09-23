/**
 * `cx_get_fulfillment_policy` — política de entrega e retirada, somente leitura.
 *
 * O ponto desta tool não é o que ela sabe; é o que ela **declara não saber**.
 *
 * Três regras que os clientes perguntam todo fim de semana não existem em lugar nenhum do
 * sistema — não há model de zona, bairro, CEP, raio, nem campo de prazo. Elas voltam como
 * `"UNKNOWN"`, que é **um fato**, não a ausência de um campo.
 *
 * A quarta (a agenda de Lençóis) eu tinha dado como inexistente e **estava errado**:
 * `PickupPoint.schedule` existe e produção traz "Entregas aos domingos". Devolver UNKNOWN
 * ali seria esconder o que o sistema sabe — o mesmo erro de inventar, virado do avesso.
 *
 * A diferença importa: campo ausente convida o modelo a preencher; `"UNKNOWN"` é algo que
 * o guardião pode exigir que seja respeitado. Foi assim que nasceu o "Chega em 40 minutos
 * aí" do replay histórico — não havia nada dizendo que o prazo era desconhecido, então o
 * modelo produziu um.
 *
 * A taxa vem da MESMA autoridade que `appendDeliveryFeeItem` (`order-request.service.ts`):
 * o produto cujo nome começa com "Taxa de Entrega". Nunca constante no código, nunca
 * memória — se o Bruno mudar o preço no cadastro, a tool muda junto.
 */
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { QualquerAgentTool } from "./registry";

/** Mesmo prefixo usado por `appendDeliveryFeeItem`. Uma autoridade, um lugar. */
const PREFIXO_TAXA = "Taxa de Entrega";

/**
 * Valor sentinela para regra sem autoridade no sistema.
 *
 * É string literal e não `null` de propósito: `null` lê-se como "não se aplica", e
 * `"UNKNOWN"` lê-se como "existe a pergunta, não existe a resposta".
 */
export const DESCONHECIDO = "UNKNOWN" as const;

const desconhecido = z.literal(DESCONHECIDO);

const agora = () => new Date().toISOString();

export const politicaDeFulfillment: QualquerAgentTool = {
  name: "cx_get_fulfillment_policy",
  description:
    "Política de entrega e retirada. Devolve o que o sistema realmente sabe: se entrega e " +
    "retirada estão habilitadas, a taxa de entrega do catálogo, o texto da política, " +
    "pedido mínimo, pontos de retirada e a agenda de cada ponto. Os campos que voltam " +
    "\"UNKNOWN\" são regras que NÃO existem no sistema — área atendida (quais bairros), " +
    "prazo de entrega e dias específicos de entrega. Quando um campo vier \"UNKNOWN\", diga " +
    "ao cliente que não consegue confirmar aquilo e que a equipe confirma; NUNCA responda " +
    "por dedução, nunca estime prazo, nunca afirme cobertura de bairro.",
  input: z.object({
    // Aceitos para compatibilidade futura. Enquanto `areaAtendida` for UNKNOWN, NÃO viram
    // decisão: a tool não responde cobertura de bairro nem calcula frete por endereço.
    cidade: z.string().max(80).nullish(),
    bairro: z.string().max(80).nullish(),
  }),
  output: z.object({
    status: z.enum(["OK", "NOT_AVAILABLE"]),
    dados: z
      .object({
        entregaHabilitada: z.boolean(),
        retiradaHabilitada: z.boolean(),
        taxaEntregaCents: z.number().int().nullable(),
        taxaEntregaNome: z.string().nullable(),
        politicaTexto: z.string().nullable(),
        pedidoMinimoCents: z.number().int().nullable(),
        pontosDeRetirada: z.array(
          z.object({
            nome: z.string(),
            cidade: z.string().nullable(),
            /** `PickupPoint.schedule` — texto livre, mas É autoridade: o Bruno edita. */
            agenda: z.string().nullable(),
          }),
        ),
        areaAtendida: desconhecido,
        prazoEstimado: desconhecido,
        diasEntregaEspecificos: desconhecido,
        /**
         * CORREÇÃO. Eu havia documentado que "PickupPoint não tem campo de dia" e o GO
         * fixou `regraLencois = "UNKNOWN"` em cima disso. **Está errado**: o model tem
         * `schedule`, e produção traz "Entregas aos domingos".
         *
         * Devolver `UNKNOWN` aqui seria esconder um fato que o sistema tem — a mesma
         * falha, na direção oposta, de inventar o que ele não tem. Então volta o texto
         * real quando existe, e `UNKNOWN` só quando o ponto não tem agenda cadastrada.
         *
         * O que continua fora de alcance: comparar a agenda com uma data específica
         * ("funciona neste domingo?"). Texto livre não se compara.
         */
        regraLencois: z.union([z.string(), desconhecido]),
      })
      .nullable(),
    evidencia: z.string(),
  }),
  readOnly: true,
  risco: "LOW",
  autoridade:
    "Settings (entrega/retirada/política/mínimo) + Product \"Taxa de Entrega\" (mesma " +
    "autoridade de appendDeliveryFeeItem) + PickupPoint (nome, cidade, schedule). Área, " +
    "prazo e dias de entrega não têm autoridade no sistema e voltam UNKNOWN.",
  executar: async () => {
    const [s, taxa, pontos] = await Promise.all([
      prisma.settings.findUnique({
        where: { id: 1 },
        select: {
          deliveryEnabled: true,
          pickupEnabled: true,
          deliveryFeeNote: true,
          minimumOrderValue: true,
        },
      }),
      prisma.product.findFirst({
        where: { name: { startsWith: PREFIXO_TAXA }, active: true, salePrice: { gt: 0 } },
        select: { name: true, salePrice: true },
      }),
      prisma.pickupPoint.findMany({
        where: { active: true },
        select: { name: true, city: true, schedule: true },
        orderBy: { name: "asc" },
      }),
    ]);

    if (!s) return { status: "NOT_AVAILABLE", dados: null, evidencia: agora() };

    // Centavos por arredondamento do Decimal — nunca `Number(x) * 100`, que erra na
    // fronteira do ponto flutuante.
    const paraCents = (d: { toFixed(n: number): string } | null | undefined) =>
      d == null ? null : Math.round(Number(d.toFixed(2)) * 100);

    return {
      status: "OK",
      dados: {
        entregaHabilitada: s.deliveryEnabled,
        retiradaHabilitada: s.pickupEnabled,
        taxaEntregaCents: paraCents(taxa?.salePrice ?? null),
        taxaEntregaNome: taxa?.name ?? null,
        politicaTexto: s.deliveryFeeNote ?? null,
        pedidoMinimoCents: paraCents(s.minimumOrderValue ?? null),
        pontosDeRetirada: pontos.map((p) => ({
          nome: p.name,
          cidade: p.city ?? null,
          agenda: p.schedule ?? null,
        })),

        // Sem autoridade no sistema. Fato, não lacuna.
        areaAtendida: DESCONHECIDO,
        prazoEstimado: DESCONHECIDO,
        diasEntregaEspecificos: DESCONHECIDO,
        // Esta TEM autoridade — ver a nota no schema de saída.
        regraLencois:
          pontos.find((p) => /len[çc][óo]is/i.test(p.name))?.schedule ?? DESCONHECIDO,
      },
      evidencia: agora(),
    };
  },
};

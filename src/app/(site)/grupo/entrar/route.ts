import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, ipFromRequest } from "@/server/services/rate-limit.service";
import { destinoDoGrupo, lerParametrosDoClique } from "@/domain/grupo-whatsapp";

/**
 * `/grupo/entrar` — registra o clique e manda para o grupo no WhatsApp.
 *
 * O anúncio do Meta aponta para `/grupo`, nunca para o link do grupo direto: assim o link
 * pode mudar sem mexer na campanha, e dá para medir quanto custou cada entrada.
 *
 * Por que o registro acontece AQUI e não no navegador: esta resposta é um 302, e script de
 * navegador não roda em redirecionamento. Contar no servidor é o único jeito de a contagem
 * não depender de JavaScript, bloqueador de anúncio ou aba fechada no meio.
 *
 * NADA DE DADO PESSOAL é gravado — só quando e de onde veio. O IP existe nesta função
 * apenas para o limite de requisições, que o `rate-limit.service` guarda à parte; ele não
 * entra em `GroupLinkClick`.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const parametros = lerParametrosDoClique(url);

  const settings = await prisma.settings.findUnique({
    where: { id: 1 },
    select: { promoWhatsappGroupUrl: true },
  });
  const destino = destinoDoGrupo(settings?.promoWhatsappGroupUrl);

  // Sem link configurado (ou inválido): volta para a página, que explica a manutenção.
  // Não registra clique — não houve entrada no grupo para contar.
  if (!destino) {
    return NextResponse.redirect(new URL("/grupo", url.origin), 302);
  }

  /**
   * Limite por IP. O relatório vira custo por entrada no anúncio: robô batendo na rota
   * inflaria a conta e faria o Bruno decidir preço com número errado. Generoso de
   * propósito — a mesma casa pode ter várias pessoas entrando no mesmo minuto.
   */
  const limite = await checkRateLimit({
    scope: "grupo-entrar",
    key: ipFromRequest(req),
    limit: 10,
    windowSeconds: 10 * 60,
  });

  if (limite.allowed) {
    // O registro NUNCA pode impedir a entrada no grupo: se o banco falhar, a pessoa segue
    // para o WhatsApp e nós perdemos uma linha de relatório. O contrário — barrar quem
    // clicou no anúncio por causa de uma métrica — seria trocar o fim pelo meio.
    try {
      await prisma.groupLinkClick.create({
        data: {
          origem: parametros.origem,
          utmSource: parametros.utmSource,
          utmMedium: parametros.utmMedium,
          utmCampaign: parametros.utmCampaign,
        },
      });
    } catch (e) {
      console.error("[grupo/entrar] não registrou o clique:", e);
    }
  }

  // 302 (temporário) de propósito: o link do grupo muda quando o WhatsApp é recriado, e um
  // 301 ficaria gravado no navegador de quem já clicou, levando ao grupo velho para sempre.
  return NextResponse.redirect(destino, 302);
}

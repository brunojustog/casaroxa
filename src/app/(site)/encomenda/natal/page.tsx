import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { cardapioPublicoDeNatal } from "@/server/services/natal.service";
import {
  diaLegivel,
  diasDeRetiradaDeNatal,
  horariosDeRetirada,
  prazoFechado,
  prazosDeNatal,
} from "@/domain/natal";
import { inicioDoDiaSP } from "@/domain/dia-sao-paulo";
import { EncomendaDeNatalClient } from "@/components/public/encomenda/EncomendaDeNatalClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Encomendas de Natal",
  description:
    "Tortas salgadas, doces na travessa, frangos desossados, rocamboles e a costela no bafo. Encomende para retirar ou receber em Jaú.",
};

const ANO = 2026;

/**
 * Página pública das encomendas de Natal.
 *
 * Oferece SÓ o que está no panfleto impresso (decisão do Bruno, 08/12) — o catálogo tem
 * muito mais congelado, e parte do que está no panfleto é item do ano todo, então nenhum
 * filtro automático reproduz o papel que o cliente tem na mão. A lista fechada vive em
 * `src/domain/natal-cardapio.ts`.
 *
 * As datas e horários de retirada são calculados AQUI, no servidor, e chegam ao cliente
 * como instantes prontos. Se o navegador montasse a data, o fuso do aparelho entraria na
 * conta: um celular configurado em outro fuso marcaria a ceia no dia errado.
 */
export default async function EncomendaDeNatalPage() {
  const [{ secoes, faltando }, settings] = await Promise.all([
    cardapioPublicoDeNatal(ANO),
    prisma.settings.findUnique({
      where: { id: 1 },
      select: { orderLeadTimeHours: true },
    }),
  ]);

  if (faltando.length > 0) {
    // Nome do panfleto que não casou com o catálogo (renomearam, desativaram ou tiraram o
    // preço). Some da página, mas não em silêncio: o painel do Natal mostra o aviso.
    console.error("[natal] itens do panfleto sem produto no catálogo:", faltando);
  }

  const agora = new Date();
  const antecedencia = settings?.orderLeadTimeHours ?? 48;

  const dias = diasDeRetiradaDeNatal(ANO, agora, antecedencia).map((dia) => {
    const base = inicioDoDiaSP(dia);
    return {
      dia,
      rotulo: new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
      }).format(base),
      horarios: horariosDeRetirada(dia).map((hora) => ({
        rotulo: `${String(hora).padStart(2, "0")}:00`,
        iso: new Date(base.getTime() + hora * 3_600_000).toISOString(),
      })),
    };
  });

  // Prazo fechado é informação do cliente, não detalhe interno: ele precisa saber por que
  // o doce ainda aparece e o salgado não.
  const prazos = prazosDeNatal(ANO).map((p) => ({
    titulo: p.titulo,
    oQueCobre: p.oQueCobre,
    ate: diaLegivel(p.ate),
    fechado: prazoFechado(p.chave, agora, ANO),
  }));

  const secoesAbertas = secoes.filter(
    (s) => !prazoFechado(s.prazo, agora, ANO),
  );

  return (
    <div className="space-y-6">
      <header className="space-y-3 rounded-xl border-2 border-roxa-200 bg-roxa-50/60 p-5">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-3 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
          Natal {ANO}
        </div>
        <h1 className="text-2xl font-black text-roxa-900 sm:text-3xl">
          Encomendas de Natal
        </h1>
        <p className="text-sm text-neutral-700">
          Escolha o que quer, quantos quilos e o dia em que vai buscar. A gente confirma a
          encomenda com você pelo WhatsApp.
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {prazos.map((p) => (
            <li
              key={p.titulo}
              className={
                p.fechado
                  ? "rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-2 text-sm text-neutral-500"
                  : "rounded-lg border border-roxa-200 bg-white px-3 py-2 text-sm"
              }
            >
              <strong className="font-bold">{p.titulo}</strong>
              {p.fechado ? (
                <span> — encomendas encerradas em {p.ate}.</span>
              ) : (
                <span> — encomende até {p.ate}.</span>
              )}
              <span className="block text-xs text-neutral-500">{p.oQueCobre}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-neutral-600">
          Dias <strong>25/12</strong> e <strong>01/01</strong> a casa está fechada. No dia{" "}
          <strong>24/12</strong> atendemos até as <strong>17h</strong>.
        </p>
      </header>

      {secoesAbertas.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-6 text-center">
          <p className="font-semibold text-neutral-800">
            As encomendas de Natal deste ano já se encerraram.
          </p>
          <p className="mt-1 text-sm text-neutral-600">
            Dá uma olhada no{" "}
            <a className="font-semibold text-roxa-700 underline" href="/emporio">
              nosso empório
            </a>{" "}
            — tem congelado pronto para levar.
          </p>
        </div>
      ) : (
        <EncomendaDeNatalClient secoes={secoesAbertas} dias={dias} />
      )}
    </div>
  );
}

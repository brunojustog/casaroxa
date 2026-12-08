import Link from "next/link";
import { CalendarCheck, ChefHat, Plus, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/components/ui/table";
import { formatBRL } from "@/lib/format";
import { whatsappLink } from "@/lib/whatsapp";
import { chaveDoDiaSP } from "@/domain/dia-sao-paulo";
import {
  diasAte,
  prazosDeNatal,
  producaoPorDia,
  quantidadeLegivel,
  totalDaEncomenda,
  totalPrevisto,
} from "@/domain/natal";
import {
  cardapioPublicoDeNatal,
  listarEncomendasDeNatal,
} from "@/server/services/natal.service";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  PENDENTE: "Pendente",
  APROVADA: "Aprovada",
  RECUSADA: "Recusada",
  EM_PRODUCAO: "Produzindo",
  PRONTA: "Pronta",
  ENTREGUE: "Entregue",
  CANCELADA: "Cancelada",
};
const STATUS_TONE: Record<string, "neutral" | "info" | "warning" | "danger" | "success"> = {
  PENDENTE: "warning",
  APROVADA: "info",
  RECUSADA: "danger",
  EM_PRODUCAO: "info",
  PRONTA: "success",
  ENTREGUE: "success",
  CANCELADA: "neutral",
};

const fmtDiaHora = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

const fmtDia = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
  }).format(d);

const fmtDiaLongo = (dia: string) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  }).format(new Date(`${dia}T12:00:00Z`));

export default async function PainelDeNatalPage() {
  const agora = new Date();
  const ano = Number(chaveDoDiaSP(agora).slice(0, 4));

  const [encomendas, cardapio] = await Promise.all([
    listarEncomendasDeNatal(ano),
    // Só para o aviso: item do panfleto que perdeu o vínculo com o catálogo sai da página
    // do cliente em silêncio. Aqui ele aparece, porque é venda que deixou de existir.
    cardapioPublicoDeNatal(ano),
  ]);
  const producao = producaoPorDia(encomendas);
  const total = totalPrevisto(encomendas);
  const pendentes = encomendas.filter((e) => e.status === "PENDENTE").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Encomendas de Natal"
        description="Tudo que foi encomendado para a ceia, com o que a cozinha precisa produzir em cada dia."
        actions={
          <Link
            href="/encomendas/nova"
            className="inline-flex items-center gap-2 rounded-md bg-roxa-700 px-4 py-2 text-sm font-semibold text-white hover:bg-roxa-800"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Lançar encomenda
          </Link>
        }
      />

      {cardapio.faltando.length > 0 && (
        <Card className="border-red-300 bg-red-50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-red-900">
              <TriangleAlert className="h-4 w-4" aria-hidden />
              {cardapio.faltando.length === 1
                ? "1 item do panfleto não está sendo oferecido no site"
                : `${cardapio.faltando.length} itens do panfleto não estão sendo oferecidos no site`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-red-900">
            <p>
              O panfleto na rua oferece estes itens, mas o catálogo não tem produto ativo
              com preço para eles — então eles <strong>não aparecem</strong> na página de
              Natal. Costuma ser produto renomeado, desativado ou sem preço de venda.
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              {cardapio.faltando.map((nome) => (
                <li key={nome} className="font-semibold">
                  {nome}
                </li>
              ))}
            </ul>
            <p>
              O nome tem que bater exatamente com o do cardápio de Natal no código
              (<code className="rounded bg-red-100 px-1">src/domain/natal-cardapio.ts</code>).
            </p>
          </CardContent>
        </Card>
      )}

      {/* PRAZOS — o número que mais importa na semana do Natal. */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {prazosDeNatal(ano).map((p) => {
          const faltam = diasAte(agora, p.ate);
          const encerrado = faltam < 0;
          const apertado = faltam >= 0 && faltam <= 2;
          return (
            <Card
              key={p.chave}
              className={
                encerrado
                  ? "border-neutral-300 bg-neutral-50"
                  : apertado
                    ? "border-amber-300 bg-amber-50"
                    : undefined
              }
            >
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <CalendarCheck className="h-4 w-4" aria-hidden />
                  Prazo · {p.titulo}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-semibold">
                  {encerrado
                    ? "Encerrado"
                    : faltam === 0
                      ? "Último dia"
                      : `${faltam} ${faltam === 1 ? "dia" : "dias"}`}
                </p>
                <p className="mt-1 text-xs text-neutral-600">
                  Até {p.ate.slice(8, 10)}/{p.ate.slice(5, 7)} · {p.oQueCobre}
                </p>
              </CardContent>
            </Card>
          );
        })}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Encomendas</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold">{encomendas.length}</p>
            <p className="mt-1 text-xs text-neutral-600">
              {pendentes > 0 ? `${pendentes} aguardando aprovação` : "nenhuma pendente"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Total previsto</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold">{formatBRL(total)}</p>
            <p className="mt-1 text-xs text-neutral-600">
              sem as recusadas e canceladas
            </p>
          </CardContent>
        </Card>
      </div>

      {pendentes > 0 && (
        <div className="flex items-start gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden />
          <p className="text-sm text-amber-900">
            <strong>
              {pendentes} {pendentes === 1 ? "encomenda está" : "encomendas estão"} aguardando
              sua aprovação.
            </strong>{" "}
            Enquanto não aprovar, {pendentes === 1 ? "ela não vira" : "elas não viram"} venda —
            mas {pendentes === 1 ? "já conta" : "já contam"} na lista da cozinha abaixo.
          </p>
        </div>
      )}

      {/* O QUE PRODUZIR — a pergunta que o painel existe pra responder. */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold">
          <ChefHat className="h-5 w-5" aria-hidden />
          O que a cozinha precisa fazer
        </h2>

        {producao.length === 0 ? (
          <EmptyState>
            Nenhuma encomenda de Natal lançada ainda. Use “Lançar encomenda” para registrar
            os pedidos que chegam pelo WhatsApp.
          </EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {producao.map((dia) => (
              <Card key={dia.dia}>
                <CardHeader className="pb-2">
                  {/* `first-letter` e não `capitalize`: em português é "Quarta-feira",
                      não "Quarta-Feira" — capitalize sobe a inicial de cada palavra. */}
                  <CardTitle className="text-base first-letter:uppercase">
                    {fmtDiaLongo(dia.dia)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TBody>
                      {dia.linhas.map((l) => (
                        <TR key={`${l.nome}-${l.porQuilo}`}>
                          <TD className="font-medium">{l.nome}</TD>
                          <TD className="whitespace-nowrap text-right font-semibold">
                            {quantidadeLegivel(l.quantidade, l.porQuilo)}
                          </TD>
                          <TD className="w-24 whitespace-nowrap text-right text-xs text-neutral-500">
                            {l.encomendas} {l.encomendas === 1 ? "pedido" : "pedidos"}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* AS ENCOMENDAS, UMA A UMA. */}
      <section className="space-y-3">
        <h2 className="font-serif text-lg font-semibold">Encomendas</h2>

        {encomendas.length === 0 ? (
          <EmptyState>Nada lançado ainda.</EmptyState>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Nº</TH>
                <TH>Cliente</TH>
                <TH>Telefone</TH>
                <TH>Pedido em</TH>
                <TH>Retirada</TH>
                <TH>Itens</TH>
                <TH className="text-right">Total</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {encomendas.map((e) => {
                const zap = whatsappLink(e.telefone);
                // Recusada/cancelada continua na lista (é histórico, e sumir dela assusta),
                // mas apagada: o valor dela NÃO é dinheiro da casa e não pode ter o mesmo
                // peso visual de uma encomenda viva.
                const morta = e.status === "RECUSADA" || e.status === "CANCELADA";
                return (
                  <TR key={e.id} className={morta ? "text-neutral-400 [&_td]:opacity-60" : undefined}>
                    <TD>
                      <Link
                        href={`/encomendas/${e.id}`}
                        className="font-semibold text-roxa-700 hover:underline"
                      >
                        #{e.numero}
                      </Link>
                    </TD>
                    <TD className="font-medium">{e.cliente}</TD>
                    <TD className="whitespace-nowrap">
                      {zap ? (
                        <a
                          href={zap}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-roxa-700 hover:underline"
                        >
                          {e.telefone}
                        </a>
                      ) : (
                        e.telefone
                      )}
                    </TD>
                    <TD className="whitespace-nowrap text-neutral-600">{fmtDia(e.pedidoEm)}</TD>
                    <TD className="whitespace-nowrap font-medium capitalize">
                      {fmtDiaHora(e.retiradaEm)}
                      {e.entrega && (
                        <span className="ml-1 text-xs font-normal text-neutral-500">(entrega)</span>
                      )}
                    </TD>
                    <TD className="min-w-[17rem]">
                      <ul className="space-y-0.5">
                        {e.itens.map((i, idx) => (
                          <li key={idx} className="text-sm">
                            <span className="font-semibold">
                              {quantidadeLegivel(i.quantidade, i.porQuilo)}
                            </span>{" "}
                            {i.nome}
                          </li>
                        ))}
                      </ul>
                    </TD>
                    <TD className="whitespace-nowrap text-right font-semibold">
                      {formatBRL(totalDaEncomenda(e.itens))}
                    </TD>
                    <TD>
                      <Badge tone={STATUS_TONE[e.status] ?? "neutral"}>
                        {STATUS_LABEL[e.status] ?? e.status}
                      </Badge>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </section>
    </div>
  );
}

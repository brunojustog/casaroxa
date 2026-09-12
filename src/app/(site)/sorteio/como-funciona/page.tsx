import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck, Ticket, ListChecks, Landmark, Trophy, ArrowLeft } from "lucide-react";

export const metadata: Metadata = {
  title: "Como funciona o sorteio",
  description:
    "Os sorteios pagos da Casa Roxa são apurados pela Loteria Federal — resultado público e conferível por qualquer um. Veja como funciona.",
};

const STEPS = [
  {
    icon: Ticket,
    title: "Você escolhe e paga seus números",
    body: "Na página da rifa, escolhe os números da sorte e paga no PIX. Cada número é único — quando o pagamento cai, ele é confirmado no seu nome.",
  },
  {
    icon: ListChecks,
    title: "Os números vendidos são publicados",
    body: "Quando as vendas encerram, a lista de números é divulgada pelo menos 24 horas antes do sorteio. Ninguém mexe depois disso.",
  },
  {
    icon: Landmark,
    title: "A Loteria Federal sorteia",
    body: "Usamos a extração oficial da Loteria Federal (quarta e sábado). O resultado é público, divulgado pela Caixa — não somos nós que sorteamos.",
  },
  {
    icon: Trophy,
    title: "O ganhador sai do 1º prêmio",
    body: "Pegamos os últimos dígitos do 1º prêmio da extração: esse é o número sorteado. Se ele não foi vendido, ganha o próximo número vendido acima.",
  },
] as const;

export default function ComoFuncionaSorteioPage() {
  return (
    <div className="space-y-10">
      <header className="text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-roxa-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-roxa-800">
          <ShieldCheck className="h-3.5 w-3.5" /> Sorteio transparente
        </span>
        <h1 className="mt-3 font-serif text-3xl font-bold text-roxa-900 md:text-4xl">
          Como funciona o sorteio 🎯
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-slate-600">
          Ninguém escolhe o ganhador. Ele sai da <strong>Loteria Federal</strong> — que é pública e
          pode ser conferida por qualquer pessoa no site da Caixa.
        </p>
      </header>

      <ol className="mx-auto max-w-2xl space-y-3">
        {STEPS.map((s, i) => (
          <li
            key={s.title}
            className="flex gap-4 rounded-2xl border border-roxa-100 bg-white p-4 shadow-sm"
          >
            <div className="flex-none">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-roxa-700 text-white">
                <s.icon className="h-5 w-5" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-roxa-500">{i + 1}</span>
                <h2 className="font-serif text-lg font-semibold text-roxa-900">{s.title}</h2>
              </div>
              <p className="mt-1 text-sm text-slate-600">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      {/* Exemplo visual */}
      <section className="mx-auto max-w-2xl rounded-2xl bg-gradient-to-br from-roxa-50 to-amber-50 p-6 text-center ring-1 ring-roxa-100">
        <p className="text-xs font-semibold uppercase tracking-wider text-roxa-700">Exemplo</p>
        <p className="mt-1 text-sm text-slate-600">
          1º prêmio da Loteria Federal:
        </p>
        <div className="mt-3 flex items-center justify-center gap-1.5">
          {["7", "4", "1", "4", "7"].map((d, i) => (
            <span
              key={i}
              className={`flex h-12 w-10 items-center justify-center rounded-lg border font-mono text-2xl font-semibold shadow-sm ${
                i >= 3
                  ? "border-roxa-700 bg-roxa-700 text-white"
                  : "border-slate-200 bg-white text-slate-700"
              }`}
            >
              {d}
            </span>
          ))}
        </div>
        <p className="mt-3 text-sm text-slate-700">
          Os 2 últimos dígitos → número sorteado{" "}
          <strong className="font-mono text-roxa-800">47</strong>.
        </p>
      </section>

      <p className="mx-auto max-w-2xl text-center text-xs text-slate-500">
        A quantidade de dígitos acompanha o tamanho da rifa (100 números → 2 dígitos; 1.000 → 3).
        O resultado oficial pode ser conferido no site da Caixa Econômica Federal.
      </p>

      <div className="text-center">
        <Link
          href="/sorteio"
          className="inline-flex items-center gap-1.5 rounded-full bg-roxa-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-roxa-800"
        >
          <ArrowLeft className="h-4 w-4" /> Ver os sorteios
        </Link>
      </div>
    </div>
  );
}

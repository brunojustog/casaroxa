import type { Metadata } from "next";
import { getSiteSettings } from "@/server/services/public-menu.service";
import { ehLinkDeGrupoValido } from "@/domain/grupo-whatsapp";
import { BotaoEntrarNoGrupo } from "@/components/public/grupo/BotaoEntrarNoGrupo";

/**
 * `/grupo` — página de entrada do grupo de sorteios e promoções no WhatsApp.
 *
 * Destino da campanha no Meta. O anúncio aponta PARA CÁ e não para o link do grupo porque
 * assim o link pode mudar (grupo recriado, lotado) sem mexer na campanha, e porque é onde
 * conseguimos contar quanto custou cada entrada.
 *
 * Endereço, horários e telefone saem de Settings — nada escrito fixo. O rodapé da casa
 * muda de lugar e de horário com o tempo, e página que repete esses dados na mão vira a
 * última a ser atualizada.
 *
 * Feita primeiro para o celular: quase todo o tráfego vem do Meta, no telefone. O desktop
 * é o caso derivado, não o contrário.
 */
export const dynamic = "force-dynamic";

const TITULO = "Grupo Casa Roxa no WhatsApp";
const DESCRICAO = "Frango assado grátis toda semana e promoções que só o grupo vê";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings();
  const imagem = settings.promoGroupOgImageUrl ?? "/logo.png";
  return {
    title: { absolute: TITULO },
    description: DESCRICAO,
    openGraph: {
      title: TITULO,
      description: DESCRICAO,
      images: [{ url: imagem, alt: TITULO }],
    },
    twitter: { card: "summary_large_image", title: TITULO, description: DESCRICAO, images: [imagem] },
  };
}

const MENSAGENS = [
  {
    titulo: "🎁 Sorteio da semana no ar!",
    corpo: "Frango assado inteiro grátis neste domingo. Pegue seu número no site.",
    quando: "sáb 08:50",
  },
  {
    titulo: "🔥 Os assados já saíram",
    corpo: "Frango, costela e costelinha no bafo. Encomende pelo app e retire quentinho.",
    quando: "dom 08:30",
  },
  {
    titulo: "🏆 Ganhador do sorteio",
    corpo: "Parabéns ao número 1! Retire seu frango na loja hoje ou no próximo fim de semana.",
    quando: "dom 10:05",
  },
];

const MOTIVOS = [
  {
    titulo: "Sorteio toda semana",
    texto:
      "Um frango assado inteiro grátis todo domingo. O link do sorteio e o ganhador saem primeiro no grupo.",
    destaque: true,
  },
  {
    titulo: "Promoções do grupo",
    texto: "Ofertas que só quem está no grupo recebe, em combos, marmitas e produtos do empório.",
    destaque: false,
  },
  {
    titulo: "Aviso na hora certa",
    texto: "Quando o assado sai do forno, o cardápio da marmita de sábado e as novidades da loja.",
    destaque: false,
  },
];

const PASSOS = [
  { titulo: 'Toque em "Entrar no grupo"', texto: "O WhatsApp abre direto no grupo da Casa Roxa." },
  { titulo: "Confirme a entrada", texto: "Seu número fica visível só para os administradores." },
  { titulo: "Pegue seu número do sorteio", texto: "O link chega toda semana, e a inscrição é grátis." },
];

const SEMANA = [
  { dia: "Quinta", hora: "tarde", texto: "Cardápio do fim de semana e encomendas abertas." },
  { dia: "Sábado", hora: "08h – 09h30", texto: "Marmita do dia e sorteio da semana no ar." },
  { dia: "Domingo", hora: "08h30", texto: "Assados saindo do forno: frango, costela e costelinha." },
  { dia: "Domingo", hora: "10h", texto: "Resultado do sorteio e como retirar o prêmio." },
];

export default async function GrupoPage() {
  const settings = await getSiteSettings();
  const temGrupo = ehLinkDeGrupoValido(settings.promoWhatsappGroupUrl);
  const endereco = [settings.address, settings.addressNeighborhood].filter(Boolean).join(" · ");

  const perguntas = [
    { p: "Preciso pagar alguma coisa?", r: "Não. Entrar no grupo e participar do sorteio é grátis." },
    {
      p: "Quem ganha o sorteio retira como?",
      r: endereco
        ? `Na loja, em ${endereco}, no domingo do sorteio ou no fim de semana seguinte.`
        : "Na loja, no domingo do sorteio ou no fim de semana seguinte.",
    },
    {
      p: "Outras pessoas vão ver meu número?",
      r: "Como só os administradores mandam mensagens, os participantes não conversam entre si. Mesmo assim, o WhatsApp pode mostrar seu número para quem está no grupo.",
    },
    {
      p: "Posso entrar pelo computador?",
      r: "Pode. O link abre o grupo no WhatsApp Web ou no aplicativo do celular.",
    },
  ];

  /** Sem link configurado: avisa, e NÃO mostra botão que levaria a lugar nenhum. */
  const Cta = ({ origem, bloco = false }: { origem: string; bloco?: boolean }) =>
    temGrupo ? (
      <BotaoEntrarNoGrupo
        origem={origem}
        className={`inline-flex items-center justify-center gap-2 rounded-full bg-emerald-600 px-7 py-4 text-lg font-bold text-white shadow-lg transition hover:bg-emerald-700 active:translate-y-0.5 ${
          bloco ? "w-full sm:w-auto" : ""
        }`}
      >
        Entrar no grupo
      </BotaoEntrarNoGrupo>
    ) : (
      <p className="rounded-xl border-2 border-amber-300 bg-amber-50 px-5 py-4 text-base font-semibold text-amber-900">
        Grupo em manutenção, volte em breve.
      </p>
    );

  return (
    <div className="bg-[#fbf8f4]">
      {/* Chamada principal */}
      <header className="bg-roxa-900 text-roxa-50">
        <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:py-14 md:grid-cols-[1.15fr_0.85fr] md:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-roxa-200">
              {settings.businessName} · Jaú
            </p>
            <h1 className="mt-4 font-serif text-4xl font-bold leading-tight sm:text-5xl">
              Um frango assado <span className="text-amber-400">grátis</span> toda semana. O
              resultado sai no nosso grupo.
            </h1>
            <p className="mt-4 max-w-md text-lg text-roxa-100">
              Entre no grupo da {settings.businessName} no WhatsApp para participar do sorteio de
              domingo e ver as promoções antes de todo mundo.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-4">
              <Cta origem="topo" bloco />
              {temGrupo && (
                <span className="text-sm text-roxa-200">
                  Grátis · Só a {settings.businessName} manda mensagem
                </span>
              )}
            </div>
          </div>

          {/* Exemplo de como o grupo aparece no celular */}
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-2xl"
            aria-label="Exemplo de mensagens do grupo"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-roxa-700 font-serif text-lg text-white">
                C
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-slate-900">
                  {settings.businessName} · Sorteios e Promoções
                </p>
                <p className="text-xs text-slate-500">Só administradores enviam mensagens</p>
              </div>
            </div>
            {MENSAGENS.map((m) => (
              <div key={m.titulo} className="mt-3 rounded-lg rounded-tl-sm bg-emerald-50 px-3 py-2">
                <p className="text-sm font-bold text-slate-900">{m.titulo}</p>
                <p className="text-sm text-slate-700">{m.corpo}</p>
                <p className="mt-1 text-right text-[11px] text-slate-500">{m.quando}</p>
              </div>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4">
        {/* Três motivos */}
        <section className="pt-12" aria-labelledby="t-motivos">
          <p className="text-xs font-bold uppercase tracking-widest text-roxa-700">Por que entrar</p>
          <h2 id="t-motivos" className="mt-2 font-serif text-3xl font-bold text-slate-900 sm:text-4xl">
            O que você ganha estando no grupo
          </h2>
          <div className="mt-7 grid gap-4 sm:grid-cols-3">
            {MOTIVOS.map((m) => (
              <article
                key={m.titulo}
                className={`rounded-2xl border p-5 ${
                  m.destaque
                    ? "border-roxa-700 bg-roxa-700 text-white"
                    : "border-slate-200 bg-white text-slate-900"
                }`}
              >
                <h3 className="font-serif text-xl font-bold">{m.titulo}</h3>
                <p className={`mt-2 text-sm ${m.destaque ? "text-roxa-100" : "text-slate-600"}`}>
                  {m.texto}
                </p>
              </article>
            ))}
          </div>
        </section>

        {/* Como funciona */}
        <section className="pt-12" aria-labelledby="t-como">
          <p className="text-xs font-bold uppercase tracking-widest text-roxa-700">Como funciona</p>
          <h2 id="t-como" className="mt-2 font-serif text-3xl font-bold text-slate-900 sm:text-4xl">
            Leva menos de um minuto
          </h2>
          <ol className="mt-7 grid gap-5 sm:grid-cols-3">
            {PASSOS.map((p, i) => (
              <li key={p.titulo} className="flex items-start gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-amber-400 font-serif text-xl font-bold text-amber-950">
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{p.titulo}</p>
                  <p className="text-sm text-slate-600">{p.texto}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* A semana no grupo */}
        <section className="pt-12" aria-labelledby="t-semana">
          <p className="text-xs font-bold uppercase tracking-widest text-roxa-700">
            O que chega no grupo
          </p>
          <h2 id="t-semana" className="mt-2 font-serif text-3xl font-bold text-slate-900 sm:text-4xl">
            Poucas mensagens, todas úteis
          </h2>
          <p className="mt-2 max-w-xl text-slate-600">
            De 3 a 5 mensagens por semana, nos dias em que a cozinha está aberta.
          </p>
          <div className="mt-6 grid overflow-hidden rounded-2xl border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4">
            {SEMANA.map((d, i) => (
              <div
                key={`${d.dia}-${d.hora}`}
                className={`border-slate-200 p-4 ${i < SEMANA.length - 1 ? "border-b lg:border-b-0 lg:border-r" : ""}`}
              >
                <p className="font-serif text-xl font-bold text-roxa-700">{d.dia}</p>
                <p className="text-xs font-bold tabular-nums text-slate-500">{d.hora}</p>
                <p className="mt-1 text-sm text-slate-700">{d.texto}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Regras */}
        <section className="pt-12" aria-labelledby="t-regras">
          <p className="text-xs font-bold uppercase tracking-widest text-roxa-700">Combinado</p>
          <h2 id="t-regras" className="mt-2 font-serif text-3xl font-bold text-slate-900 sm:text-4xl">
            As regras do grupo
          </h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <p className="text-sm text-slate-700">
              <span className="font-bold text-slate-900">Sem conversa paralela.</span> Só a{" "}
              {settings.businessName} envia mensagens, então seu celular não enche.
            </p>
            <p className="text-sm text-slate-700">
              <span className="font-bold text-slate-900">Pedidos no WhatsApp da loja.</span>{" "}
              {settings.whatsappNumber
                ? `Para encomendar, fale com a gente no ${settings.whatsappNumber}.`
                : "Para encomendar, fale com a gente pelo WhatsApp da loja."}
            </p>
            <p className="text-sm text-slate-700">
              <span className="font-bold text-slate-900">Saia quando quiser.</span> É só sair do
              grupo; não precisa avisar ninguém.
            </p>
          </div>
        </section>

        {/* Perguntas frequentes */}
        <section className="pb-12 pt-12" aria-labelledby="t-duvidas">
          <p className="text-xs font-bold uppercase tracking-widest text-roxa-700">Dúvidas</p>
          <h2 id="t-duvidas" className="mt-2 font-serif text-3xl font-bold text-slate-900 sm:text-4xl">
            Perguntas frequentes
          </h2>
          <div className="mt-5 grid max-w-3xl gap-3">
            {perguntas.map((f) => (
              <details key={f.p} className="rounded-xl border border-slate-200 bg-white p-4">
                <summary className="cursor-pointer font-bold text-slate-900">{f.p}</summary>
                <p className="mt-2 text-sm text-slate-600">{f.r}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* Chamada final */}
      <div className="bg-roxa-700 text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-5 px-4 py-10">
          <h2 className="max-w-sm font-serif text-3xl font-bold">
            O próximo frango grátis pode ser o seu.
          </h2>
          <Cta origem="final" bloco />
        </div>
      </div>

      {/* Rodapé curto da página (o rodapé do site vem do layout) */}
      <div className="mx-auto max-w-5xl px-4 py-6 text-sm text-slate-500">
        {endereco && <p>{settings.businessName} · {endereco}</p>}
        {settings.openingHours && <p className="mt-1">{settings.openingHours}</p>}
      </div>
    </div>
  );
}

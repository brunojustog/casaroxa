import type { Metadata } from "next";
import Link from "next/link";
import { getSiteSettings } from "@/server/services/public-menu.service";
import { whatsappLink } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Política de Trocas, Devoluções e Reembolsos",
  description:
    "Como funcionam trocas, devoluções, cancelamentos e reembolsos na Casa Roxa Assados — de acordo com o Código de Defesa do Consumidor.",
};

function Secao({
  n,
  titulo,
  children,
}: {
  n: string;
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-8">
      <h2 className="font-serif text-xl font-semibold text-roxa-900">
        {n}. {titulo}
      </h2>
      <div className="mt-2 space-y-3 text-[15px] leading-relaxed text-slate-700">
        {children}
      </div>
    </section>
  );
}

export default async function PoliticaDevolucaoPage() {
  const settings = await getSiteSettings();
  const wa = whatsappLink(settings.whatsappNumber);
  const endereco = [settings.address, settings.addressNeighborhood]
    .filter(Boolean)
    .join(" — ");

  return (
    <article className="mx-auto max-w-3xl">
      <header className="border-b border-roxa-100 pb-6">
        <h1 className="font-serif text-3xl font-bold text-roxa-900">
          Política de Trocas, Devoluções e Reembolsos
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          {settings.businessName} · Atualizada em agosto de 2026
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-slate-700">
          A qualidade e a segurança dos nossos alimentos são nossa prioridade.
          Esta política explica, de forma transparente, como tratamos trocas,
          devoluções, cancelamentos e reembolsos. Ela segue o{" "}
          <strong>Código de Defesa do Consumidor (Lei nº 8.078/1990)</strong> e{" "}
          <strong>não restringe nenhum direito garantido por lei</strong> — em
          caso de conflito, prevalece sempre a norma mais favorável a você.
        </p>
      </header>

      <Secao n="1" titulo="Produto com problema (vício ou defeito)">
        <p>
          Se o produto chegar com qualquer problema, você tem direito a solução.
          Consideramos problema, por exemplo:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>produto trocado ou diferente do que foi pedido;</li>
          <li>embalagem violada, danificada ou vazando;</li>
          <li>item fora do prazo de validade;</li>
          <li>
            problema de qualidade, conservação ou sabor impróprio para consumo;
          </li>
          <li>corpo estranho no alimento.</li>
        </ul>
        <p>
          Nesses casos, conforme o <strong>art. 18 do CDC</strong>, você escolhe
          entre: <strong>troca do produto</strong>,{" "}
          <strong>reembolso integral</strong> do valor pago (incluindo a taxa de
          entrega) ou <strong>abatimento proporcional</strong> do preço. Por se
          tratar de alimento (produto essencial e perecível), buscamos resolver{" "}
          <strong>de imediato</strong>, sem esperar prazo de reparo.
        </p>
        <p>
          <strong>Prazo para reclamar:</strong> por serem produtos não duráveis,
          a lei garante até <strong>30 dias</strong> a partir da entrega ou
          retirada para reclamar de defeito aparente (art. 26, II, do CDC). Ainda
          assim, para perecíveis, pedimos que nos avise{" "}
          <strong>o quanto antes — de preferência no mesmo dia</strong> — para
          conseguirmos verificar e resolver com rapidez. Guardar o produto e a
          embalagem e enviar uma foto ajuda muito, mas não é obrigatório para
          você exercer seu direito.
        </p>
      </Secao>

      <Secao n="2" titulo="Direito de arrependimento (compras pela internet)">
        <p>
          Para compras feitas fora da loja física (pelo site, WhatsApp ou
          telefone), o <strong>art. 49 do CDC</strong> garante o{" "}
          <strong>direito de arrependimento em até 7 dias</strong> contados do
          recebimento, sem necessidade de justificativa. Como aplicamos isso, na
          prática, para cada tipo de produto:
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Congelados e itens de empório lacrados</strong> (molhos,
            doces em conserva, bebidas, etc.): aceitamos a devolução dentro dos 7
            dias, desde que o item esteja <strong>lacrado, íntegro e dentro da
            validade</strong>. No caso de congelados, é indispensável que a{" "}
            <strong>cadeia de frio tenha sido mantida</strong> (ver item 3).
            Estando tudo certo, fazemos o reembolso integral.
          </li>
          <li>
            <strong>Alimentos preparados e perecíveis</strong> (frangos e
            costelas assados, marmitas, doces frescos, salgados): por exigência
            de <strong>segurança sanitária</strong>, alimentos preparados que já
            saíram do nosso controle <strong>não podem ser recolhidos nem
            revendidos</strong>. Por isso, a devolução física desses itens é
            inviável. Se você se arrependeu, o ideal é{" "}
            <strong>cancelar o pedido antes do preparo/saída</strong> — nesse
            caso o reembolso é integral (ver item 4). Havendo qualquer problema
            com o alimento, o tratamento é o do item 1.
          </li>
        </ul>
        <p className="text-sm text-slate-500">
          Essa distinção não é uma forma de negar seu direito: ela existe porque
          a lei sanitária proíbe revender alimento perecível que saiu do
          estabelecimento. Sempre que a devolução for possível sem risco à saúde,
          ela é aceita.
        </p>
      </Secao>

      <Secao n="3" titulo="Congelados e a cadeia de frio">
        <p>
          Produtos congelados só podem ser trocados ou devolvidos se{" "}
          <strong>permaneceram congelados o tempo todo</strong>. Um congelado que
          descongelou fora do nosso controle perde a segurança alimentar e não
          pode ser revendido. Por isso, para devolução de congelados dentro do
          prazo de arrependimento, consideramos a integridade da embalagem e a
          manutenção da temperatura. Se identificarmos que o produto chegou até
          você já fora do padrão (descongelado, embalagem comprometida), o caso
          se enquadra como <strong>defeito</strong> (item 1) e a solução é
          imediata.
        </p>
      </Secao>

      <Secao n="4" titulo="Cancelamento de pedidos e encomendas">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Antes do preparo ou separação:</strong> o cancelamento pode
            ser feito a qualquer momento, com <strong>reembolso integral</strong>{" "}
            do valor pago.
          </li>
          <li>
            <strong>Encomendas com produção já iniciada:</strong> entre em
            contato para avaliarmos juntos. Como parte dos insumos já pode ter
            sido empregada, podemos combinar uma solução justa (reagendamento,
            crédito ou reembolso parcial proporcional ao que ainda não foi
            produzido). Nunca retemos valores sem justificativa.
          </li>
        </ul>
      </Secao>

      <Secao n="5" titulo="Como solicitar">
        <p>É simples e sem burocracia. Fale com a gente por um destes canais:</p>
        <ul className="list-disc space-y-1 pl-5">
          {wa && (
            <li>
              WhatsApp:{" "}
              <a
                href={wa}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-roxa-700 underline"
              >
                falar agora
              </a>
            </li>
          )}
          {settings.whatsappNumber && (
            <li>WhatsApp: {settings.whatsappNumber}</li>
          )}
          {settings.phoneNumber && <li>Telefone: {settings.phoneNumber}</li>}
          {endereco && <li>Pessoalmente: {endereco}</li>}
        </ul>
        <p>
          Tenha em mãos, se possível, o <strong>número do pedido</strong> e uma{" "}
          <strong>foto</strong> do produto. Vamos orientar o próximo passo na
          hora.
        </p>
      </Secao>

      <Secao n="6" titulo="Prazos e forma de reembolso">
        <p>
          Confirmado o direito ao reembolso, devolvemos o valor pelo{" "}
          <strong>mesmo meio de pagamento</strong> usado na compra:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Pix ou dinheiro:</strong> em até <strong>até 5 dias
            úteis</strong>.
          </li>
          <li>
            <strong>Cartão de crédito:</strong> o estorno é solicitado à
            operadora e aparece em até <strong>1 ou 2 faturas</strong>, conforme
            o ciclo do seu cartão.
          </li>
        </ul>
      </Secao>

      <Secao n="7" titulo="Disposições finais">
        <p>
          Esta política foi elaborada com base no Código de Defesa do Consumidor
          (Lei nº 8.078/1990), em especial os artigos 18, 26 e 49, e nas normas
          de segurança de alimentos. Nenhum item aqui afasta ou reduz direitos
          previstos em lei; qualquer cláusula que contrarie o CDC é considerada
          sem efeito (art. 51 do CDC).
        </p>
        <p>
          Em caso de dúvida, fale com a gente — resolver bem e manter sua
          confiança é o que mais importa para nós.
        </p>
      </Secao>

      <footer className="mt-10 border-t border-roxa-100 pt-6 text-sm text-slate-500">
        <Link href="/" className="text-roxa-700 underline">
          ← Voltar para o início
        </Link>
      </footer>
    </article>
  );
}

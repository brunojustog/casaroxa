import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { colunasDoPapel, projectKdsRow } from "./kds";
import {
  ACOES_DA_COZINHA,
  PROGRESSOS_DA_COZINHA,
  deriveCapabilities,
} from "./operational-capabilities";
import {
  canSee,
  filterNav,
  homeHrefFor,
  landingFor,
  NAV_GROUPS,
  QUICK_ACTION,
  quickActionFor,
} from "@/components/layout/nav-config";

/**
 * Papel COZINHA — tablet da bancada.
 *
 * O risco aqui não é má-fé: é toque errado num domingo cheio, num aparelho que fica
 * destravado o dia inteiro perto de gente com a mão ocupada. Por isso o papel é
 * ALLOWLIST em todas as camadas — menu, rota e ação — e cada camada é testada separada,
 * porque esconder botão não é autorizar e bloquear rota não impede um POST.
 *
 * A regra de negócio em uma frase: **a cozinha controla a panela, não o balcão nem o
 * caixa.**
 */

const RAIZ = path.resolve(__dirname, "../..");
const SEM_FISCAL = { fiscal: false };

describe("menu: a cozinha vê a cozinha, e só", () => {
  it("vê exatamente Cozinha e Receitas", () => {
    const hrefs = filterNav("COZINHA", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs.sort()).toEqual(["/cozinha", "/cozinha/receitas"]);
  });

  it("NÃO vê caixa, PDV, clientes, vendas, estoque nem relatórios", () => {
    const hrefs = filterNav("COZINHA", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));
    for (const proibido of ["/caixa", "/pdv", "/clientes", "/vendas", "/estoque", "/hoje", "/usuarios"]) {
      expect(hrefs, proibido).not.toContain(proibido);
    }
  });

  /**
   * O ponto que mais importa para o futuro: item NOVO, escrito por alguém que nunca ouviu
   * falar deste papel, nasce INVISÍVEL para a cozinha. A omissão fecha, não abre.
   */
  it("item sem `roles` NÃO aparece para a cozinha (fail-closed)", () => {
    const item = { roles: undefined, feature: undefined };
    expect(canSee("COZINHA", item, SEM_FISCAL)).toBe(false);
    // ...mas continua aparecendo para quem sempre viu — zero regressão.
    expect(canSee("OPERADOR", item, SEM_FISCAL)).toBe(true);
    expect(canSee("ADMIN", item, SEM_FISCAL)).toBe(true);
  });

  it("todo item visível para a cozinha cita COZINHA explicitamente", () => {
    for (const g of NAV_GROUPS) {
      for (const it of g.items) {
        if (canSee("COZINHA", it, SEM_FISCAL)) {
          expect(it.roles, `${it.href} aparece sem citar COZINHA`).toContain("COZINHA");
        }
      }
    }
  });

  it("ADMIN e OPERADOR continuam exatamente como estavam", () => {
    const admin = filterNav("ADMIN", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));
    const oper = filterNav("OPERADOR", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));
    expect(admin).toContain("/cozinha");
    expect(oper).toContain("/cozinha");
    expect(oper).toContain("/hoje");
    expect(admin.length).toBeGreaterThan(oper.length);
  });
});

describe("ações: a cozinha controla a panela, não o balcão", () => {
  const base = { kind: "sale" as const, deliveryMode: null, consistency: "OK" as const };

  it("CONFIRMADO → pode começar a produção", () => {
    const c = deriveCapabilities({ ...base, status: "CONFIRMADO", role: "COZINHA" });
    expect(c.primary).toBe("START_PRODUCTION");
  });

  it("EM_PRODUCAO → pode marcar pronto", () => {
    const c = deriveCapabilities({ ...base, status: "EM_PRODUCAO", role: "COZINHA" });
    expect(c.primary).toBe("MARK_READY");
  });

  it("RECEBIDO → NÃO confirma (é decisão comercial)", () => {
    const c = deriveCapabilities({ ...base, status: "RECEBIDO", role: "COZINHA" });
    expect(c.actions).toEqual([]);
    expect(c.primary).toBeNull();
  });

  it("PRONTO → NÃO conclui nem manda para entrega", () => {
    const c = deriveCapabilities({ ...base, status: "PRONTO", role: "COZINHA" });
    expect(c.actions).toEqual([]);
    expect(c.primary).toBeNull();
  });

  it("EM_ENTREGA → NÃO conclui", () => {
    const c = deriveCapabilities({ ...base, status: "EM_ENTREGA", role: "COZINHA" });
    expect(c.actions).toEqual([]);
  });

  /**
   * Botão que aparece e falha é pior que botão que não aparece: o operador clica, nada
   * acontece, e ele não sabe se foi ele, se foi o sistema, ou se o pedido avançou.
   */
  it("nunca sobra `primary` fora do que o servidor aceita", () => {
    const estados = ["RECEBIDO", "CONFIRMADO", "EM_PRODUCAO", "PRONTO", "EM_ENTREGA"] as const;
    for (const status of estados) {
      for (const kind of ["sale", "orderRequest"] as const) {
        for (const deliveryMode of [null, "PICKUP", "DELIVERY"]) {
          const c = deriveCapabilities({ status, kind, deliveryMode, consistency: "OK", role: "COZINHA" });
          if (c.primary) expect(ACOES_DA_COZINHA, `${status}/${kind}`).toContain(c.primary);
          for (const a of c.actions) expect(ACOES_DA_COZINHA).toContain(a);
        }
      }
    }
  });

  it("ADMIN e OPERADOR mantêm o conjunto completo — zero regressão", () => {
    for (const role of ["ADMIN", "OPERADOR"] as const) {
      expect(deriveCapabilities({ ...base, status: "PRONTO", role }).actions).toEqual([
        "COMPLETE",
        "START_DELIVERY",
      ]);
      expect(deriveCapabilities({ ...base, status: "RECEBIDO", role }).primary).toBe("CONFIRM");
    }
  });
});

describe("as duas linguagens da mesma regra não podem divergir", () => {
  it("ENTREGUE está FORA do que a cozinha pode marcar — é o que conclui a venda", () => {
    expect(PROGRESSOS_DA_COZINHA as readonly string[]).not.toContain("ENTREGUE");
    expect(PROGRESSOS_DA_COZINHA as readonly string[]).not.toContain("SAIU_ENTREGA");
    expect(PROGRESSOS_DA_COZINHA as readonly string[]).not.toContain("CONFIRMADO");
  });

  it("produção e pronto estão nas duas listas, cada uma no seu vocabulário", () => {
    expect(ACOES_DA_COZINHA).toEqual(["START_PRODUCTION", "MARK_READY"]);
    expect(PROGRESSOS_DA_COZINHA).toEqual(["PREPARANDO", "PRONTO"]);
  });
});

/**
 * Esconder o menu não protege: quem digita a URL entra. Estas afirmações são sobre o
 * texto-fonte porque são garantias ESTRUTURAIS — não dá para observá-las chamando função.
 */
describe("rota e servidor: as camadas que o menu não cobre", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  it("o middleware tem allowlist própria da cozinha e redireciona para /cozinha", () => {
    const mw = ler("src/middleware.ts");
    expect(mw).toMatch(/KITCHEN_ALLOWED_PREFIXES/);
    expect(mw).toMatch(/role === "COZINHA" && !isKitchenAllowed/);
    // Mandar a cozinha para /hoje criaria laço: ela não pode abrir /hoje.
    expect(mw).toMatch(/COZINHA[\s\S]{0,400}new URL\("\/cozinha"/);
  });

  it("a allowlist de rota é curta e não inclui área comercial", () => {
    const mw = ler("src/middleware.ts");
    const bloco = mw.slice(mw.indexOf("KITCHEN_ALLOWED_PREFIXES"), mw.indexOf("KITCHEN_ALLOWED_PREFIXES") + 400);
    for (const proibido of ["/caixa", "/pdv", "/vendas", "/clientes", "/estoque", "/hoje"]) {
      expect(bloco, `rota ${proibido} liberada para a cozinha`).not.toContain(`"${proibido}"`);
    }
  });

  it("o server action de avançar pedido recusa ação fora de produção", () => {
    const a = ler("src/server/actions/operational-orders.ts");
    expect(a).toMatch(/ACOES_DA_COZINHA/);
    expect(a).toMatch(/user\.role === "COZINHA"[\s\S]{0,200}ForbiddenError/);
  });

  it("o server action de progresso de venda recusa ENTREGUE vindo da cozinha", () => {
    const a = ler("src/server/actions/sales.ts");
    expect(a).toMatch(/PROGRESSOS_DA_COZINHA/);
    expect(a).toMatch(/user\.role === "COZINHA"[\s\S]{0,200}ForbiddenError/);
  });
});

/**
 * O BURACO QUE ISTO FECHA (achado em 02/10, ja em producao por ~1h).
 *
 * `/cozinha/receitas` aparecia no menu da cozinha e dava 500 ao abrir: o menu dizia
 * "pode", e a propria pagina chamava `requireRole(["ADMIN","OPERADOR"])` — lista escrita
 * em 20/09, quando o papel COZINHA ainda nao existia. Duas autoridades sobre a mesma
 * pergunta, discordando em silencio.
 *
 * Esconder botao nao autoriza, e autorizar rota nao autoriza a pagina. Entao o menu nao
 * pode prometer tela que o gate da tela nega: menu visivel e gate da pagina sao a MESMA
 * decisao vista de dois lugares, e e isso que estes testes amarram.
 */
describe("o menu nao pode prometer tela que a propria tela nega", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
  const visiveis = () => filterNav("COZINHA", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href));

  /** `/cozinha/receitas` -> `src/app/(app)/cozinha/receitas/page.tsx` */
  const paginaDe = (href: string) => `src/app/(app)${href}/page.tsx`;

  it("toda tela que a cozinha ve no menu aceita COZINHA no seu proprio gate", () => {
    for (const href of visiveis()) {
      const src = ler(paginaDe(href));
      const gates = [...src.matchAll(/requireRole\(([^)]*)\)/g)].map((m) => m[1]);
      for (const g of gates) {
        expect(g, `${href}: o menu mostra, mas a pagina nao aceita COZINHA`).toContain("COZINHA");
      }
    }
  });

  /**
   * A subpagina de cadastro nao esta no menu — chega-se nela clicando num prato da lista.
   * Se so o indice aceitasse COZINHA, a cozinheira abriria a lista e tomaria 500 no toque
   * seguinte, que e pior do que nao ver a tela.
   */
  it("a subpagina alcancavel por clique tambem aceita COZINHA", () => {
    const src = ler("src/app/(app)/cozinha/receitas/[id]/page.tsx");
    for (const g of [...src.matchAll(/requireRole\(([^)]*)\)/g)].map((m) => m[1])) {
      expect(g).toContain("COZINHA");
    }
  });

  it("o action que salva a receita aceita COZINHA, e o de gestao continua ADMIN", () => {
    const a = ler("src/server/actions/cozinha.ts");
    const salvar = a.slice(a.indexOf("salvarReceitaDaCozinhaAction"));
    expect(salvar.slice(0, 400)).toMatch(/requireRole\(\[[^\]]*"COZINHA"/);
    // `marcarExigeReceita` e decisao de gestao: continua fora do alcance da cozinha.
    const marcar = a.slice(a.indexOf("marcarExigeReceitaAction"));
    expect(marcar.slice(0, 400)).toMatch(/requireRole\("ADMIN"\)/);
  });
});

/**
 * Link morto no menu da cozinha e pior do que link ausente: ela toca, nada acontece, e
 * conclui que o tablet travou. O logo apontava para `/dashboard` e o acesso rapido para
 * `/pdv` — as duas rotas que o middleware devolve para `/cozinha`.
 */
describe("nada no menu da cozinha pode levar a uma rota que o middleware barra", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
  const allowlist = () => {
    const mw = ler("src/middleware.ts");
    const i = mw.indexOf("KITCHEN_ALLOWED_PREFIXES");
    const bloco = mw.slice(i, mw.indexOf("]", i));
    return [...bloco.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  };
  const permitido = (href: string) =>
    allowlist().some((p) => href === p || href.startsWith(p + "/"));

  it("o logo leva a cozinha para uma rota que ela PODE abrir", () => {
    expect(permitido(homeHrefFor("COZINHA"))).toBe(true);
    expect(homeHrefFor("COZINHA")).toBe("/cozinha");
  });

  it("ADMIN e OPERADOR continuam indo para a Visao Geral", () => {
    expect(homeHrefFor("ADMIN")).toBe("/dashboard");
    expect(homeHrefFor("OPERADOR")).toBe("/dashboard");
  });

  it("a cozinha nao recebe acesso rapido, porque o PDV e barrado", () => {
    expect(quickActionFor("COZINHA")).toBeNull();
    expect(permitido(QUICK_ACTION.href)).toBe(false);
  });

  it("quem tem acesso rapido tem um que funciona", () => {
    for (const papel of ["ADMIN", "OPERADOR"] as const) {
      expect(quickActionFor(papel)?.href).toBe("/pdv");
    }
  });

  it("todo href do menu da cozinha passa pela allowlist de rota", () => {
    for (const href of filterNav("COZINHA", SEM_FISCAL).flatMap((g) => g.items.map((i) => i.href))) {
      expect(permitido(href), `${href} aparece no menu mas o middleware barra`).toBe(true);
    }
  });

  it("a Sidebar e o MobileNav usam a autoridade, nao a constante crua", () => {
    for (const f of ["src/components/layout/Sidebar.tsx", "src/components/layout/MobileNav.tsx"]) {
      const src = ler(f);
      expect(src, `${f} deve consultar quickActionFor`).toMatch(/quickActionFor/);
      expect(src, `${f} nao pode usar QUICK_ACTION.href direto`).not.toMatch(/QUICK_ACTION\.href/);
    }
    expect(ler("src/components/layout/Sidebar.tsx")).toMatch(/homeHrefFor/);
  });
});

/**
 * O PAINEL DA BANCADA (achado em 02/10, junto com o 500 das receitas).
 *
 * `/api/admin/kds` fazia `role === "ADMIN" ? "ADMIN" : "OPERADOR"` e entregava a COZINHA
 * uma projecao de OPERADOR. O cabecalho de `kds.ts` promete que nenhum card oferece botao
 * que o servidor sempre negaria — e era justamente isso que acontecia: a cozinha via "saiu
 * para entrega" e "entregue", e o server action recusava os dois.
 */
describe("painel da cozinha: nenhum botao que o servidor vai negar", () => {
  const venda = (progress: string) =>
    ({ id: "s1", status: "ABERTA", progress, openedInPdv: false, onlinePaymentStatus: null, orderRequest: null });

  it("CONFIRMADO -> pode comecar a producao", () => {
    expect(projectKdsRow(venda("CONFIRMADO"), "COZINHA").nextProgress).toBe("PREPARANDO");
  });

  it("PREPARANDO -> pode marcar pronto", () => {
    expect(projectKdsRow(venda("PREPARANDO"), "COZINHA").nextProgress).toBe("PRONTO");
  });

  it("NOVO -> NAO confirma (e decisao comercial)", () => {
    expect(projectKdsRow(venda("NOVO"), "COZINHA").nextProgress).toBeNull();
  });

  it("PRONTO -> NAO manda para entrega", () => {
    expect(projectKdsRow(venda("PRONTO"), "COZINHA").nextProgress).toBeNull();
  });

  it("SAIU_ENTREGA -> NAO conclui (ENTREGUE fecha a venda)", () => {
    expect(projectKdsRow(venda("SAIU_ENTREGA"), "COZINHA").nextProgress).toBeNull();
  });

  it("a coluna continua aparecendo: ela VE o pedido, so nao avanca", () => {
    // Esconder o card seria pior: a cozinha precisa saber que o pedido existe.
    expect(projectKdsRow(venda("PRONTO"), "COZINHA").column).toBe("PRONTO");
    expect(projectKdsRow(venda("SAIU_ENTREGA"), "COZINHA").column).toBe("SAIU_ENTREGA");
  });

  it("ADMIN e OPERADOR seguem avancando tudo — zero regressao", () => {
    for (const papel of ["ADMIN", "OPERADOR"] as const) {
      expect(projectKdsRow(venda("NOVO"), papel).nextProgress).toBe("CONFIRMADO");
      expect(projectKdsRow(venda("PRONTO"), papel).nextProgress).toBe("SAIU_ENTREGA");
      expect(projectKdsRow(venda("SAIU_ENTREGA"), papel).nextProgress).toBe("ENTREGUE");
    }
  });

  it("o recorte do painel usa a MESMA lista do server action", () => {
    const avancaveis = ["NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA"]
      .map((c) => projectKdsRow(venda(c), "COZINHA").nextProgress)
      .filter((x) => x != null);
    expect([...new Set(avancaveis)].sort()).toEqual([...PROGRESSOS_DA_COZINHA].sort());
  });

  it("a rota do KDS nao achata mais o papel", () => {
    const r = fs.readFileSync(path.join(RAIZ, "src/app/api/admin/kds/route.ts"), "utf8");
    expect(r).not.toMatch(/=== "ADMIN" \? "ADMIN" : "OPERADOR"/);
    expect(r).toMatch(/const role: KdsRole = session\.user\.role/);
  });
});

/**
 * A MESMA CLASSE DE BUG, procurada de proposito nos outros lugares.
 *
 * O defeito do KDS nao era "um esquecimento": era a forma "quem nao e ADMIN e OPERADOR",
 * que estava escrita em varios lugares e, em cada um, da uma resposta errada sobre a
 * cozinha em silencio. Depois de corrigir o painel, varri o resto e achei mais dois.
 */
describe('a suposicao "quem nao e ADMIN e OPERADOR" nao sobra em nenhum lugar', () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  it("entrar no sistema leva cada papel para o lugar onde ele trabalha", () => {
    expect(landingFor("COZINHA")).toBe("/cozinha");
    expect(landingFor("OPERADOR")).toBe("/hoje");
    expect(landingFor("ADMIN")).toBe("/dashboard");
  });

  /**
   * `landingFor` e `homeHrefFor` respondem perguntas DIFERENTES e precisam continuar
   * diferentes: o logo do OPERADOR leva a `/dashboard`, que RENDERIZA o painel dele (nao
   * redireciona), mas entrar joga ele em `/hoje`. Se alguem "simplificar" unindo as duas,
   * este teste cai.
   */
  it("destino de login e destino do logo divergem no OPERADOR — e isso e correto", () => {
    expect(landingFor("OPERADOR")).not.toBe(homeHrefFor("OPERADOR"));
    // Na cozinha as duas coincidem: ela so tem um lugar.
    expect(landingFor("COZINHA")).toBe(homeHrefFor("COZINHA"));
  });

  it("as duas telas de login consultam a autoridade, nao o ternario", () => {
    for (const f of ["src/app/(auth)/login/page.tsx", "src/app/(auth)/login/LoginForm.tsx"]) {
      const src = ler(f);
      expect(src, `${f} deve usar landingFor`).toMatch(/landingFor/);
      expect(src, `${f} ainda decide por "nao e OPERADOR => dashboard"`).not.toMatch(
        /=== "OPERADOR" \? "\/hoje" : "\/dashboard"/,
      );
    }
  });

  it("o cracha do header mostra o papel real, inclusive COZINHA", () => {
    const src = ler("src/components/layout/Header.tsx");
    expect(src).toMatch(/CRACHA_DO_PAPEL/);
    expect(src).toMatch(/COZINHA:/);
    // A cozinheira lia "OPERADOR" do lado do proprio nome.
    expect(src).not.toMatch(/=== "ADMIN" \? "ADMIN" : "OPERADOR"/);
  });
});

/**
 * AS COLUNAS DO TABLET (decisao do Bruno em 02/10, olhando o proprio tablet).
 *
 * A cozinha fica em pe, com a mao ocupada, num tablet em retrato — cada coluna a mais e
 * rolagem a mais. "Em entrega" e do balcao, nao dela: sai. "Recebido" fica, mesmo ela nao
 * podendo confirmar, porque e assim que ela ve o que esta chegando.
 */
describe("colunas do painel por papel", () => {
  it("a cozinha ve Recebido, Confirmado, Preparando e Pronto", () => {
    expect([...colunasDoPapel("COZINHA")]).toEqual([
      "NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO",
    ]);
  });

  it("a cozinha NAO ve Em entrega", () => {
    expect(colunasDoPapel("COZINHA")).not.toContain("SAIU_ENTREGA");
  });

  it("ADMIN e OPERADOR seguem com o quadro completo", () => {
    for (const papel of ["ADMIN", "OPERADOR"] as const) {
      expect([...colunasDoPapel(papel)]).toEqual([
        "NOVO", "CONFIRMADO", "PREPARANDO", "PRONTO", "SAIU_ENTREGA",
      ]);
    }
  });

  /**
   * O ponto fino da decisao: VER e AGIR sao separados. Ela ve o card em "Recebido" e nao
   * ganha botao de confirmar. Se um dia alguem "consertar" isso dando o botao, cai aqui.
   */
  it("ver a coluna NAO vira poder avancar a coluna", () => {
    expect(colunasDoPapel("COZINHA")).toContain("NOVO");
    const venda = { id: "s1", status: "ABERTA", progress: "NOVO", openedInPdv: false,
      onlinePaymentStatus: null, orderRequest: null };
    expect(projectKdsRow(venda, "COZINHA").nextProgress).toBeNull();
  });

  it("toda coluna que a cozinha ve e coluna de verdade do painel", () => {
    const todas = colunasDoPapel("ADMIN");
    for (const c of colunasDoPapel("COZINHA")) expect(todas).toContain(c);
  });

  it("o painel consulta a autoridade em vez de ter a propria lista", () => {
    const src = fs.readFileSync(path.join(RAIZ, "src/components/kds/KdsBoard.tsx"), "utf8");
    expect(src).toMatch(/colunasDoPapel/);
    // O contador do topo tem de bater com o que esta na tela (mesma regra do /hoje).
    expect(src).not.toMatch(/\{orders\.length\} pedido/);
  });

  it("a tela da cozinha passa o papel para o painel", () => {
    const src = fs.readFileSync(path.join(RAIZ, "src/app/(app)/cozinha/page.tsx"), "utf8");
    expect(src).toMatch(/<KdsBoard role=/);
  });
});

/**
 * MODO PAREDE — tablet fixado na parede da cozinha, deitado, o servico inteiro.
 *
 * O risco aqui nao e permissao: e toque errado com a mao ocupada, a um metro de distancia.
 * E so UMA das acoes da cozinha fala com o mundo de fora.
 */
describe("modo parede: o toque errado que sai da casa", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  /**
   * "Marcar pronto" enfileira o WhatsApp de pedido pronto (SALE_READY, fila duravel com
   * trava de duplicata por venda). Logo: o toque errado avisa o cliente cedo, desfazer NAO
   * cancela, e marcar de novo nao manda outra. Por isso essa acao — e so ela — pede dois
   * toques. Se alguem "simplificar" tirando o segundo toque, cai aqui.
   */
  it("marcar pronto exige dois toques; iniciar producao nao", () => {
    // A regra mudou de casa em 04/10 (saiu do KdsBoard para o BotaoDeAvancar, compartilhado
    // com a tela cheia). A GARANTIA e a mesma; so o endereco mudou.
    const src = ler("src/components/kds/BotaoDeAvancar.tsx");
    expect(src).toMatch(/const ehPronto =/);
    expect(src).toMatch(/Confirmar pronto\?/);
    expect(src).toMatch(/if \(ehPronto && !confirmando\)/);
  });

  it("marcar pronto continua sendo a unica acao que avisa o cliente", () => {
    // Se um dia PREPARANDO passar a notificar, o segundo toque precisa cobrir ele tambem.
    const svc = ler("src/server/services/sales.service.ts");
    const trecho = svc.slice(svc.indexOf("let notify: DirectNotify | null = null"));
    const gatilhos = [...trecho.slice(0, 2500).matchAll(/input\.progress === "([A-Z_]+)"/g)].map((m) => m[1]);
    expect([...new Set(gatilhos)].sort()).toEqual(["CONFIRMADO", "PRONTO", "SAIU_ENTREGA"]);
    // Dos tres, a cozinha so alcanca PRONTO.
    const dela = [...new Set(gatilhos)].filter((g) =>
      (PROGRESSOS_DA_COZINHA as readonly string[]).includes(g),
    );
    expect(dela).toEqual(["PRONTO"]);
  });

  it("desfazer so existe onde o servidor aceita: Pronto -> Preparando", () => {
    const src = ler("src/components/kds/KdsBoard.tsx");
    expect(src).toMatch(/setSaleProgressAction\(order\.id, \{ progress: "PREPARANDO" \}\)/);
    expect(src).toMatch(/order\.progress === "PRONTO"/);
    // PREPARANDO esta na lista dela; CONFIRMADO nao — por isso nao ha desfazer de "iniciar".
    expect(PROGRESSOS_DA_COZINHA).toContain("PREPARANDO");
    expect(PROGRESSOS_DA_COZINHA).not.toContain("CONFIRMADO");
  });

  it("a parede e a MESMA tela, nao um segundo painel", () => {
    const pagina = ler("src/app/(parede)/cozinha/parede/page.tsx");
    expect(pagina).toMatch(/<KdsBoard role=\{role\} modo="parede"/);
    // Nenhum componente de painel paralelo.
    expect(fs.existsSync(path.join(RAIZ, "src/components/kds/KdsBoardParede.tsx"))).toBe(false);
  });

  it("a rota da parede e alcancavel pela cozinha (middleware)", () => {
    const mw = ler("src/middleware.ts");
    const i = mw.indexOf("KITCHEN_ALLOWED_PREFIXES");
    const lista = [...mw.slice(i, mw.indexOf("]", i)).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(lista.some((p) => "/cozinha/parede" === p || "/cozinha/parede".startsWith(p + "/"))).toBe(true);
  });

  it("a parede nao e beco sem saida: tem caminho para Receitas e para fora", () => {
    const pagina = ler("src/app/(parede)/cozinha/parede/page.tsx");
    expect(pagina).toMatch(/\/cozinha\/receitas/);
    expect(pagina).toMatch(/href="\/cozinha"/);
  });

  it("o layout da parede nao monta menu nem cabecalho", () => {
    const lay = ler("src/app/(parede)/layout.tsx");
    expect(lay).not.toMatch(/Sidebar|Header|MobileNav/);
  });

  /**
   * `grid-cols-${n}` compila sem CSS nenhum (o Tailwind so gera classe que ve escrita) e a
   * parede viraria uma coluna so no tablet. Erro que nao aparece em teste de logica.
   */
  it("as classes de grade da parede sao literais, nunca interpoladas", () => {
    const src = ler("src/components/kds/KdsBoard.tsx");
    expect(src).toMatch(/min-\[720px\]:grid-cols-4/);
    expect(src).not.toMatch(/grid-cols-\$\{/);
  });
});

/**
 * TELA CHEIA NO TABLET DA PAREDE.
 *
 * O Bruno montou o tablet e a barra de endereco do Chrome continuava comendo um terco da
 * tela. Causa: `<link rel="manifest">` so existia nas paginas publicas, entao o Chrome nao
 * via app nenhum para instalar a partir da /cozinha/parede e o "adicionar a tela inicial"
 * virava um atalho comum, que abre dentro do navegador.
 */
describe("parede sem navegador: app instalavel + tela cheia", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");
  const manifestParede = () => JSON.parse(ler("public/parede.webmanifest"));
  const manifestLoja = () => JSON.parse(ler("public/manifest.webmanifest"));

  it("a parede tem manifest proprio, apontando para ela mesma", () => {
    const m = manifestParede();
    expect(m.start_url).toBe("/cozinha/parede");
    expect(m.id).toBe("/cozinha/parede");
  });

  it("abre sem navegador e deitado", () => {
    const m = manifestParede();
    expect(m.display).toBe("fullscreen");
    expect(m.orientation).toBe("landscape");
  });

  /**
   * Instalar a partir da parede com o manifest da LOJA abriria a loja, em retrato. Os dois
   * precisam continuar sendo apps distintos — `id` diferente e o que garante isso.
   */
  it("nao e o mesmo app da loja", () => {
    expect(manifestParede().id).not.toBe(manifestLoja().id);
    expect(manifestParede().start_url).not.toBe(manifestLoja().start_url);
  });

  /**
   * Escopo "/" de proposito: quando a sessao expira o app navega para /login. Com escopo
   * restrito a /cozinha, o Chrome jogaria esse /login de volta para o navegador — e o
   * tablet da parede apareceria com a barra de volta justamente na hora de reentrar.
   */
  it("o escopo cobre o login, senao a sessao expirada joga pra fora do app", () => {
    expect(manifestParede().scope).toBe("/");
  });

  it("a pagina da parede linka o manifest dela, nao o da loja", () => {
    const src = ler("src/app/(parede)/cozinha/parede/page.tsx");
    expect(src).toMatch(/manifest: "\/parede\.webmanifest"/);
  });

  /**
   * Sem service worker com handler de fetch o Chrome nao oferece instalar — fica so o
   * atalho que abre no navegador. O /sw.js ja tinha o handler; faltava alguem registrar na
   * parede, porque quem registrava era o PushOptIn, que mora no Header.
   */
  it("o service worker e registrado na parede, e sem pedir notificacao", () => {
    expect(ler("src/app/(parede)/cozinha/parede/page.tsx")).toMatch(/<RegistraSW \/>/);
    const sw = ler("src/components/kds/RegistraSW.tsx");
    expect(sw).toMatch(/serviceWorker\.register\("\/sw\.js"\)/);
    expect(sw).not.toMatch(/requestPermission|Notification/);
    expect(ler("public/sw.js")).toMatch(/addEventListener\("fetch"/);
  });

  it("os icones do manifest existem de verdade", () => {
    for (const i of manifestParede().icons) {
      expect(fs.existsSync(path.join(RAIZ, "public", i.src)), i.src).toBe(true);
    }
  });

  it("ha botao de tela cheia pra quem ainda nao instalou, e ele some depois", () => {
    const src = ler("src/components/kds/KdsBoard.tsx");
    expect(src).toMatch(/requestFullscreen\(\{ navigationUI: "hide" \}\)/);
    expect(src).toMatch(/parede && !cheia/);
    expect(src).toMatch(/display-mode: fullscreen/);
  });
});

/**
 * AJUSTES DO PAINEL (pedido do Bruno em 04/10): evidenciar o que foi pedido, mostrar hora
 * de entrega, mostrar observacao, abrir o pedido em tela cheia e ordenar pela entrega.
 */
describe("painel da cozinha: o que a pessoa pediu, e quando tem de sair", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  it("a hora de entrega e calculada NO SERVIDOR, nao no relogio do tablet", () => {
    const rota = ler("src/app/api/admin/kds/route.ts");
    expect(rota).toMatch(/calcularEntregaPrevista/);
    expect(rota).toMatch(/entregaEm:/);
    expect(rota).toMatch(/entregaFonte:/);
  });

  it("o painel busca a hora combinada da encomenda", () => {
    const svc = ler("src/server/services/sales.service.ts");
    const sel = svc.slice(svc.indexOf("export async function getKdsOrders"));
    expect(sel.slice(0, 2500)).toMatch(/requestedFor: true/);
  });

  it("a fila e ordenada por entrega, com desempate estavel", () => {
    const b = ler("src/components/kds/KdsBoard.tsx");
    expect(b).toMatch(/ordenarPorEntrega\(byCol\[k\]/);
  });

  /**
   * A hora chutada tem de aparecer diferente da combinada. Sem isso a cozinha trata
   * suposicao como compromisso, e vira correria por nada — ou, pior, confianca numa hora
   * que ninguem prometeu ao cliente.
   */
  it("hora suposta aparece marcada, nao como compromisso", () => {
    const b = ler("src/components/kds/KdsBoard.tsx");
    expect(b).toMatch(/ehSuposicao/);
    expect(b).toMatch(/suposicao \? "~" : ""/);
  });

  it("as duas contagens de tempo continuam separadas", () => {
    // "falta quanto para sair" e "ha quanto tempo parado" respondem perguntas diferentes.
    const b = ler("src/components/kds/KdsBoard.tsx");
    expect(b).toMatch(/minutosParaEntrega/);
    expect(b).toMatch(/parado \{paradoMin\}m/);
  });

  it("o card e a tela cheia mostram o pedido pelo MESMO componente", () => {
    const resumo = "ResumoDoPedido";
    expect(ler("src/components/kds/KdsBoard.tsx")).toMatch(new RegExp(`<${resumo} `));
    expect(ler("src/components/kds/DetalheDoPedido.tsx")).toMatch(new RegExp(`<${resumo} `));
  });

  it("a montagem (o que foi TIRADO) ganha bloco proprio, nao some no meio da observacao", () => {
    const r = ler("src/components/kds/ResumoDoPedido.tsx");
    expect(r).toMatch(/lerMontagemMarmita/);
    expect(r).toMatch(/Montagem/);
    expect(r).toMatch(/Observa/);
  });

  /**
   * O FURO QUE ISTO FECHA: com um botao de avancar em cada tela, bastaria esquecer a regra
   * numa delas para existir um caminho de UM toque ate o WhatsApp do cliente — e seria
   * justamente o caminho novo, menos testado. O botao e um so.
   */
  it("existe UM botao de avancar, e os dois toques moram dentro dele", () => {
    const btn = ler("src/components/kds/BotaoDeAvancar.tsx");
    expect(btn).toMatch(/const ehPronto =/);
    expect(btn).toMatch(/Confirmar pronto\?/);
    for (const f of ["src/components/kds/KdsBoard.tsx", "src/components/kds/DetalheDoPedido.tsx"]) {
      expect(ler(f), `${f} deve usar o botao compartilhado`).toMatch(/<BotaoDeAvancar/);
      expect(ler(f), `${f} nao pode ter copia da confirmacao`).not.toMatch(/setConfirmando/);
    }
  });

  it("o detalhe e sobreposicao, nao rota — o tablet em tela cheia nao pode ficar preso", () => {
    const d = ler("src/components/kds/DetalheDoPedido.tsx");
    expect(d).toMatch(/fixed inset-0/);
    expect(d).toMatch(/aria-modal="true"/);
    expect(d).toMatch(/Fechar/);
    expect(d).not.toMatch(/useRouter|next\/link/);
  });

  it("o detalhe acompanha o polling em vez de congelar no passado", () => {
    const b = ler("src/components/kds/KdsBoard.tsx");
    expect(b).toMatch(/orders\.find\(\(o\) => o\.id === abertoId\)/);
  });

  it("tocar no botao nao abre o detalhe junto", () => {
    expect(ler("src/components/kds/BotaoDeAvancar.tsx")).toMatch(/stopPropagation/);
    expect(ler("src/components/kds/KdsBoard.tsx")).toMatch(/e\.stopPropagation\(\); onUndo/);
  });
});

/**
 * INCIDENTE 04/10 — deploy com a tela aberta. O painel precisa perceber sozinho que a versao
 * mudou, porque tablet de parede nunca e fechado e ninguem recarrega o que esta funcionando
 * ate parar de funcionar.
 */
describe("deploy com a tela aberta nao pode quebrar a cozinha", () => {
  const ler = (p: string) => fs.readFileSync(path.join(RAIZ, p), "utf8");

  it("o servidor informa qual versao esta servindo", () => {
    expect(ler("src/app/api/admin/kds/route.ts")).toMatch(/build: process\.env\.GIT_COMMIT/);
    // ...e so chega ao runtime se o Dockerfile exportar como ENV, nao so como LABEL.
    expect(ler("Dockerfile")).toMatch(/ENV GIT_COMMIT=/);
  });

  it("o painel compara a versao a cada ciclo e se recarrega quando ela muda", () => {
    const b = ler("src/components/kds/KdsBoard.tsx");
    expect(b).toMatch(/buildRef/);
    expect(b).toMatch(/buildRef\.current !== json\.build/);
    expect(b).toMatch(/window\.location\.reload\(\)/);
  });

  it("toda acao do painel passa pela guarda que impede a tela de morrer", () => {
    const b = ler("src/components/kds/KdsBoard.tsx");
    // Nenhuma chamada direta de action fora do `executar` — era isso que derrubava a pagina.
    expect(b).toMatch(/executar\(\(\) =>/);
    expect(b).not.toMatch(/await setSaleProgressAction/);
    expect(b).not.toMatch(/await advanceOperationalOrderAction/);
  });
});

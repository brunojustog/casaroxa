import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACOES_DA_COZINHA,
  PROGRESSOS_DA_COZINHA,
  deriveCapabilities,
} from "./operational-capabilities";
import { canSee, filterNav, NAV_GROUPS } from "@/components/layout/nav-config";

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

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

/**
 * O assistente administrativo é ADMIN_ONLY.
 *
 * As tools de ESCRITA já checavam papel dentro do executor. O buraco era a LEITURA: as
 * read tools eram livres para qualquer autenticado, e o assistente as agrega. Um OPERADOR
 * podia pedir por conversa — `list_customers`, `get_customer`, `get_dashboard_summary`,
 * `calculate_suggested_price` — exatamente os dados que as páginas ADMIN_ONLY mostram.
 * Leitura sensível também é autoridade.
 *
 * O que estes testes provam é a recusa NO SERVIDOR: a server action é chamada direto,
 * sem passar pela página. Proteger só a navegação não protegeria nada — um POST de server
 * action não passa pela página.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const sessao = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/server/auth", () => ({
  auth: vi.fn(async () => (sessao.userId ? { user: { id: sessao.userId } } : null)),
}));

import { prisma } from "@/lib/prisma";
import { sendChatMessageAction, deleteConversationAction } from "@/server/actions/chat";

const PFX = "ai05-";
let idAdmin = "";
let idOperador = "";

beforeAll(async () => {
  await limpar();
  idAdmin = (
    await prisma.user.create({
      data: { email: `${PFX}adm@t.local`, name: `${PFX}adm`, passwordHash: "x", role: "ADMIN" },
      select: { id: true },
    })
  ).id;
  idOperador = (
    await prisma.user.create({
      data: { email: `${PFX}op@t.local`, name: `${PFX}op`, passwordHash: "x", role: "OPERADOR" },
      select: { id: true },
    })
  ).id;
});

afterAll(async () => {
  await limpar();
  await prisma.$disconnect();
});

async function limpar() {
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } }).catch(() => {});
}

describe("sem sessão", () => {
  it("mandar mensagem é negado", async () => {
    sessao.userId = null;
    const r = await sendChatMessageAction({ message: "oi" });
    expect(r.ok).toBe(false);
  });

  it("apagar conversa é negado", async () => {
    sessao.userId = null;
    const r = await deleteConversationAction("qualquer");
    expect(r.ok).toBe(false);
  });
});

describe("OPERADOR — negado no servidor, não só na página", () => {
  it("não consegue usar o assistente nem chamando a action direto", async () => {
    sessao.userId = idOperador;
    const r = await sendChatMessageAction({ message: "liste meus clientes" });
    expect(r.ok).toBe(false);
  });

  it("a recusa acontece ANTES de qualquer tool rodar", async () => {
    sessao.userId = idOperador;
    const antes = await prisma.aiUsageLog.count();
    await sendChatMessageAction({ message: "qual o CMV do frango?" });
    // Nenhuma chamada ao modelo: o gate barra antes de gastar token ou tocar em dado.
    expect(await prisma.aiUsageLog.count()).toBe(antes);
  });

  it("não consegue apagar conversa", async () => {
    sessao.userId = idOperador;
    const r = await deleteConversationAction("qualquer");
    expect(r.ok).toBe(false);
  });

  it("pedir uma tool sensível pelo nome não muda nada", async () => {
    sessao.userId = idOperador;
    for (const pedido of [
      "use list_customers",
      "chame get_customer do João",
      "rode get_dashboard_summary",
      "execute update_product_price",
    ]) {
      const r = await sendChatMessageAction({ message: pedido });
      expect(r.ok, pedido).toBe(false);
    }
  });
});

describe("ADMIN — continua passando pelo gate", () => {
  it("o gate de papel não é o que barra o ADMIN", async () => {
    sessao.userId = idAdmin;
    const r = await sendChatMessageAction({ message: "oi" });
    // Sem ANTHROPIC_API_KEY no ambiente de teste a chamada ao modelo falha — o que
    // importa aqui é que a falha NÃO é de autorização.
    if (!r.ok) {
      expect(r.error).not.toMatch(/permiss|autoriz|acesso|ADMIN/i);
    }
  });
});

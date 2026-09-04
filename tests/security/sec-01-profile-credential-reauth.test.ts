/**
 * SEC-01 — Alteração sensível de credenciais (e-mail / senha) do PRÓPRIO usuário
 * exige prova da senha ATUAL no momento da mutação.
 *
 * Superfícies:
 *  - `user.service.ts` `updateOwnProfile` (alvo registrado do finding; sem caller hoje);
 *  - `actions/users.ts` `updateUserAction` quando `actor.id === id` (único caminho
 *    REAL de auto-edição: ADMIN em /usuarios/[id]).
 *
 * Antes (característica): ambos trocam e-mail/senha só com a sessão. Depois:
 *  - mudança sensível sem `currentPassword` → falha;
 *  - `currentPassword` errada/vazia → falha, ZERO mutação parcial;
 *  - correta → permitido (unicidade de e-mail, min 8, bcrypt preservados);
 *  - verificação contra o usuário AUTENTICADO do banco (hash atual), nunca contra
 *    o e-mail/userId do payload;
 *  - tentativas limitadas (reuso do RateLimitHit), sem oracle de hash/algoritmo;
 *  - admin editando OUTRO usuário: operação semântica distinta, sem senha do alvo.
 *
 * Também caracteriza (sem corrigir) o comportamento do JWT após a troca (§16/§17 do GO).
 * Banco real de staging (5544). NUNCA produção.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const ses = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/server/auth", () => ({
  auth: async () => (ses.userId ? { user: { id: ses.userId } } : null),
  signOut: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { updateOwnProfile } from "@/server/services/user.service";
import { updateUserAction } from "@/server/actions/users";
import { requireAuth } from "@/server/auth-helpers";
import { encode, decode } from "next-auth/jwt";

const PFX = "sec01-";
const P1 = "senha-atual-123";
const P2 = "senha-nova-456";
const P3 = "senha-outra-789";
const SECRET = "sec01-test-secret-not-prod";
const SALT = "authjs.session-token";

let selfId = "";
let otherId = "";
let operId = "";
const selfEmail = `${PFX}self@staging.local`;
const otherEmail = `${PFX}other@staging.local`;
const operEmail = `${PFX}oper@staging.local`;

function as(id: string | null) {
  ses.userId = id;
}
async function snap(id: string) {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id },
    select: { email: true, passwordHash: true, role: true, active: true, name: true },
  });
  return u;
}
async function clearHits() {
  await prisma.rateLimitHit.deleteMany({ where: { scope: "current-password" } });
}

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } });
  await clearHits();
  const hash = await bcrypt.hash(P1, 8);
  selfId = (
    await prisma.user.create({
      data: { name: `${PFX}self`, email: selfEmail, passwordHash: hash, role: "ADMIN" },
      select: { id: true },
    })
  ).id;
  otherId = (
    await prisma.user.create({
      data: { name: `${PFX}other`, email: otherEmail, passwordHash: hash, role: "OPERADOR" },
      select: { id: true },
    })
  ).id;
  operId = (
    await prisma.user.create({
      data: { name: `${PFX}oper`, email: operEmail, passwordHash: hash, role: "OPERADOR" },
      select: { id: true },
    })
  ).id;
});

beforeEach(async () => {
  // Estado canônico do usuário-alvo antes de cada cenário.
  await prisma.user.update({
    where: { id: selfId },
    data: { email: selfEmail, passwordHash: await bcrypt.hash(P1, 8), role: "ADMIN", active: true, name: `${PFX}self` },
  });
  await clearHits();
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { startsWith: PFX } } });
  await clearHits();
  await prisma.$disconnect();
});

describe("SEC-01 · updateOwnProfile (service)", () => {
  it("R1 · trocar e-mail SEM senha atual → falha, e-mail inalterado", async () => {
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: `${PFX}new@staging.local`, password: null }),
    ).rejects.toThrow();
    expect((await snap(selfId)).email).toBe(selfEmail);
  });

  it("R2 · trocar senha SEM senha atual → falha, hash inalterado", async () => {
    const before = (await snap(selfId)).passwordHash;
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2 }),
    ).rejects.toThrow();
    expect((await snap(selfId)).passwordHash).toBe(before);
  });

  it("R3 · senha atual ERRADA → 'A senha atual está incorreta.' e zero mutação (email/hash/role)", async () => {
    const before = await snap(selfId);
    await expect(
      updateOwnProfile(selfId, {
        name: "nome-novo",
        email: `${PFX}new@staging.local`,
        password: P2,
        currentPassword: "errada-xyz",
      }),
    ).rejects.toThrow(/senha atual está incorreta/i);
    const after = await snap(selfId);
    expect(after.email).toBe(before.email);
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.role).toBe(before.role);
    expect(after.name).toBe(before.name); // nem o campo não-sensível muda (sem mutação parcial)
  });

  it("R4 · string vazia NÃO vale como confirmação", async () => {
    const before = await snap(selfId);
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: "" }),
    ).rejects.toThrow();
    expect((await snap(selfId)).passwordHash).toBe(before.passwordHash);
  });

  it("R5 · senha atual correta → e-mail e senha trocam; bcrypt válido; SAFE_SELECT sem hash", async () => {
    const res = await updateOwnProfile(selfId, {
      name: `${PFX}self`,
      email: `${PFX}new@staging.local`,
      password: P2,
      currentPassword: P1,
    });
    expect(res.email).toBe(`${PFX}new@staging.local`);
    expect((res as Record<string, unknown>).passwordHash).toBeUndefined();
    const after = await snap(selfId);
    expect(after.passwordHash.startsWith("$2")).toBe(true);
    expect(await bcrypt.compare(P2, after.passwordHash)).toBe(true);
    expect(await bcrypt.compare(P1, after.passwordHash)).toBe(false);
  });

  it("R6 · e-mail + senha no mesmo submit: confirma com a senha ATUAL, não com a nova", async () => {
    await expect(
      updateOwnProfile(selfId, {
        name: `${PFX}self`,
        email: `${PFX}new2@staging.local`,
        password: P2,
        currentPassword: P2, // a nova — inválida como prova
      }),
    ).rejects.toThrow(/incorreta/i);
    const mid = await snap(selfId);
    expect(mid.email).toBe(selfEmail);
    expect(await bcrypt.compare(P1, mid.passwordHash)).toBe(true);

    await updateOwnProfile(selfId, {
      name: `${PFX}self`,
      email: `${PFX}new2@staging.local`,
      password: P2,
      currentPassword: P1,
    });
    const after = await snap(selfId);
    expect(after.email).toBe(`${PFX}new2@staging.local`);
    expect(await bcrypt.compare(P2, after.passwordHash)).toBe(true);
  });

  it("R7 · campo NÃO sensível (nome) sem senha atual → permitido, sem fricção", async () => {
    const before = await snap(selfId);
    const res = await updateOwnProfile(selfId, { name: "Nome Novo", email: selfEmail, password: null });
    expect(res.name).toBe("Nome Novo");
    const after = await snap(selfId);
    expect(after.email).toBe(before.email);
    expect(after.passwordHash).toBe(before.passwordHash);
  });

  it("R8 · unicidade de e-mail continua valendo mesmo com senha correta", async () => {
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: otherEmail, password: null, currentPassword: P1 }),
    ).rejects.toThrow(/Já existe/);
    expect((await snap(selfId)).email).toBe(selfEmail);
  });

  it("R9 · formulário obsoleto: após trocar P1→P2, submit com P1 falha e NÃO reverte a credencial", async () => {
    await updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: P1 });
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P3, currentPassword: P1 }),
    ).rejects.toThrow(/incorreta/i);
    expect(await bcrypt.compare(P2, (await snap(selfId)).passwordHash)).toBe(true);
  });

  it("R10 · duas alterações sensíveis SIMULTÂNEAS com a mesma senha atual → exatamente 1 vence", async () => {
    const results = await Promise.allSettled([
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: P1 }),
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P3, currentPassword: P1 }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled").length;
    expect(ok).toBe(1);
    const hash = (await snap(selfId)).passwordHash;
    const isP2 = await bcrypt.compare(P2, hash);
    const isP3 = await bcrypt.compare(P3, hash);
    expect(isP2 !== isP3).toBe(true); // uma das duas, nunca P1
    expect(await bcrypt.compare(P1, hash)).toBe(false);
  });

  it("R11 · brute-force da senha atual: após o limite, até a senha CORRETA é recusada; sucesso zera o contador", async () => {
    const LIMIT = 5;
    for (let i = 0; i < LIMIT; i++) {
      await expect(
        updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: `errada-${i}` }),
      ).rejects.toThrow(/incorreta/i);
    }
    await expect(
      updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: P1 }),
    ).rejects.toThrow(/Muitas tentativas/i);
    expect(await bcrypt.compare(P1, (await snap(selfId)).passwordHash)).toBe(true);

    await clearHits();
    await updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: P1 });
    expect(await prisma.rateLimitHit.count({ where: { scope: "current-password", key: selfId } })).toBe(0);
  });

  it("R12 · mensagens de erro nunca carregam senha/hash", async () => {
    const before = await snap(selfId);
    let msg = "";
    try {
      await updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: "vazou-isto" });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toContain("vazou-isto");
    expect(msg).not.toContain(P2);
    expect(msg).not.toContain(before.passwordHash);
    expect(msg).not.toMatch(/bcrypt|\$2a\$|hash/i);
  });
});

describe("SEC-01 · updateUserAction (caminho real: ADMIN editando a si mesmo)", () => {
  it("A1 · self: trocar e-mail sem senha atual → ok:false, e-mail inalterado", async () => {
    as(selfId);
    const res = await updateUserAction(selfId, {
      name: `${PFX}self`, email: `${PFX}a1@staging.local`, role: "ADMIN", active: true, password: "",
    });
    expect(res.ok).toBe(false);
    expect((await snap(selfId)).email).toBe(selfEmail);
  });

  it("A2 · self: trocar senha sem senha atual → ok:false; com senha atual errada → ok:false; correta → ok:true", async () => {
    as(selfId);
    const before = (await snap(selfId)).passwordHash;
    let res = await updateUserAction(selfId, {
      name: `${PFX}self`, email: selfEmail, role: "ADMIN", active: true, password: P2,
    });
    expect(res.ok).toBe(false);
    expect((await snap(selfId)).passwordHash).toBe(before);

    res = await updateUserAction(selfId, {
      name: `${PFX}self`, email: selfEmail, role: "ADMIN", active: true, password: P2, currentPassword: "errada",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/senha atual está incorreta/i);
    expect((await snap(selfId)).passwordHash).toBe(before);

    res = await updateUserAction(selfId, {
      name: `${PFX}self`, email: selfEmail, role: "ADMIN", active: true, password: P2, currentPassword: P1,
    });
    expect(res.ok).toBe(true);
    expect(await bcrypt.compare(P2, (await snap(selfId)).passwordHash)).toBe(true);
  });

  it("A3 · self: só nome (sem mudança sensível) → ok sem senha atual", async () => {
    as(selfId);
    const res = await updateUserAction(selfId, {
      name: "Self Renomeado", email: selfEmail, role: "ADMIN", active: true, password: "",
    });
    expect(res.ok).toBe(true);
    expect((await snap(selfId)).name).toBe("Self Renomeado");
  });

  it("A4 · ADMIN editando OUTRO usuário (reset administrativo) → sem senha atual do alvo (operação distinta, preservada)", async () => {
    as(selfId);
    const res = await updateUserAction(otherId, {
      name: `${PFX}other`, email: otherEmail, role: "OPERADOR", active: true, password: P3,
    });
    expect(res.ok).toBe(true);
    expect(await bcrypt.compare(P3, (await snap(otherId)).passwordHash)).toBe(true);
    await prisma.user.update({ where: { id: otherId }, data: { passwordHash: await bcrypt.hash(P1, 8) } });
  });

  it("A5 · RBAC: OPERADOR não edita ninguém (nem a si, nem userId forjado); não autenticado negado", async () => {
    as(operId);
    const selfTry = await updateUserAction(operId, {
      name: `${PFX}oper`, email: operEmail, role: "OPERADOR", active: true, password: P2, currentPassword: P1,
    });
    expect(selfTry.ok).toBe(false);
    const crafted = await updateUserAction(selfId, {
      name: `${PFX}self`, email: `${PFX}hijack@staging.local`, role: "ADMIN", active: true, password: P2, currentPassword: P1,
    });
    expect(crafted.ok).toBe(false);
    as(null);
    const anon = await updateUserAction(selfId, {
      name: `${PFX}self`, email: `${PFX}anon@staging.local`, role: "ADMIN", active: true, password: "", currentPassword: P1,
    });
    expect(anon.ok).toBe(false);
    const s = await snap(selfId);
    expect(s.email).toBe(selfEmail);
    expect(await bcrypt.compare(P1, s.passwordHash)).toBe(true);
    expect(await bcrypt.compare(P1, (await snap(operId)).passwordHash)).toBe(true);
  });

  it("A6 · self não altera role/active nem com senha atual correta (trava existente preservada)", async () => {
    as(selfId);
    const r1 = await updateUserAction(selfId, {
      name: `${PFX}self`, email: selfEmail, role: "OPERADOR", active: true, password: "", currentPassword: P1,
    });
    expect(r1.ok).toBe(false);
    const r2 = await updateUserAction(selfId, {
      name: `${PFX}self`, email: selfEmail, role: "ADMIN", active: false, password: "", currentPassword: P1,
    });
    expect(r2.ok).toBe(false);
    const s = await snap(selfId);
    expect(s.role).toBe("ADMIN");
    expect(s.active).toBe(true);
  });
});

describe("SEC-01 · caracterização do JWT após troca de credencial (não corrigido neste slice)", () => {
  it("J1 · senha trocada → sessão/JWT anterior continua válida (requireAuth aceita; decode aceita)", async () => {
    const tokenA = await encode({ token: { id: selfId, role: "ADMIN", email: selfEmail }, secret: SECRET, salt: SALT });
    await updateOwnProfile(selfId, { name: `${PFX}self`, email: selfEmail, password: P2, currentPassword: P1 });
    as(selfId);
    const u = await requireAuth(); // simula o JWT A ainda no cookie
    expect(u.id).toBe(selfId);
    const decoded = await decode({ token: tokenA, secret: SECRET, salt: SALT });
    expect(decoded?.id).toBe(selfId);
    // → old session remains valid = YES (finding separado; requer versionamento/schema, fora deste GO)
  });

  it("J2 · e-mail trocado → token carrega e-mail antigo; autorização é por userId e devolve o e-mail ATUAL do banco", async () => {
    const tokenA = await encode({ token: { id: selfId, role: "ADMIN", email: selfEmail }, secret: SECRET, salt: SALT });
    await updateOwnProfile(selfId, { name: `${PFX}self`, email: `${PFX}j2@staging.local`, password: null, currentPassword: P1 });
    const decoded = await decode({ token: tokenA, secret: SECRET, salt: SALT });
    expect(decoded?.email).toBe(selfEmail); // stale (só exibição)
    as(selfId);
    const u = await requireAuth();
    expect(u.email).toBe(`${PFX}j2@staging.local`); // DB-current
  });
});

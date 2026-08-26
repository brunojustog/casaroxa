/**
 * AUTH-01 — Login com anti-abuso persistente (rate-limit por IP+email).
 *
 * Superfície central: src/server/auth-credentials.ts (`verifyLoginCredentials`,
 * usado pelo provider Credentials de src/server/auth.ts). Antes: nenhum limite
 * de tentativas → brute force/credential stuffing ilimitado no painel admin.
 * Depois: janela deslizante persistente (Postgres, tabela RateLimitHit) por
 * IP+email; estouro → RateLimitError. A chave é IP+email (não a conta) → um
 * atacante NÃO tranca o login do usuário legítimo a partir de outro IP.
 *
 * Banco real de staging (5544). NUNCA produção.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  verifyLoginCredentials,
  RateLimitError,
} from "@/server/auth-credentials";

const PREFIX = "auth01-";
const EMAIL = `${PREFIX}brute@staging.local`;
const RIGHT = "senha-correta-123";
const ATTACKER_IP = "203.0.113.10";
const VICTIM_IP = "198.51.100.20";
const LIMIT = 8;

async function cleanup() {
  await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
  await prisma.rateLimitHit.deleteMany({
    where: { scope: "login", key: { contains: EMAIL } },
  });
}

describe("AUTH-01 · login com rate-limit por IP+email", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.user.create({
      data: {
        name: "auth01-Brute",
        email: EMAIL,
        passwordHash: await bcrypt.hash(RIGHT, 8),
        role: "ADMIN",
        active: true,
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("bloqueia (RateLimitError) após o limite de tentativas do mesmo IP+email", async () => {
    await prisma.rateLimitHit.deleteMany({
      where: { scope: "login", key: { contains: EMAIL } },
    });

    let processed = 0;
    let blocked = 0;
    for (let i = 0; i < LIMIT + 3; i++) {
      try {
        // senha errada — mesmo IP+email
        const r = await verifyLoginCredentials(
          { email: EMAIL, password: "senha-errada" },
          ATTACKER_IP,
        );
        // não estourou o limite → processou (retornou null por senha errada)
        expect(r).toBeNull();
        processed++;
      } catch (e) {
        expect(e).toBeInstanceOf(RateLimitError);
        blocked++;
      }
    }
    // Só até o limite é processado; o excesso é bloqueado.
    expect(processed).toBe(LIMIT);
    expect(blocked).toBe(3);
  });

  it("NÃO faz DoS ao usuário legítimo: outro IP com senha certa passa", async () => {
    await prisma.rateLimitHit.deleteMany({
      where: { scope: "login", key: { contains: EMAIL } },
    });
    // Atacante inunda a partir do IP dele:
    for (let i = 0; i < LIMIT + 2; i++) {
      try {
        await verifyLoginCredentials(
          { email: EMAIL, password: "x" },
          ATTACKER_IP,
        );
      } catch {
        /* esperado: bloqueia o IP do atacante */
      }
    }
    // Usuário legítimo, de OUTRO IP, com a senha certa → passa (não foi trancado).
    const user = await verifyLoginCredentials(
      { email: EMAIL, password: RIGHT },
      VICTIM_IP,
    );
    expect(user).not.toBeNull();
    expect(user?.email).toBe(EMAIL);
  });

  it("login válido dentro do limite passa e zera o contador", async () => {
    await prisma.rateLimitHit.deleteMany({
      where: { scope: "login", key: { contains: EMAIL } },
    });
    const user = await verifyLoginCredentials(
      { email: EMAIL, password: RIGHT },
      "192.0.2.55",
    );
    expect(user?.email).toBe(EMAIL);
    // sucesso limpou as tentativas dessa chave
    const left = await prisma.rateLimitHit.count({
      where: { scope: "login", key: { contains: "192.0.2.55" } },
    });
    expect(left).toBe(0);
  });
});

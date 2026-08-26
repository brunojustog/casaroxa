import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, clearRateLimit } from "./services/rate-limit.service";

/** Lançado quando o IP+email estourou o limite de tentativas de login. */
export class RateLimitError extends Error {
  retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// AUTH-01: limite por IP+email (não por conta) → um atacante não tranca o login
// do usuário legítimo a partir de OUTRO IP. Janela de 15 min.
const LOGIN_LIMIT = 8;
const LOGIN_WINDOW_SECONDS = 15 * 60;

export type VerifiedUser = {
  id: string;
  email: string;
  name: string;
  role: import("@prisma/client").UserRole;
};

/**
 * Verifica credenciais de login com anti-abuso persistente por IP+email.
 * - estourou o limite → lança `RateLimitError`;
 * - credenciais inválidas/usuário inativo → retorna `null`;
 * - sucesso → limpa o contador e retorna o usuário.
 * Comparação bcrypt sempre executa (hash dummy quando o usuário não existe) para
 * não vazar existência de conta por timing.
 */
export async function verifyLoginCredentials(
  raw: unknown,
  ip: string,
): Promise<VerifiedUser | null> {
  const parsed = credentialsSchema.safeParse(raw);
  if (!parsed.success) return null;

  const key = `${ip}|${normalizeEmail(parsed.data.email)}`;
  const rl = await checkRateLimit({
    scope: "login",
    key,
    limit: LOGIN_LIMIT,
    windowSeconds: LOGIN_WINDOW_SECONDS,
  });
  if (!rl.allowed) {
    throw new RateLimitError(
      "Muitas tentativas de login. Tente novamente em alguns minutos.",
      rl.retryAfterSeconds,
    );
  }

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
  });
  const hash =
    user?.passwordHash ??
    "$2a$10$abcdefghijklmnopqrstuv0123456789012345678901234567890";
  const valid = await bcrypt.compare(parsed.data.password, hash);

  if (!user || !user.active || !valid) return null;

  // Sucesso legítimo → zera o contador (não penaliza próximos logins do usuário).
  await clearRateLimit("login", key);
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

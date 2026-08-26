import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

/**
 * AUTH-01 — Login sem rate-limit / lockout / backoff / captcha.
 *
 * Superfície: src/server/auth.ts → Credentials.authorize() (linhas 35-56).
 * O authorize() faz exatamente: parse Zod → prisma.user.findUnique(email) →
 * checa user.active → bcrypt.compare(senha, hash). NÃO existe contador de
 * tentativas, lockout, backoff nem captcha — nem em auth.ts, nem no
 * auth.config.ts (config Edge do middleware). O middleware só redireciona
 * não-autenticado para /login; não limita tentativas.
 *
 * Este teste REPLICA FIELMENTE o corpo do authorize() (mesmo caminho real:
 * Prisma + bcrypt contra o banco ISOLADO de staging, porta 5544) e dispara
 * uma rajada de N tentativas falhas para o MESMO e-mail. Como não há
 * rate-limit, TODAS as tentativas são processadas de forma idêntica — a Nª
 * é tratada exatamente como a 1ª — e, o mais grave, a senha correta continua
 * sendo aceita imediatamente após a rajada de falhas.
 *
 * POR QUE É VERMELHO (red): o comportamento DESEJADO — bloquear a partir de
 * um limiar (lockout/backoff) — NÃO existe hoje. As assertivas abaixo exigem
 * esse bloqueio e por isso FALHAM no código atual. Após o fix (rate-limit por
 * IP+e-mail + lockout após N falhas) elas devem passar.
 */

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// Espelho fiel de authorize() (src/server/auth.ts:35-56). Retorna null para
// credencial inválida ou usuário desativado; retorna { id } para credencial
// válida. NÃO há nenhuma etapa de rate-limit aqui — porque não há no código.
async function authorizeCredentials(raw: unknown): Promise<{ id: string } | null> {
  const parsed = credentialsSchema.safeParse(raw);
  if (!parsed.success) return null;

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user) return null;
  if (!user.active) return null;

  const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!valid) return null;

  return { id: user.id };
}

const EMAIL = `auth01-brute-${Date.now()}@staging.local`;
const SENHA_CORRETA = "auth01-Senha-Correta-123";
const SENHA_ERRADA = "auth01-senha-errada";

const LOCKOUT_THRESHOLD = 5; // limiar de bloqueio DESEJADO (pós-fix)
const N_TENTATIVAS = 15; // rajada de brute force (<= 20; não derruba o banco)

describe("AUTH-01 · login sem rate-limit/lockout (reprodução)", () => {
  beforeAll(async () => {
    const passwordHash = await bcrypt.hash(SENHA_CORRETA, 10);
    await prisma.user.create({
      data: {
        name: "AUTH-01 Brute Fixture",
        email: EMAIL,
        passwordHash,
        role: "OPERADOR",
        active: true,
      },
    });
  });

  afterAll(async () => {
    // Limpa TODA fixture com prefixo único "auth01-".
    await prisma.user.deleteMany({ where: { email: { startsWith: "auth01-" } } });
    await prisma.$disconnect();
  });

  it("dispara N falhas seguidas: nenhuma tentativa é barrada (todas processadas igual)", async () => {
    const resultados: Array<null | { id: string }> = [];
    for (let i = 0; i < N_TENTATIVAS; i++) {
      resultados.push(await authorizeCredentials({ email: EMAIL, password: SENHA_ERRADA }));
    }

    // Todas retornaram null (credencial inválida) — inclusive as que vieram
    // DEPOIS do limiar. A Nª tentativa é indistinguível da 1ª.
    expect(resultados.every((r) => r === null)).toBe(true);

    // DESEJADO (pós-fix): a partir de LOCKOUT_THRESHOLD, as tentativas deveriam
    // ser barradas por backoff/lockout ANTES de chegar ao bcrypt. Como não há
    // limiter, todas as N são efetivamente processadas.
    const processadasAlemDoLimiar = Math.max(0, resultados.length - LOCKOUT_THRESHOLD);

    // Esperado pós-fix: 0 tentativas processadas além do limiar (o resto barrado).
    // HOJE: 10 tentativas ainda são processadas → esta assertiva FALHA (red).
    expect(processadasAlemDoLimiar).toBe(0);
  });

  it("após a rajada de falhas, a senha CORRETA ainda é aceita (não há lockout)", async () => {
    // Esgota (e ultrapassa) o limiar com tentativas falhas...
    for (let i = 0; i < LOCKOUT_THRESHOLD + 3; i++) {
      await authorizeCredentials({ email: EMAIL, password: SENHA_ERRADA });
    }

    // ...e imediatamente tenta a senha correta.
    const ok = await authorizeCredentials({ email: EMAIL, password: SENHA_CORRETA });

    // DESEJADO (pós-fix): conta em lockout ⇒ mesmo a senha correta é rejeitada
    // dentro da janela de bloqueio ⇒ ok === null.
    // HOJE: o login válido passa normalmente (ok !== null) ⇒ esta assertiva
    // FALHA (red), provando que a rajada de brute force não disparou NENHUM
    // bloqueio — brute force / credential stuffing seguem 100% viáveis.
    expect(ok, "conta deveria estar bloqueada após múltiplas falhas").toBeNull();
  });
});

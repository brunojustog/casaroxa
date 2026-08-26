import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { UserRole } from "@prisma/client";
import { authConfig } from "./auth.config";
import { verifyLoginCredentials, RateLimitError } from "./auth-credentials";
import { ipFromRequest } from "./services/rate-limit.service";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: UserRole;
    } & DefaultSession["user"];
  }
  interface User {
    role?: UserRole;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Credenciais",
      credentials: {
        email: { label: "E-mail", type: "email" },
        password: { label: "Senha", type: "password" },
      },
      async authorize(raw, request) {
        // AUTH-01: anti-abuso por IP+email no serviço testável.
        const ip =
          request instanceof Request ? ipFromRequest(request) : "unknown";
        try {
          return await verifyLoginCredentials(raw, ip);
        } catch (e) {
          // Estouro de rate-limit → falha de login (null); Auth.js não vaza o motivo.
          if (e instanceof RateLimitError) return null;
          throw e;
        }
      },
    }),
  ],
});

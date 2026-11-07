import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/server/auth.config";
import { TELAS_DO_CATALOGO, TELAS_DO_CATALOGO_SO_ADMIN } from "@/domain/papeis-do-catalogo";

// Usa apenas a config Edge-safe (sem Prisma/bcrypt) para o middleware.
const { auth } = NextAuth(authConfig);

/**
 * Rotas públicas (não exigem login).
 * Tudo o mais é protegido — usuário sem sessão é redirecionado para /login.
 */
const PUBLIC_PREFIXES = [
  "/login",
  "/api/auth",
  "/api/public",
  "/api/cron",
  "/cardapio",
  "/emporio",
  "/checkout",
  "/pedido",
  "/sorteio",
  "/campanha",
  "/pre-venda",
  "/encomenda",
  "/avaliacao",
  "/meus-pedidos",
  "/politica-de-devolucao",
  "/menu",
  // Página do grupo de sorteios/promoções: destino da campanha no Meta. Pública (sem
  // login) e pertence ao SITE, então é servida no domínio público como as demais.
  "/grupo",
  "/_next",
];

const PUBLIC_EXACT = new Set([
  "/",
  "/favicon.ico",
  "/logo.png",
  "/logo.jpg",
  "/logo.webp",
  "/logo.svg",
  "/robots.txt",
  "/sitemap.xml",
  // PWA (app instalável do site público)
  "/sw.js",
  "/manifest.webmanifest",
  // PWA do painel de parede da cozinha. PRECISA ser público: o navegador busca o
  // manifest SEM cookie, então um manifest atrás do login simplesmente não é lido e o
  // app nunca aparece como instalável — o tablet ficaria preso no navegador.
  // Não vaza nada: é nome, ícone e URL inicial. O painel em si segue exigindo sessão.
  "/parede.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
]);

/**
 * Rotas que pertencem ao SITE público (cardápio).
 * Acessadas em ADMIN_DOMAIN, redirecionam para PUBLIC_DOMAIN.
 */
const SITE_PREFIXES = [
  "/cardapio",
  "/emporio",
  "/checkout",
  "/pedido",
  "/sorteio",
  "/campanha",
  "/pre-venda",
  "/encomenda",
  "/avaliacao",
  "/meus-pedidos",
  "/politica-de-devolucao",
  "/api/public",
  "/menu",
  "/grupo",
];
const SITE_EXACT = new Set(["/", "/logo.png", "/logo.jpg", "/logo.webp", "/logo.svg"]);

/**
 * Rotas que pertencem ao ADMIN (login + app interno).
 * Acessadas em PUBLIC_DOMAIN, redirecionam para ADMIN_DOMAIN.
 */
const ADMIN_PREFIXES = [
  "/login",
  "/dashboard",
  "/ingredientes",
  "/produtos",
  "/fichas-tecnicas",
  "/combos",
  "/estoque",
  "/fornecedores",
  "/compras",
  "/hoje",
  "/pedidos",
  "/agenda",
  "/vendas",
  "/assistente",
  "/simulador",
  "/cenarios",
  "/custos-fixos",
  "/resultado",
  "/relatorios",
  "/configuracoes",
  "/importar",
  "/usuarios",
  "/inventarios",
  "/cupons",
  "/clientes",
  "/sorteios",
  "/pre-vendas",
  "/encomendas",
  "/viagens",
  "/producao",
  "/campanhas",
  "/notificacoes",
  "/avaliacoes",
  "/carrinhos-abandonados",
  "/aprovacoes-ia",
  "/api/auth",
  "/api/admin",
];

/**
 * Rotas permitidas pro perfil OPERADOR. Tudo o que não bater com esses
 * prefixos é restrito a ADMIN. /api/admin é liberado aqui porque cada
 * action faz seu próprio requireRole (defesa em profundidade).
 */
const OPERATOR_ALLOWED_PREFIXES = [
  "/dashboard",
  // B2/B3: superfícies unificadas de atendimento — acesso de ROTA p/ OPERADOR.
  // Autorização de AÇÃO segue nos server actions (advanceOperationalOrderAction: ADMIN+OPERADOR).
  "/hoje",
  "/pedidos",
  "/agenda",
  "/vendas",
  "/estoque",
  "/inventarios",
  "/clientes",
  "/assistente",
  // UX-RBAC-01 (doc 92): operação diária do OPERADOR. Acesso de ROTA — a autorização
  // de AÇÃO (cancelar/reverter/corrigir concluído) segue ADMIN nos server actions.
  "/pdv",
  "/caixa",
  "/cozinha",
  "/encomendas",
  // 22/10/2026: catálogo liberado para o OPERADOR (ver e editar). Os prefixos vêm do
  // domínio, junto com as exceções — menu, rota e ação consultam a MESMA decisão.
  ...TELAS_DO_CATALOGO,
  "/api/pdv", // impressão de comanda/cupom das superfícies acima (read-only)
  "/api/admin",
  "/api/auth",
  "/api/push",
  "/login",
];

/**
 * Rotas permitidas pro perfil COZINHA.
 *
 * Lista CURTA de propósito: o tablet fica ligado na bancada o dia inteiro, muitas vezes
 * destravado. Esconder item de menu não protege nada — quem digita a URL entra. Esta lista
 * é a guarda de verdade, e ela é ALLOWLIST: rota nova nasce bloqueada para a cozinha, em
 * vez de nascer liberada e esperar alguém lembrar de restringir.
 *
 * `/api/admin` entra porque cada server action faz seu próprio `requireRole` — e o de
 * avançar pedido recusa, no servidor, qualquer ação fora de produção.
 */
const KITCHEN_ALLOWED_PREFIXES = [
  "/cozinha",
  "/api/admin",
  "/api/auth",
  "/api/push",
  "/login",
];

/**
 * Match de prefixo respeitando boundary de segmento — evita `/sorteios`
 * casar com `/sorteio` (singular vs plural) e variações similares.
 * Casa se pathname === prefix OU pathname começa com prefix + "/".
 */
function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

function isSitePath(pathname: string): boolean {
  if (SITE_EXACT.has(pathname)) return true;
  return SITE_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

function isAdminPath(pathname: string): boolean {
  return ADMIN_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

/**
 * A allowlist é por PREFIXO, então liberar `/produtos` libera tudo que vem embaixo — e nem
 * tudo que vem embaixo é do operador. As exceções são checadas ANTES e vencem: assim a rota
 * BARRA (redireciona) em vez de deixar a página responder com tela de erro, que foi o que
 * aconteceu em 02/10 com `/cozinha/receitas`.
 */
function isOperatorAllowed(pathname: string): boolean {
  if (TELAS_DO_CATALOGO_SO_ADMIN.some((p) => matchesPrefix(pathname, p))) return false;
  return OPERATOR_ALLOWED_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

function isKitchenAllowed(pathname: string): boolean {
  return KITCHEN_ALLOWED_PREFIXES.some((p) => matchesPrefix(pathname, p));
}

function getHost(req: Request): string {
  return (req.headers.get("host") ?? "").toLowerCase().split(":")[0];
}

export default auth((req) => {
  const isLoggedIn = !!req.auth;
  const { pathname, search } = req.nextUrl;
  const host = getHost(req);

  const publicDomain = (process.env.PUBLIC_DOMAIN ?? "").toLowerCase();
  const adminDomain = (process.env.ADMIN_DOMAIN ?? "").toLowerCase();

  // ---------------- Host-based routing (apenas em produção) ----------------
  // Se PUBLIC_DOMAIN e ADMIN_DOMAIN estão configurados E o host atual bate
  // com um deles, aplicamos o redirecionamento cruzado.
  // Em dev (localhost) ou previews sem domínios configurados, comportamento
  // antigo: todas as rotas funcionam no mesmo host.
  if (publicDomain && adminDomain) {
    const isPublicHost =
      host === publicDomain || host === `www.${publicDomain}`;
    const isAdminHost = host === adminDomain;

    if (isPublicHost && isAdminPath(pathname)) {
      // Tentou acessar admin no domínio público → vai pro admin
      const url = new URL(`https://${adminDomain}${pathname}${search}`);
      return NextResponse.redirect(url, 308);
    }
    if (isAdminHost && isSitePath(pathname) && pathname !== "/") {
      // Tentou acessar cardápio no domínio admin → vai pro público
      // Exceção: "/" no admin redireciona para /login (abaixo).
      const url = new URL(`https://${publicDomain}${pathname}${search}`);
      return NextResponse.redirect(url, 308);
    }
    if (isAdminHost && pathname === "/") {
      // Raiz do admin → login (ou dashboard se logado)
      const dest = isLoggedIn ? "/dashboard" : "/login";
      return NextResponse.redirect(new URL(dest, req.nextUrl.origin));
    }
  }

  // ---------------- Auth check ----------------
  if (isPublicPath(pathname)) return NextResponse.next();

  if (!isLoggedIn) {
    const url = new URL("/login", req.nextUrl.origin);
    url.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(url);
  }

  // Bloqueio por role: OPERADOR só pode acessar áreas operacionais.
  // Tudo fora da whitelist redireciona pra /hoje (cockpit operacional dele — B3, doc 101).
  const role = (req.auth?.user as { role?: string } | undefined)?.role;
  if (role === "COZINHA" && !isKitchenAllowed(pathname)) {
    // Volta para a própria tela, não para /hoje: a cozinha não enxerga /hoje, e mandar
    // alguém para uma página que ele não pode abrir vira laço de redirect.
    return NextResponse.redirect(new URL("/cozinha", req.nextUrl.origin));
  }
  if (role === "OPERADOR" && !isOperatorAllowed(pathname)) {
    return NextResponse.redirect(new URL("/hoje", req.nextUrl.origin));
  }

  // Defesa em profundidade: garante noindex em qualquer resposta admin,
  // independente da página ter metadata.robots configurada.
  const res = NextResponse.next();
  if (adminDomain && host === adminDomain) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return res;
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

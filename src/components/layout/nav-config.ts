import {
  LayoutDashboard, Calculator, DollarSign, ClipboardList, CalendarDays, ChefHat,
  Package, Boxes, Warehouse, Carrot, ClipboardCheck, ShoppingCart, Truck, Bus,
  UsersRound, Star, Wallet, Activity, TrendingUp, FileBarChart2, Globe2,
  Megaphone, Smartphone, Tag, Gift, Bot, Sparkles, Settings as SettingsIcon,
  Users, Upload, FileText, ListChecks, Sun,
} from "lucide-react";
import { PAPEIS_DO_CATALOGO } from "@/domain/papeis-do-catalogo";

/**
 * Configuração DECLARATIVA da navegação (Fase A / doc 90). Única fonte de verdade —
 * desktop Sidebar e drawer mobile derivam daqui. Organização por TAREFA HUMANA,
 * não por tabela/módulo técnico. Sem lógica de domínio/service aqui.
 *
 * Papéis: replicam EXATAMENTE a visibilidade do menu anterior (Sidebar antiga) →
 * zero mudança de RBAC. A segurança real continua nas proteções de rota (redirect).
 * `feature`: item só aparece se a flag existente estiver ligada (ex.: fiscalEnabled).
 */
export type NavRole = "ADMIN" | "OPERADOR" | "COZINHA";
export type NavFeature = "fiscal";
export type NavFeatures = Record<NavFeature, boolean>;

export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Se omitido → visível para todos os papéis. */
  roles?: NavRole[];
  /** Se definido → só aparece com a feature ligada. */
  feature?: NavFeature;
};

export type NavGroup = {
  key: string;
  label: string;
  section: "primary" | "secondary";
  items: NavItem[];
};

const A: NavRole[] = ["ADMIN"]; // atalho: ADMIN-only
/** Atalho: visível também para a cozinha. */
const C: NavRole[] = ["ADMIN", "OPERADOR", "COZINHA"];

export const NAV_GROUPS: NavGroup[] = [
  {
    key: "visao-geral", label: "Visão Geral", section: "primary",
    items: [{ href: "/dashboard", label: "Visão Geral", icon: LayoutDashboard }],
  },
  {
    // B2 (doc 97): superfícies unificadas de primeira classe. Vendas/Encomendas saem
    // do primeiro nível (acessadas via Pedido → "Abrir atendimento" ou grupo secundário);
    // Pré-vendas vira link contextual ADMIN dentro da Agenda. Nada é deletado (reachable).
    key: "pedidos", label: "Pedidos & Atendimento", section: "primary",
    items: [
      { href: "/hoje", label: "Hoje", icon: Sun },
      { href: "/pdv", label: "PDV / Nova venda", icon: Calculator },
      { href: "/pedidos", label: "Pedidos", icon: ListChecks },
      { href: "/agenda", label: "Agenda", icon: CalendarDays },
    ],
  },
  {
    key: "producao", label: "Produção", section: "primary",
    items: [
      { href: "/cozinha", label: "Cozinha", icon: ChefHat, roles: C },
      { href: "/cozinha/receitas", label: "Receitas", icon: ChefHat, roles: C },
      { href: "/producao", label: "Produção", icon: ClipboardList, roles: A },
    ],
  },
  {
    key: "catalogo", label: "Catálogo", section: "primary",
    items: [
      // 22/10/2026: catálogo liberado para o OPERADOR (ver e editar). A lista de papéis
      // vem do domínio, a mesma que as ações de escrita consultam — menu e servidor não
      // podem discordar sobre quem pode o quê.
      { href: "/produtos", label: "Produtos", icon: Package, roles: PAPEIS_DO_CATALOGO },
      { href: "/combos", label: "Combos", icon: Boxes, roles: PAPEIS_DO_CATALOGO },
      { href: "/fichas-tecnicas", label: "Fichas técnicas", icon: ClipboardList, roles: PAPEIS_DO_CATALOGO },
      // Segue ADMIN: decide QUAIS produtos exigem ficha, é política e não operação.
      { href: "/produtos/exigem-receita", label: "Quem exige receita", icon: ClipboardList, roles: A },
    ],
  },
  {
    key: "estoque", label: "Estoque & Compras", section: "primary",
    items: [
      { href: "/estoque", label: "Estoque", icon: Warehouse },
      { href: "/ingredientes", label: "Ingredientes", icon: Carrot, roles: A },
      { href: "/inventarios", label: "Inventários", icon: ClipboardCheck },
      { href: "/compras", label: "Compras", icon: ShoppingCart, roles: A },
      { href: "/fornecedores", label: "Fornecedores", icon: Truck, roles: A },
      { href: "/viagens", label: "Viagens (empório)", icon: Bus, roles: A },
    ],
  },
  {
    key: "clientes", label: "Clientes", section: "primary",
    items: [
      { href: "/clientes", label: "Clientes", icon: UsersRound },
      { href: "/avaliacoes", label: "Avaliações", icon: Star, roles: A },
    ],
  },
  {
    key: "financeiro", label: "Financeiro", section: "primary",
    items: [
      { href: "/caixa", label: "Caixa", icon: Wallet },
      { href: "/resultado", label: "Resultado / DRE", icon: Activity, roles: A },
      { href: "/custos-fixos", label: "Custos fixos", icon: FileText, roles: A },
      { href: "/simulador", label: "Simulador", icon: Calculator, roles: A },
      { href: "/cenarios", label: "Cenários", icon: TrendingUp, roles: A },
    ],
  },
  {
    key: "relatorios", label: "Relatórios", section: "primary",
    items: [
      { href: "/relatorios", label: "Relatórios", icon: FileBarChart2, roles: A },
      { href: "/metricas", label: "Métricas do site", icon: Globe2, roles: A },
    ],
  },
  {
    // Telas de atendimento por tipo — acesso mantido (reachable), fora do primeiro nível.
    // Substituídas na navegação primária por Pedidos/Agenda (B2). Remoção total fica p/ B3.
    key: "atendimento-legado", label: "Vendas & Encomendas", section: "secondary",
    items: [
      { href: "/vendas", label: "Vendas", icon: DollarSign },
      { href: "/encomendas", label: "Encomendas", icon: ClipboardList },
    ],
    // Pré-vendas: acesso ADMIN contextual via /agenda ("Gerenciar pré-vendas"). Rota intacta.
  },
  {
    key: "marketing", label: "Marketing", section: "secondary",
    items: [
      { href: "/marketing", label: "Dia a dia", icon: CalendarDays, roles: A },
      { href: "/campanhas", label: "Campanhas", icon: Megaphone, roles: A },
      { href: "/notificacoes", label: "Notificações app", icon: Smartphone, roles: A },
      { href: "/cupons", label: "Cupons", icon: Tag, roles: A },
      { href: "/sorteios", label: "Sorteios", icon: Gift, roles: A },
      { href: "/carrinhos-abandonados", label: "Carrinhos perdidos", icon: ShoppingCart, roles: A },
    ],
  },
  {
    key: "ia", label: "IA", section: "secondary",
    items: [
      { href: "/atendente", label: "Atendente IA", icon: Bot, roles: A },
      { href: "/aprovacoes-ia", label: "Aprovações IA", icon: Sparkles, roles: A },
    ],
  },
  {
    key: "config", label: "Configurações", section: "secondary",
    items: [
      { href: "/configuracoes", label: "Configurações", icon: SettingsIcon, roles: A },
      { href: "/usuarios", label: "Usuários", icon: Users, roles: A },
      { href: "/importar", label: "Importar", icon: Upload, roles: A },
      // Fiscal: NO-GO enquanto dormante → só aparece se Settings.fiscalEnabled=true (gate existente).
      { href: "/fiscal", label: "Fiscal (NFC-e)", icon: FileText, roles: A, feature: "fiscal" },
    ],
  },
];

/** Rota de acesso rápido (destaque no topo da Sidebar) — PDV não pode ficar enterrado. */
export const QUICK_ACTION: NavItem = { href: "/pdv", label: "Nova venda (PDV)", icon: Calculator };

/**
 * Para onde o logo leva, e qual e o acesso rapido, POR PAPEL.
 *
 * Isto existe porque o menu e o middleware precisam contar a MESMA historia. O logo
 * sempre apontou para `/dashboard` e o acesso rapido para `/pdv` - as duas rotas que a
 * cozinha nao pode abrir. O resultado era um menu com dois botoes que devolviam a
 * cozinheira para `/cozinha`: nao e falha de seguranca (o middleware barra), e pior na
 * pratica - ela toca, nada acontece, e conclui que o tablet travou.
 *
 * Quem mexer em `KITCHEN_ALLOWED_PREFIXES` no middleware tem de mexer aqui tambem; o
 * teste `papel-cozinha` cobre justamente essa concordancia.
 */
export function homeHrefFor(role: NavRole): string {
  return role === "COZINHA" ? "/cozinha" : "/dashboard";
}

/** `null` = o papel nao tem acesso rapido (a cozinha nao abre o PDV). */
export function quickActionFor(role: NavRole): NavItem | null {
  return role === "COZINHA" ? null : QUICK_ACTION;
}

/**
 * Onde o papel CAI depois de entrar.
 *
 * Nao e o mesmo que `homeHrefFor`, e a diferenca e de proposito: o logo do OPERADOR leva
 * a `/dashboard`, que renderiza o painel dele (nao redireciona) — mas entrar no sistema
 * joga ele direto em `/hoje`, que e onde ele trabalha. Duas perguntas parecidas com
 * respostas diferentes; juntar as duas numa funcao so trocaria um bug por outro.
 *
 * O que estava errado: o login decidia com `role === "OPERADOR" ? "/hoje" : "/dashboard"`,
 * ou seja, "quem nao e operador e admin". A cozinha caia em `/dashboard` e so chegava em
 * `/cozinha` porque o middleware a devolvia — funcionava por acidente, com um salto a
 * mais e dependendo de uma rede de seguranca para acertar o basico.
 */
export function landingFor(role: NavRole): string {
  if (role === "COZINHA") return "/cozinha";
  if (role === "OPERADOR") return "/hoje";
  return "/dashboard";
}

export function canSee(role: NavRole, item: Pick<NavItem, "roles" | "feature">, features: NavFeatures): boolean {
  // COZINHA é ALLOWLIST: só vê o que cita COZINHA explicitamente.
  //
  // Para ADMIN e OPERADOR, "item sem `roles`" sempre significou "todo mundo vê" — e
  // manter essa regra para o papel novo faria cada tela futura nascer visível na
  // cozinha, por omissão de quem a escreveu. Aqui a omissão FECHA, não abre.
  if (role === "COZINHA") {
    if (!item.roles?.includes("COZINHA")) return false;
    if (item.feature && !features[item.feature]) return false;
    return true;
  }
  if (item.roles && !item.roles.includes(role)) return false;
  if (item.feature && !features[item.feature]) return false;
  return true;
}

/** Grupos visíveis para o papel+features (grupos sem itens visíveis são omitidos). Puro/testável. */
export function filterNav(role: NavRole, features: NavFeatures): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((it) => canSee(role, it, features)) }))
    .filter((g) => g.items.length > 0);
}

/** Active-state robusto: rota exata ou subrota (/[id], /novo, /editar) — sem falso positivo por prefixo. */
export function isItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + "/");
}
export function isGroupActive(pathname: string, group: NavGroup): boolean {
  return group.items.some((it) => isItemActive(pathname, it.href));
}

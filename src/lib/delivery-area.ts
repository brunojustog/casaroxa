/**
 * Área de ENTREGA (delivery) por faixa de CEP. Hoje só Jaú/SP
 * (17200-000 a 17219-999). A retirada não usa isso — é livre pra qualquer um.
 *
 * Pra atender outra cidade no futuro, basta incluir a faixa aqui
 * (ex.: Lençóis Paulista = 18680000 a 18689999).
 */
export const DELIVERY_CEP_RANGES: Array<{
  label: string;
  from: number;
  to: number;
}> = [{ label: "Jaú", from: 17200000, to: 17219999 }];

/** Rótulo curto da área atendida (pra mensagens ao cliente). */
export const DELIVERY_AREA_LABEL = "Jaú";

/** Deixa só os dígitos do CEP. */
export function normalizeCep(cep: string | null | undefined): string {
  return (cep ?? "").replace(/\D/g, "");
}

/** Formata pra 00000-000 (parcial enquanto digita). */
export function formatCep(cep: string | null | undefined): string {
  const d = normalizeCep(cep).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/** true se o CEP (8 dígitos) cai em alguma faixa atendida para entrega. */
export function isDeliverableCep(cep: string | null | undefined): boolean {
  const d = normalizeCep(cep);
  if (d.length !== 8) return false;
  const n = Number(d);
  return DELIVERY_CEP_RANGES.some((r) => n >= r.from && n <= r.to);
}

/**
 * AI-03 — parsing puro do webhook WuzAPI/FZAP (sem next/server, testável).
 * Movido de route.ts. Adiciona extração de messageId e instance para o dedup.
 */
type AnyObj = Record<string, unknown>;

function get(obj: unknown, path: string[]): unknown {
  let cur: unknown = obj;
  for (const key of path) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as AnyObj)[key];
  }
  return cur;
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export type WaReferral = {
  origin: string;
  originApp: string | null;
  originAdId: string | null;
  originAdTitle: string | null;
  originAdUrl: string | null;
  ctwaClid: string | null;
};

export type ParsedWa = {
  phone: string | null;
  text: string | null;
  displayName: string | null;
  isGroup: boolean;
  fromMe: boolean;
};

export function parseWuzapiPayload(body: unknown): ParsedWa {
  const event = (get(body, ["event"]) ?? body) as AnyObj;
  const info = (get(event, ["Info"]) ?? get(event, ["info"]) ?? {}) as AnyObj;

  const candidates = [
    str(get(info, ["SenderAlt"])),
    str(get(info, ["ChatAlt"])),
    str(get(info, ["RemoteJid"])),
    str(get(info, ["Sender"])),
    str(get(info, ["Chat"])),
    str(get(event, ["from"])),
    str(get(body as AnyObj, ["from"])),
  ].filter((v): v is string => Boolean(v));

  const phoneJid = candidates.find((j) => j.includes("@s.whatsapp.net")) ?? candidates[0] ?? null;
  const chatJid = str(get(info, ["Chat"])) ?? str(get(info, ["RemoteJid"])) ?? phoneJid;

  const isGroup = Boolean(get(info, ["IsGroup"])) || (chatJid?.includes("@g.us") ?? false);
  const fromMe = Boolean(get(info, ["IsFromMe"]) ?? get(info, ["fromMe"]));
  const phone = phoneJid ? phoneJid.split("@")[0].split(":")[0] : null;

  const message = (get(event, ["Message"]) ?? get(event, ["message"]) ?? {}) as AnyObj;
  const text =
    str(get(message, ["conversation"])) ??
    str(get(message, ["extendedTextMessage", "text"])) ??
    str(get(message, ["ephemeralMessage", "message", "conversation"])) ??
    str(get(message, ["ephemeralMessage", "message", "extendedTextMessage", "text"])) ??
    str(get(event, ["text"])) ??
    str(get(body as AnyObj, ["text"])) ??
    str(get(body as AnyObj, ["body"]));

  const displayName = str(get(info, ["PushName"])) ?? str(get(event, ["pushName"])) ?? null;
  return { phone, text, displayName, isGroup, fromMe };
}

function deepFindAdContext(node: unknown, depth = 0): AnyObj | null {
  if (!node || typeof node !== "object" || depth > 8) return null;
  const obj = node as AnyObj;
  if ("externalAdReply" in obj || "entryPointConversionSource" in obj) return obj;
  for (const key of Object.keys(obj)) {
    const found = deepFindAdContext(obj[key], depth + 1);
    if (found) return found;
  }
  return null;
}

export function extractReferral(body: unknown): WaReferral | null {
  const event = (get(body, ["event"]) ?? body) as AnyObj;
  const message = (get(event, ["Message"]) ??
    get(event, ["message"]) ??
    get(event, ["RawMessage"])) as AnyObj | undefined;
  const ctx = deepFindAdContext(message) ?? deepFindAdContext(event);
  if (!ctx) return null;

  const ear = (ctx["externalAdReply"] ?? {}) as AnyObj;
  const src = str(ctx["entryPointConversionSource"]);
  const sourceType = str(ear["sourceType"]);
  const app = str(ctx["entryPointConversionApp"]) ?? str(ear["sourceApp"]) ?? null;
  const adId = str(ear["sourceID"]) ?? str(ear["sourceId"]);
  if (!src && !sourceType && !adId) return null;

  const isAd = (src?.includes("ctwa") ?? false) || sourceType === "ad";
  const appTag = (app ?? "meta").toUpperCase().replace(/[^A-Z]/g, "");
  const origin = isAd ? `ANUNCIO_${appTag}` : "REFERRAL";
  const title = str(ear["body"])?.replace(/\s+/g, " ").slice(0, 120) ?? str(ear["title"]) ?? null;

  return {
    origin,
    originApp: app,
    originAdId: adId ?? null,
    originAdTitle: title,
    originAdUrl: str(ear["sourceURL"]) ?? str(ear["sourceUrl"]) ?? null,
    ctwaClid: str(ear["ctwaClid"]) ?? null,
  };
}

/** event.type ("Message", "ReadReceipt", ...) em minúsculas. */
export function extractEventType(body: unknown): string | null {
  const t = get(body, ["type"]);
  return typeof t === "string" ? t.toLowerCase() : null;
}

/**
 * ID único da mensagem (whatsmeow MessageInfo.ID). Fallbacks defensivos p/ o
 * fork FZAP. Retorna null quando não há um id não-vazio → o chamador coloca em
 * QUARENTENA (nunca chama a IA), o que é seguro se o campo variar de nome.
 */
export function extractMessageId(body: unknown): string | null {
  const event = (get(body, ["event"]) ?? body) as AnyObj;
  const info = (get(event, ["Info"]) ?? get(event, ["info"]) ?? {}) as AnyObj;
  return (
    str(info["ID"]) ??
    str(info["Id"]) ??
    str(info["id"]) ??
    str(info["MessageID"]) ??
    str(get(event, ["ID"])) ??
    str(get(body as AnyObj, ["id"])) ??
    null
  );
}

/**
 * AI-03 3B.1 — identidade da instância vem SOMENTE de configuração server-side
 * (`WA_INSTANCE_ID`). Casa Roxa opera 1 instância. NÃO derivamos do payload: se
 * o `instance` viesse do corpo, um atacante mudaria o campo e cada valor forjado
 * viraria uma chave (instance, messageId) "nova" → bypass da deduplicação.
 * Ignoramos o parâmetro `body` de propósito (mantido só pela assinatura estável).
 */
export function resolveInstance(): string {
  return process.env.WA_INSTANCE_ID?.trim() || "default";
}

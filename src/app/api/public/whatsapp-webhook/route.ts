/**
 * POST /api/whatsapp/webhook?token=WA_WEBHOOK_TOKEN
 *
 * Recebe eventos da wuzapi (mensagens chegando no WhatsApp da loja) e
 * aciona o atendente IA. Parser tolerante: a wuzapi muda o formato do
 * payload entre versões, então extraímos telefone/texto de vários shapes
 * conhecidos e logamos o que não reconhecemos.
 */
import { NextResponse } from "next/server";
import { handleIncomingWaMessage } from "@/server/ai/attendant.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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

/** Extrai {phone, text, displayName, isGroup, fromMe} dos formatos da wuzapi. */
function parseWuzapiPayload(body: unknown): {
  phone: string | null;
  text: string | null;
  displayName: string | null;
  isGroup: boolean;
  fromMe: boolean;
} {
  // wuzapi: { type: "Message", event: { Info: {...}, Message: {...} } }
  const event = (get(body, ["event"]) ?? body) as AnyObj;
  const info = (get(event, ["Info"]) ?? get(event, ["info"]) ?? {}) as AnyObj;

  // O WhatsApp moderno usa "@lid" (identificador anônimo) em Chat/Sender e
  // entrega o TELEFONE REAL em SenderAlt/ChatAlt ("5514...@s.whatsapp.net").
  // Preferimos sempre os campos *Alt; caímos nos clássicos quando não há LID.
  const candidates = [
    str(get(info, ["SenderAlt"])),
    str(get(info, ["ChatAlt"])),
    str(get(info, ["RemoteJid"])),
    str(get(info, ["Sender"])),
    str(get(info, ["Chat"])),
    str(get(event, ["from"])),
    str(get(body as AnyObj, ["from"])),
  ].filter((v): v is string => Boolean(v));

  const phoneJid =
    candidates.find((j) => j.includes("@s.whatsapp.net")) ?? candidates[0] ?? null;
  const chatJid = str(get(info, ["Chat"])) ?? str(get(info, ["RemoteJid"])) ?? phoneJid;

  const isGroup =
    Boolean(get(info, ["IsGroup"])) || (chatJid?.includes("@g.us") ?? false);
  const fromMe = Boolean(get(info, ["IsFromMe"]) ?? get(info, ["fromMe"]));

  // "5514996632710:33@s.whatsapp.net" → "5514996632710" (remove device :NN)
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

  const displayName =
    str(get(info, ["PushName"])) ?? str(get(event, ["pushName"])) ?? null;

  return { phone, text, displayName, isGroup, fromMe };
}

/** Referral de origem (anúncio Click-to-WhatsApp do Meta), quando presente. */
export type WaReferral = {
  origin: string;
  originApp: string | null;
  originAdId: string | null;
  originAdTitle: string | null;
  originAdUrl: string | null;
  ctwaClid: string | null;
};

/** Busca recursiva pelo objeto que carrega o bloco de origem (contextInfo). */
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

/**
 * Extrai a origem de anúncio da mensagem. O WhatsApp anexa `externalAdReply` +
 * `entryPointConversion*` quando o contato clicou num anúncio Click-to-WhatsApp.
 * Retorna null quando é conversa direta/orgânica.
 */
function extractReferral(body: unknown): WaReferral | null {
  const event = (get(body, ["event"]) ?? body) as AnyObj;
  const message = (get(event, ["Message"]) ??
    get(event, ["message"]) ??
    get(event, ["RawMessage"])) as AnyObj | undefined;
  const ctx = deepFindAdContext(message) ?? deepFindAdContext(event);
  if (!ctx) return null;

  const ear = (ctx["externalAdReply"] ?? {}) as AnyObj;
  const src = str(ctx["entryPointConversionSource"]); // "ctwa_ad"
  const sourceType = str(ear["sourceType"]); // "ad"
  const app =
    str(ctx["entryPointConversionApp"]) ?? str(ear["sourceApp"]) ?? null; // "instagram"/"facebook"
  const adId = str(ear["sourceID"]) ?? str(ear["sourceId"]);
  if (!src && !sourceType && !adId) return null; // sem sinal de anúncio

  const isAd = (src?.includes("ctwa") ?? false) || sourceType === "ad";
  const appTag = (app ?? "meta").toUpperCase().replace(/[^A-Z]/g, "");
  const origin = isAd ? `ANUNCIO_${appTag}` : "REFERRAL";
  // Rótulo reconhecível: o texto do anúncio (body) distingue melhor que o
  // "title", que costuma vir só com o nome da página.
  const title =
    str(ear["body"])?.replace(/\s+/g, " ").slice(0, 120) ??
    str(ear["title"]) ??
    null;

  return {
    origin,
    originApp: app,
    originAdId: adId ?? null,
    originAdTitle: title,
    originAdUrl: str(ear["sourceURL"]) ?? str(ear["sourceUrl"]) ?? null,
    ctwaClid: str(ear["ctwaClid"]) ?? null,
  };
}

export async function POST(request: Request) {
  const secret = process.env.WA_WEBHOOK_TOKEN;
  if (!secret) {
    return NextResponse.json({ ok: false, error: "webhook não configurado" }, { status: 503 });
  }
  const url = new URL(request.url);
  const token =
    url.searchParams.get("token") ?? request.headers.get("x-webhook-token");
  if (token !== secret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: true, action: "ignored_not_json" });
  }

  // Só nos interessam eventos de mensagem (a wuzapi manda vários tipos).
  const type = (get(body, ["type"]) as string | undefined)?.toLowerCase?.();
  if (type && !type.includes("message")) {
    return NextResponse.json({ ok: true, action: `ignored_type_${type}` });
  }

  const parsed = parseWuzapiPayload(body);
  if (!parsed.phone || !parsed.text) {
    console.log("[wa-webhook] payload sem phone/text:", JSON.stringify(body).slice(0, 600));
    return NextResponse.json({ ok: true, action: "ignored_unparsed" });
  }

  const referral = extractReferral(body);

  const result = await handleIncomingWaMessage({
    phone: parsed.phone,
    text: parsed.text,
    displayName: parsed.displayName,
    isGroup: parsed.isGroup,
    fromMe: parsed.fromMe,
    referral,
  });

  // Observabilidade: cada decisão fica no log do container.
  console.log(
    `[wa-webhook] ${result.action} phone=${parsed.phone} nome="${parsed.displayName ?? ""}"${referral ? ` origem=${referral.origin}` : ""}`,
  );

  return NextResponse.json({ ok: true, ...result, reply: undefined });
}

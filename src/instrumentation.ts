/**
 * FAXINEIRO + RASTREADOR (resposta a incidente EtherHiding — 22/08/2026).
 *
 * Roda no boot do servidor Node (Next instrumentation). Faz duas coisas:
 *
 *  1) FAXINEIRO — intercepta TODA resposta HTML e remove qualquer
 *     `<script src="data:text/javascript…">` (o loader do drainer) ANTES de
 *     chegar no cliente. Substitui por um comentário do MESMO tamanho, então
 *     não quebra Content-Length. Protege quem acessa o site agora.
 *
 *  2) RASTREADOR — quando detecta a injeção (e no boot), verifica se as funções
 *     de escrita da resposta foram adulteradas por terceiros (o jeito clássico
 *     de um pacote comprometido injetar) e imprime o CÓDIGO do injetor no log.
 *     Também grava a stack e o contexto (URL/User-Agent) da requisição afetada.
 *
 * Grep por "FAXINEIRO" / "RASTREADOR" no log do container.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // require indireto: webpack não tenta empacotar o builtin; em runtime (Node)
  // resolve o módulo real. (O guard de NEXT_RUNTIME acima garante só-Node.)
  const nodeRequire = eval("require") as NodeRequire;
  const http = nodeRequire("http") as typeof import("node:http");
  const SIG = "data:text/javascript";
  const INJ_RE =
    /<script\b[^>]*\bsrc=["']data:text\/javascript[^"']*["'][^>]*>\s*<\/script>/gi;

  const proto = http.ServerResponse.prototype as any;

  // Referências às funções ANTES do nosso patch (podem já estar adulteradas).
  const origWrite = proto.write;
  const origEnd = proto.end;

  // Só é "suspeito" se o código da função contiver tokens de injeção — o
  // write/end padrão do Node é JS (não-nativo), então checar só "não-nativo"
  // dava falso positivo.
  const SUSPECT_RE =
    /data:text|;base64,|\batob\b|\beval\s*\(|fromCharCode|<script|bnbchain|eth_call|0x6d4ce63c/i;
  const suspiciousSource = (fn: any) => {
    try {
      return SUSPECT_RE.test(Function.prototype.toString.call(fn));
    } catch {
      return false;
    }
  };

  const dumpSuspects = (tag: string, mine?: any) => {
    try {
      const cur = proto.write;
      // Se depois do nosso patch a função mudou, alguém re-embrulhou (forte sinal).
      if (mine && cur !== mine) {
        console.error(
          `[RASTREADOR ${tag}] ServerResponse.write foi RE-PATCHED depois de nós:`,
          Function.prototype.toString.call(cur).slice(0, 1500),
        );
      }
      // write/end com tokens de injeção no código = injetor.
      for (const name of ["write", "end"] as const) {
        const fn = name === "write" ? origWrite : origEnd;
        if (suspiciousSource(fn)) {
          console.error(
            `[RASTREADOR ${tag}] ServerResponse.${name} tem CÓDIGO SUSPEITO (injetor?):`,
            Function.prototype.toString.call(fn).slice(0, 1500),
          );
        }
      }
    } catch {
      /* noop */
    }
  };

  dumpSuspects("boot");

  function scrub(chunk: any, res: any): any {
    try {
      if (chunk == null) return chunk;
      const ct = typeof res.getHeader === "function" ? res.getHeader("content-type") : undefined;
      if (ct && !String(ct).includes("text/html")) return chunk;

      const isBuf = Buffer.isBuffer(chunk);
      const s = isBuf
        ? chunk.toString("utf8")
        : typeof chunk === "string"
          ? chunk
          : null;
      if (s == null || s.indexOf(SIG) === -1) return chunk;

      if (!res.__injLogged) {
        res.__injLogged = true;
        const req = res.req ?? {};
        console.error(
          "[FAXINEIRO] INJECAO DETECTADA E REMOVIDA",
          JSON.stringify({
            ts: new Date().toISOString(),
            url: req.url,
            ua: req.headers?.["user-agent"],
            referer: req.headers?.referer,
          }),
        );
        console.error("[RASTREADOR-STACK]", new Error("injection-detected").stack);
        dumpSuspects("runtime", (proto as any).__myWrite);
      }

      const cleaned = s.replace(INJ_RE, (m: string) => {
        const inner = Math.max(0, m.length - 7); // '<!--' (4) + '-->' (3)
        return "<!--" + ".".repeat(inner) + "-->";
      });
      return isBuf ? Buffer.from(cleaned, "utf8") : cleaned;
    } catch {
      return chunk;
    }
  }

  const patchedWrite = function (this: any, chunk: any, ...rest: any[]) {
    return origWrite.call(this, scrub(chunk, this), ...rest);
  };
  const patchedEnd = function (this: any, chunk: any, ...rest: any[]) {
    if (chunk != null && (Buffer.isBuffer(chunk) || typeof chunk === "string")) {
      chunk = scrub(chunk, this);
    }
    return origEnd.call(this, chunk, ...rest);
  };

  proto.write = patchedWrite;
  proto.end = patchedEnd;
  (proto as any).__myWrite = patchedWrite;

  console.log("[FAXINEIRO] scrubber+rastreador ativo");
}

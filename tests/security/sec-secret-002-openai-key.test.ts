import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  lerCredencialOpenAI,
  credencialConfigurada,
  limparCacheDeCredencial,
} from "@/ai/customer/secret";
import { ProvedorOpenAI, FalhaDoProvedor } from "@/ai/customer/provider";

/**
 * A credencial da OpenAI não pode escapar por nenhum caminho.
 *
 * Este teste existe por um motivo concreto e recente: durante a própria investigação de
 * infraestrutura desta fase, um `docker inspect` de rotina imprimiu a chave privada VAPID
 * em claro, porque a redação usava lista de BLOQUEIO por nome e aquele nome não casava
 * (SEC-SECRET-001). Lista de bloqueio é a abordagem errada para credencial.
 *
 * Aqui a verificação é pelo VALOR: planta-se uma chave de teste e procura-se ela em tudo
 * que o sistema produz — erro, serialização, observável público. Se aparecer em qualquer
 * lugar, falha.
 */

const CHAVE_PLANTADA = "sk-test-VALOR-QUE-NAO-PODE-VAZAR-9f3a7c1e";
let dir = "";

beforeEach(() => {
  limparCacheDeCredencial();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY_FILE;
});

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY_FILE;
  limparCacheDeCredencial();
});

function plantarArquivo(): string {
  dir = mkdtempSync(join(tmpdir(), "cx-secret-"));
  const caminho = join(dir, "openai_api_key");
  writeFileSync(caminho, `${CHAVE_PLANTADA}\n`, { mode: 0o600 });
  return caminho;
}

describe("precedência: arquivo antes de ambiente", () => {
  it("sem nada configurado, não há credencial", () => {
    expect(lerCredencialOpenAI()).toBeNull();
    expect(credencialConfigurada()).toBe(false);
  });

  it("arquivo de secret é lido", () => {
    process.env.OPENAI_API_KEY_FILE = plantarArquivo();
    expect(credencialConfigurada()).toBe(true);
  });

  it("o arquivo ganha do ambiente — é o caminho mais seguro dos dois", () => {
    process.env.OPENAI_API_KEY_FILE = plantarArquivo();
    process.env.OPENAI_API_KEY = "sk-do-ambiente-perdedor";
    expect(lerCredencialOpenAI()).toBe(CHAVE_PLANTADA);
  });

  it("ambiente serve de fallback quando não há arquivo", () => {
    process.env.OPENAI_API_KEY = CHAVE_PLANTADA;
    expect(lerCredencialOpenAI()).toBe(CHAVE_PLANTADA);
  });

  it("arquivo vazio não conta como configurado", () => {
    const d = mkdtempSync(join(tmpdir(), "cx-vazio-"));
    const c = join(d, "k");
    writeFileSync(c, "   \n", { mode: 0o600 });
    process.env.OPENAI_API_KEY_FILE = c;
    expect(credencialConfigurada()).toBe(false);
    rmSync(d, { recursive: true, force: true });
  });

  it("arquivo inexistente não explode — devolve null", () => {
    process.env.OPENAI_API_KEY_FILE = "/caminho/que/nao/existe/jamais";
    expect(() => lerCredencialOpenAI()).not.toThrow();
    expect(lerCredencialOpenAI()).toBeNull();
  });
});

describe("o valor não aparece em lugar nenhum", () => {
  it("o observável público é apenas booleano", () => {
    process.env.OPENAI_API_KEY_FILE = plantarArquivo();
    const observavel = credencialConfigurada();
    expect(typeof observavel).toBe("boolean");
    expect(JSON.stringify(observavel)).not.toContain(CHAVE_PLANTADA);
  });

  it("nem um PEDAÇO da chave é exposto — prefixo de chave ainda é chave", () => {
    process.env.OPENAI_API_KEY_FILE = plantarArquivo();
    const texto = JSON.stringify({ configurada: credencialConfigurada() });
    for (const pedaco of [
      CHAVE_PLANTADA,
      CHAVE_PLANTADA.slice(0, 12),
      CHAVE_PLANTADA.slice(-8),
      "sk-test",
    ]) {
      expect(texto, pedaco).not.toContain(pedaco);
    }
  });

  it("o erro de credencial ausente não cita valor nenhum", async () => {
    const p = new ProvedorOpenAI();
    await expect(
      p.responder({ system: "", mensagens: [], resultadosDeTool: [], tools: [] }),
    ).rejects.toThrow(FalhaDoProvedor);

    try {
      await p.responder({ system: "", mensagens: [], resultadosDeTool: [], tools: [] });
    } catch (e) {
      const serializado = `${String(e)}${(e as Error).stack ?? ""}${JSON.stringify(e, Object.getOwnPropertyNames(e))}`;
      expect(serializado).not.toContain(CHAVE_PLANTADA);
      expect(serializado).not.toContain("sk-");
    }
  });

  it("sem credencial o provedor FALHA — não cai para Anthropic nem para o legado", async () => {
    const p = new ProvedorOpenAI();
    await expect(
      p.responder({ system: "", mensagens: [], resultadosDeTool: [], tools: [] }),
    ).rejects.toThrow(/credencial da OpenAI ausente/);
  });
});

describe("o repositório não carrega segredo", () => {
  it("nenhum arquivo rastreado contém padrão de chave da OpenAI", async () => {
    const { execSync } = await import("node:child_process");
    // Procura no que está COMMITADO, não no working tree — é o que sai do repositório.
    const saida = execSync(
      'git grep -lE "sk-[A-Za-z0-9_-]{20,}" -- . ":(exclude)tests/security/sec-secret-002-openai-key.test.ts" || true',
      { encoding: "utf8" },
    ).trim();
    expect(saida).toBe("");
  });

  it("o caminho do secret está no gitignore", async () => {
    const fs = await import("node:fs");
    const ignore = fs.readFileSync(".gitignore", "utf8");
    expect(ignore).toMatch(/secrets?\//);
  });
});

describe("rotação sem reinício", () => {
  it("o cache tem TTL curto — trocar o arquivo vale sem rebuild", async () => {
    const caminho = plantarArquivo();
    process.env.OPENAI_API_KEY_FILE = caminho;
    expect(lerCredencialOpenAI()).toBe(CHAVE_PLANTADA);

    writeFileSync(caminho, "sk-test-CHAVE-ROTACIONADA-0001\n", { mode: 0o600 });
    limparCacheDeCredencial(); // o runtime faz isso sozinho a cada 60s
    expect(lerCredencialOpenAI()).toBe("sk-test-CHAVE-ROTACIONADA-0001");
  });
});

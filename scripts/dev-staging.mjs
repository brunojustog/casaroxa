// Dev server contra o banco STAGING (porta 5544). Carrega .env.staging + flag PAY-13b1 e sobe `next dev -p 3100`.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const envPath = path.resolve(process.cwd(), ".env.staging");
for (const line of readFileSync(envPath, "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
  if (m) process.env[m[1]] = m[2];
}
// PAY-13b1: habilita a feature dedicada só no dev de staging (default false em todo lugar).
process.env.PAYMENT_UPDATE_VALUE_ENABLED = process.env.PAYMENT_UPDATE_VALUE_ENABLED || "true";
process.env.PORT = "3100";

const child = spawn("npx", ["next", "dev", "-p", "3100"], { stdio: "inherit", shell: true, env: process.env });
child.on("exit", (c) => process.exit(c ?? 0));

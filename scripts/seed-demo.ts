import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openDatabase } from "../lib/db";
import { seedDemo } from "../lib/db/demo";
import { resolveWithin } from "../lib/security/path-guard";
async function main() {
  const root = process.cwd(); await mkdir(await resolveWithin(root, "data"), { recursive: true });
  const name = process.env.LEADSITE_DEMO_NAME ?? "demo";
  if (!/^demo(?:-[a-zA-Z0-9_-]{1,80})?$/.test(name)) throw new Error("Nome de demonstração inválido.");
  const folder = await resolveWithin(root, `data/${name}`); await mkdir(folder, { recursive: true });
  const db = await openDatabase(join(folder, "leadsite.db"), folder);
  try { const result = await seedDemo(db); process.stdout.write(`${result.created ? "Criada" : "Já existente"}: demonstração com ${result.count} negócios FICTÍCIOS em data/${name}. Banco principal preservado. Abra com npm run demo.\n`); } finally { db.native.close(); }
}
void main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });


import { mkdir, writeFile } from "node:fs/promises";
import { resolveWithin } from "../lib/security/path-guard";
import { getDataDirectory } from "../lib/security/secret-file";
import { generateSite } from "../lib/site-engineer/pipeline";
import { writeGeneratedFiles } from "../lib/site-engineer/storage";
import { archetypes } from "../lib/site-engineer/archetypes";

async function main() {
  const root = getDataDirectory(); await mkdir(root, { recursive: true });
  const summaries = [];
  const services = { gastronomy: "Cardápio para consulta", beauty: "Corte informado pelo negócio", health: "Consulta informada pelo negócio", fitness: "Treino informado pelo negócio", technical: "Revisão informada pelo negócio", professional: "Consultoria informada pelo negócio" };
  for (const niche of Object.keys(archetypes) as (keyof typeof archetypes)[]) {
    const generation = await generateSite({ name: `Demonstração ${archetypes[niche].label}`, city: "Rio de Janeiro", niche, phone: "+552121234567", whatsapp: "+5521999999999", address: "Rua de demonstração, 25", openingHours: "Mo-Fr 09:00-18:00", services: [{ name: services[niche], description: "Conteúdo informado apenas para esta validação sintética." }], differentials: ["Informação fornecida no cenário de teste"], finalUrl: "https://example.com" });
    await writeGeneratedFiles(await resolveWithin(root, `sites/validation/${niche}`), generation.bundle.files);
    const captureRoot = await resolveWithin(process.cwd(), "tests/e2e/__screens__");
    await writeGeneratedFiles(captureRoot, Object.fromEntries(Object.entries(generation.screenshots).map(([file, body]) => [`m7-${niche}-${file}`, body])));
    summaries.push({ niche, ...generation.report });
    process.stdout.write(`${niche}: ${generation.report.passed ? "APROVADO" : "REPROVADO"} (${generation.report.verified})\n`);
    for (const check of generation.report.checks.filter((check) => check.status !== "passed")) process.stdout.write(`  ${check.id}: ${check.status} — ${check.detail}\n`);
  }
  await writeFile(await resolveWithin(process.cwd(), "tests/fixtures/site-quality-report.json"), JSON.stringify({ synthetic: true, note: "Cenários sintéticos, sem consulta a negócios reais. Sem notas Lighthouse simuladas.", sites: summaries }, null, 2));
  if (summaries.some((report) => !report.passed)) process.exitCode = 1;
}
void main().catch((error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`); process.exitCode = 1; });


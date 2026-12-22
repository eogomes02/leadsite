import { readFile, writeFile, realpath } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { createHash } from "node:crypto";
const root = await realpath(process.cwd()), lockText = await readFile(resolve(root, "package-lock.json"), "utf8");
const lock = JSON.parse(lockText), lockHash = createHash("sha256").update(lockText.replace(/\r\n/g, "\n")).digest("hex");
const rows = [];
for (const [location, info] of Object.entries(lock.packages)) {
  if (!location || !location.startsWith("node_modules/")) continue;
  const safe = resolve(root, location, "package.json"), rel = relative(root, safe);
  if (rel === ".." || rel.startsWith(`..${sep}`)) throw new Error("Caminho inválido no lockfile.");
  let metadata = {}; try { const actual = await realpath(safe); if (relative(root, actual).startsWith("..")) throw new Error("Link externo ao projeto."); metadata = JSON.parse(await readFile(actual, "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
  const name = info.name ?? metadata.name ?? location.split("node_modules/").pop();
  const license = info.license ?? metadata.license ?? "Consultar LICENSE do pacote (não declarado nos metadados)";
  rows.push([name, info.version, typeof license === "string" ? license : license.type ?? JSON.stringify(license)]);
}
rows.sort((a, b) => `${a[0]}@${a[1]}`.localeCompare(`${b[0]}@${b[1]}`));
const unique = [...new Map(rows.map((row) => [`${row[0]}@${row[1]}`, row])).values()];
const clean = (s) => String(s).replaceAll("|", "\\|").replace(/[\r\n]/g, " ");
await writeFile(resolve(root, "THIRD_PARTY_DEPENDENCIES.md"), `# Inventário do package-lock.json\n\nGerado por npm run licenses. Inclui ferramentas de desenvolvimento e pacotes opcionais de outros sistemas. Não significa que todos estejam no ZIP ou no navegador. Licenças completas acompanham cada pacote instalado.\n\nLockfile SHA-256 (quebras LF): ${lockHash}. Total: ${unique.length} identidades distintas. Política de scripts e auditorias: THIRD_PARTY.md. Validação atual e limitações: [FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md).\n\n| Pacote | Versão | Licença declarada |\n|---|---|---|\n${unique.map((row) => `| ${row.map(clean).join(" | ")} |`).join("\n")}\n`);
process.stdout.write(`${unique.length} dependências distintas inventariadas.\n`);


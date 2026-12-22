import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { AppDatabase } from "../db";
import { resolveWithin } from "../security/path-guard";
import { getDataDirectory } from "../security/secret-file";
import type { Generation } from "./pipeline";

export async function writeGeneratedFiles(root: string, files: Record<string, Buffer>) {
  await mkdir(root, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) {
    if (!/^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(file) || file.includes("..") || file.startsWith("/")) throw new Error("Arquivo gerado com caminho inválido.");
    const path = await resolveWithin(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(await resolveWithin(root, file), bytes);
  }
}
export async function saveGeneration(db: AppDatabase, generation: Generation, signal?: AbortSignal, target?: { siteId: string; parentVersionId?: string }) {
  const siteId = target?.siteId ?? randomUUID(), versionId = randomUUID(), timestamp = Date.now();
  if (target && !db.native.prepare("SELECT id FROM sites WHERE id = ?").get(siteId)) throw new Error("Site não encontrado.");
  if (target?.parentVersionId && !db.native.prepare("SELECT id FROM site_versions WHERE id = ? AND site_id = ?").get(target.parentVersionId, siteId)) throw new Error("Versão não pertence a este site.");
  const data = getDataDirectory(); await mkdir(data, { recursive: true });
  const root = await resolveWithin(data, `sites/${siteId}/${versionId}`);
  signal?.throwIfAborted();
  await writeGeneratedFiles(root, generation.bundle.files);
  const captures = await resolveWithin(root, "quality");
  await writeGeneratedFiles(captures, { ...generation.screenshots, "report.json": Buffer.from(JSON.stringify(generation.report, null, 2)) });
  signal?.throwIfAborted();
  db.native.transaction(() => {
    if (!target) db.native.prepare("INSERT INTO sites (id, name, kind, style, final_url, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(siteId, generation.spec.meta.businessName, generation.spec.source.kind, generation.spec.brand.style, generation.spec.seo.canonical || null, timestamp);
    const version = (db.native.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM site_versions WHERE site_id = ?").get(siteId) as { next: number }).next;
    db.native.prepare("INSERT INTO site_versions (id, site_id, version, spec_json, file_path, quality_report_json, created_at, parent_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(versionId, siteId, version, JSON.stringify(generation.spec), join("sites", siteId, versionId), JSON.stringify(generation.report), timestamp, target?.parentVersionId ?? null);
  }).immediate();
  return { siteId, versionId, previewUrl: `/preview/${versionId}/index.html` };
}
export async function readVersionFile(db: AppDatabase, versionId: string, file: string) {
  if (!/^[a-f0-9-]{36}$/.test(versionId) || !/^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(file) || file.includes("..")) return null;
  const row = db.native.prepare("SELECT file_path FROM site_versions WHERE id = ?").get(versionId) as { file_path: string } | undefined;
  if (!row || file.startsWith("quality/")) return null;
  const data = getDataDirectory();
  const sitesRoot = await resolveWithin(data, "sites"), root = await resolveWithin(sitesRoot, join(data, row.file_path));
  try { return await readFile(await resolveWithin(root, file)); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}


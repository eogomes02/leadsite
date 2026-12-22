import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import type { AppDatabase } from "../db";
import { getDataDirectory } from "../security/secret-file";
import { resolveWithin } from "../security/path-guard";
import { ApiError } from "../security/api";
import { createSiteSpec, siteSpecSchema, type SiteSpec } from "./spec";
import { readVersionFile } from "./storage";
import { prepareSiteImage } from "./images";
import { completeness } from "./completeness";

export function createStudioSite(db: AppDatabase, raw: unknown, leadId?: string) {
  const spec = createSiteSpec(raw), id = randomUUID();
  if (leadId && !db.native.prepare("SELECT id FROM leads WHERE id = ? AND source != 'google'").get(leadId)) throw new ApiError(400, "invalid_site_lead", "Escolha um lead cadastrado de fonte permitida.");
  db.native.transaction(() => {
    db.native.prepare("INSERT INTO sites (id, lead_id, name, kind, style, final_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, leadId ?? null, spec.meta.businessName, spec.source.kind, spec.brand.style, spec.seo.canonical || null, Date.now());
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(`studio_draft_${id}`, JSON.stringify(spec), Date.now());
  }).immediate();
  return readStudioSite(db, id);
}
export function listStudioSites(db: AppDatabase) { return db.native.prepare("SELECT id, name, lead_id AS leadId, published_url AS publishedUrl FROM sites ORDER BY created_at DESC LIMIT 200").all(); }
export function versionSpec(db: AppDatabase, siteId: string, versionId?: string) {
  const row = (versionId ? db.native.prepare("SELECT spec_json FROM site_versions WHERE site_id = ? AND id = ?").get(siteId, versionId) : db.native.prepare("SELECT spec_json FROM site_versions WHERE site_id = ? ORDER BY version DESC LIMIT 1").get(siteId)) as { spec_json: string } | undefined;
  if (versionId && !row) throw new ApiError(404, "site_version_not_found", "Versão não encontrada neste site.");
  const draft = db.native.prepare("SELECT value FROM settings WHERE key = ?").get(`studio_draft_${siteId}`) as { value: string } | undefined;
  if (!row && !draft) throw new ApiError(404, "site_draft_missing", "Este site precisa de uma versão para continuar.");
  return siteSpecSchema.parse(JSON.parse(row?.spec_json ?? draft!.value));
}
export function readStudioSite(db: AppDatabase, id: string, selectedVersion?: string) {
  const site = db.native.prepare("SELECT id, name, lead_id AS leadId, published_url AS publishedUrl FROM sites WHERE id = ?").get(id) as { id: string; name: string; leadId: string | null; publishedUrl: string | null } | undefined;
  if (!site) throw new ApiError(404, "site_not_found", "Site não encontrado.");
  const versions = db.native.prepare("SELECT id, version, parent_version_id AS parentId, quality_report_json AS quality, created_at AS createdAt FROM site_versions WHERE site_id = ? ORDER BY version DESC LIMIT 200").all(id) as { id: string; version: number; parentId: string | null; quality: string; createdAt: number }[];
  const spec = versionSpec(db, id, selectedVersion);
  const selected = selectedVersion ?? versions[0]?.id;
  return { ...site, spec, selectedVersion: selected ?? null, previewUrl: selected ? `/preview/${selected}/index.html` : null, versions: versions.map((row) => ({ ...row, quality: JSON.parse(row.quality) as unknown })), completeness: completeness(spec.source), messages: db.native.prepare("SELECT id, prompt, reply, state, version_id AS versionId, duration_ms AS durationMs, stages_json AS stages, created_at AS createdAt FROM site_messages WHERE site_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 300").all(id).reverse(), assets: db.native.prepare("SELECT id, kind, metadata_json AS metadata FROM site_assets WHERE site_id = ? ORDER BY created_at").all(id) };
}
export async function addStudioAsset(db: AppDatabase, siteId: string, kind: "photo" | "logo" | "font", bytes: Buffer, label: string, role: "heading" | "body", license: boolean) {
  if (!db.native.prepare("SELECT id FROM sites WHERE id = ?").get(siteId)) throw new ApiError(404, "site_not_found", "Site não encontrado.");
  const count = (db.native.prepare("SELECT COUNT(*) AS count FROM site_assets WHERE site_id = ?").get(siteId) as { count: number }).count;
  if (count >= 20) throw new ApiError(400, "asset_limit", "Limite de 20 anexos por site. Reutilize os arquivos já anexados.");
  const id = randomUUID(); let metadata: Record<string, unknown>, output: Buffer, path: string;
  if (kind === "font") {
    if (!license || bytes.length > 60 * 1024 || bytes.subarray(0, 4).toString() !== "wOF2" || bytes.length < 48 || bytes.readUInt32BE(8) !== bytes.length) throw new ApiError(400, "invalid_font", "Use WOFF2 válido de até 60 KiB e confirme a licença de uso/distribuição.");
    path = `fonts/${id}.woff2`; output = bytes; metadata = { path, role, name: label.slice(0, 100) };
  } else {
    const image = await prepareSiteImage(bytes, label); output = image.bytes; path = image.image.path; metadata = image.image;
  }
  const data = getDataDirectory(); await mkdir(data, { recursive: true });
  const folder = await resolveWithin(data, `sites/${siteId}/uploads`); await mkdir(folder, { recursive: true });
  const filePath = `sites/${siteId}/uploads/${id}.${kind === "font" ? "woff2" : "webp"}`;
  await writeFile(await resolveWithin(data, filePath), output);
  db.native.prepare("INSERT INTO site_assets (id, site_id, kind, metadata_json, file_path, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, siteId, kind, JSON.stringify(metadata), filePath, Date.now());
  return { id, kind, metadata, path };
}
export async function loadStudioAssets(db: AppDatabase, siteId: string, spec: SiteSpec, parentId?: string) {
  const required = [...spec.source.gallery.map((image) => image.path), ...(spec.source.logo ? [spec.source.logo.path] : []), ...spec.source.fontAssets.map((font) => font.path)];
  const rows = db.native.prepare("SELECT metadata_json, file_path FROM site_assets WHERE site_id = ?").all(siteId) as { metadata_json: string; file_path: string }[];
  const result: Record<string, Buffer> = {};
  for (const path of new Set(required)) {
    const row = rows.find((row) => (JSON.parse(row.metadata_json) as { path: string }).path === path);
    const bytes = row ? await readFile(await resolveWithin(getDataDirectory(), row.file_path)) : parentId ? await readVersionFile(db, parentId, path) : null;
    if (!bytes) throw new ApiError(400, "asset_missing", "Anexe novamente a imagem ou fonte referenciada por esta versão.");
    result[path] = bytes;
  }
  return result;
}


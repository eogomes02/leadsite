import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppDatabase } from "../db";
import { ApiError } from "../security/api";
import { normalizeSafeUrl } from "../security/safe-fetch";
import { startSiteJob } from "./jobs";
import { makeConversationPatch } from "./llm";
import { providerIds } from "./llm-settings";
import { createSiteSpec, siteInputSchema, type SiteSpec } from "./spec";
import { createStudioSite, loadStudioAssets, readStudioSite, versionSpec } from "./studio-store";

const base = { siteId: z.uuid(), versionId: z.uuid().optional() };
const leadIdSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
export const studioActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), input: siteInputSchema, leadId: leadIdSchema.optional() }).strict(),
  z.object({ action: z.literal("message"), ...base, requestId: z.uuid(), prompt: z.string().trim().min(1).max(4000), provider: z.enum(providerIds) }).strict(),
  z.object({ action: z.literal("input"), ...base, input: siteInputSchema }).strict(),
  z.object({ action: z.literal("restore"), siteId: z.uuid(), versionId: z.uuid() }).strict(),
  z.object({ action: z.literal("attach"), ...base, assetId: z.uuid() }).strict(),
  z.object({ action: z.literal("rename"), siteId: z.uuid(), name: z.string().trim().min(1).max(100) }).strict(),
  z.object({ action: z.literal("publish"), siteId: z.uuid(), url: z.string().max(2000), leadId: leadIdSchema.optional() }).strict(),
]);
export function studioAction(db: AppDatabase, raw: unknown, session: string) {
  const action = studioActionSchema.parse(raw);
  if (action.action === "create") return { project: createStudioSite(db, action.input, action.leadId) };
  const project = readStudioSite(db, action.siteId, "versionId" in action ? action.versionId : undefined);
  if (action.action === "rename") { db.native.prepare("UPDATE sites SET name = ? WHERE id = ?").run(action.name, action.siteId); return { project: readStudioSite(db, action.siteId) }; }
  if (action.action === "publish") {
    const url = action.url ? normalizeSafeUrl(action.url).href : "";
    if (action.leadId && !db.native.prepare("SELECT id FROM leads WHERE id = ? AND source != 'google'").get(action.leadId)) throw new ApiError(400, "invalid_lead", "Selecione um lead cadastrado de fonte permitida.");
    db.native.prepare("UPDATE sites SET published_url = ?, lead_id = ? WHERE id = ?").run(url || null, action.leadId ?? project.leadId, action.siteId);
    return { project: readStudioSite(db, action.siteId) };
  }
  const requestId = action.action === "message" ? action.requestId : randomUUID();
  if (db.native.prepare("SELECT id FROM site_messages WHERE request_id = ?").get(requestId)) throw new ApiError(409, "duplicate_message", "Este pedido já foi recebido. Consulte o histórico antes de repetir.");
  const parentId = project.selectedVersion ?? undefined;
  let note = "Versão criada a partir dos dados informados.";
  const prompt = action.action === "message" ? action.prompt : action.action === "restore" ? "Restaurar esta versão" : action.action === "attach" ? "Adicionar anexo ao site" : "Atualizar dados reais do negócio";
  const build = async (signal: AbortSignal): Promise<SiteSpec> => {
    if (action.action === "message") { const patch = await makeConversationPatch(db, project.spec, action.prompt, action.provider, signal); note = patch.note; return patch.spec; }
    if (action.action === "restore") { note = "Versão restaurada em uma nova versão. O histórico anterior foi preservado."; return versionSpec(db, action.siteId, action.versionId); }
    if (action.action === "input") return createSiteSpec(action.input);
    const asset = db.native.prepare("SELECT kind, metadata_json FROM site_assets WHERE site_id = ? AND id = ?").get(action.siteId, action.assetId) as { kind: string; metadata_json: string } | undefined;
    if (!asset) throw new Error("Anexo não encontrado neste site.");
    const metadata = JSON.parse(asset.metadata_json);
    const source = structuredClone(project.spec.source);
    if (asset.kind === "logo") source.logo = metadata;
    else if (asset.kind === "photo") { if (!source.gallery.some((item) => item.path === metadata.path)) source.gallery.push(metadata); }
    else source.fontAssets = [...source.fontAssets.filter((item) => item.role !== metadata.role), metadata];
    return preserveAssetEdits(project.spec, createSiteSpec(source));
  };
  const messageId = randomUUID();
  db.native.prepare("INSERT INTO site_messages (id, site_id, request_id, prompt, reply, state, created_at) VALUES (?, ?, ?, ?, '', 'running', ?)").run(messageId, action.siteId, requestId, prompt, Date.now());
  try {
    const job = startSiteJob(project.spec.source, session, { build, target: { siteId: action.siteId, ...(parentId ? { parentVersionId: parentId } : {}) }, assets: (spec) => loadStudioAssets(db, action.siteId, spec, parentId), finish: async (job) => {
      const reply = job.state === "completed" ? `${note} ${job.result?.report.passed ? "Portão de qualidade aprovado." : "Há pendências no portão de qualidade; a exportação está bloqueada."}` : job.error ?? "Geração cancelada. A versão anterior foi preservada.";
      db.native.prepare("UPDATE site_messages SET reply = ?, state = ?, version_id = ?, duration_ms = ?, stages_json = ? WHERE id = ?").run(reply, job.state, job.result?.versionId ?? null, job.durationMs, JSON.stringify(job.stages), messageId);
    } });
    return { job };
  } catch (error) { db.native.prepare("UPDATE site_messages SET state = 'failed', reply = ? WHERE id = ?").run(error instanceof Error ? error.message : "Não foi possível iniciar.", messageId); throw error; }
}
export function preserveAssetEdits(previous: SiteSpec, next: SiteSpec): SiteSpec {
  const order = previous.sections.map((section) => section.id), beforeContact = Math.max(0, order.indexOf("contato")) - .5;
  const rank = (id: string) => order.includes(id) ? order.indexOf(id) : beforeContact;
  const sections = next.sections.map((section) => section.type === "gallery" ? section : previous.sections.find((old) => old.id === section.id) ?? section).sort((a, b) => rank(a.id) - rank(b.id));
  const pages = next.pages.map((page) => ({ ...page, sections: [...page.sections].sort((a, b) => rank(a) - rank(b)) }));
  return { ...next, sections, pages, brand: { ...previous.brand, ...(next.source.logo ? { logo: next.source.logo } : {}) } };
}


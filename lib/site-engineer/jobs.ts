import { randomUUID } from "node:crypto";
import { getDatabase } from "../db";
import { ApiError } from "../security/api";
import { generateFromSpec, type QualityReport } from "./pipeline";
import { createSiteSpec, siteInputSchema, type SiteInput, type SiteSpec } from "./spec";
import { saveGeneration } from "./storage";

type Execution = { build?: (signal: AbortSignal) => Promise<SiteSpec>; assets?: (spec: SiteSpec) => Promise<Record<string, Buffer>>; target?: { siteId: string; parentVersionId?: string }; finish?: (job: ReturnType<typeof publicJob>) => Promise<void> };
type Job = { execution: Execution; stages: { name: string; elapsedMs: number }[]; id: string; session: string; stage: string; state: "queued" | "running" | "completed" | "cancelled" | "failed"; createdAt: number; input: SiteInput; controller: AbortController; result?: { siteId: string; versionId: string; previewUrl: string; report: QualityReport }; error?: string };
declare global { var leadsiteSiteJobs: Map<string, Job> | undefined; var leadsiteSiteWorker: boolean | undefined; }
const jobs = globalThis.leadsiteSiteJobs ??= new Map<string, Job>();
export function startSiteJob(raw: unknown, session: string, execution: Execution = {}) {
  if (!session) throw new ApiError(403, "session_required", "Abra novamente o aplicativo.");
  for (const [id, job] of jobs) if (!["running", "queued"].includes(job.state) && Date.now() - job.createdAt > 3_600_000) jobs.delete(id);
  if ([...jobs.values()].filter((job) => ["queued", "running"].includes(job.state)).length >= 3) throw new ApiError(429, "site_queue_full", "Aguarde a geração atual antes de adicionar outro site.");
  const job: Job = { execution, stages: [], id: randomUUID(), session, stage: "Na fila", state: "queued", createdAt: Date.now(), input: siteInputSchema.parse(raw), controller: new AbortController() };
  jobs.set(job.id, job); setImmediate(() => { void drainJobs(); }); return publicJob(job);
}
export function readSiteJob(id: string, session: string) { return publicJob(ownedJob(id, session)); }
export function cancelSiteJob(id: string, session: string) {
  const job = ownedJob(id, session);
  const queued = job.state === "queued";
  if (["queued", "running"].includes(job.state)) { job.controller.abort(new Error("Geração cancelada pelo usuário")); job.state = "cancelled"; job.stage = "Cancelado"; }
  if (queued) void job.execution.finish?.(publicJob(job)).catch(() => { job.error = "Reabra o site para consultar o histórico após o cancelamento."; });
  return publicJob(job);
}
function ownedJob(id: string, session: string) { const job = jobs.get(id); if (!job || job.session !== session) throw new ApiError(404, "site_job_not_found", "Geração não encontrada nesta sessão. Se o app foi reiniciado, inicie outra geração."); return job; }
function publicJob(job: Job) { return { id: job.id, stages: job.stages, durationMs: Date.now() - job.createdAt, stage: job.stage, state: job.state, createdAt: job.createdAt, ...(job.result ? { result: job.result } : {}), ...(job.error ? { error: job.error } : {}) }; }
async function drainJobs() {
  if (globalThis.leadsiteSiteWorker) return;
  globalThis.leadsiteSiteWorker = true;
  try {
    let job: Job | undefined;
    while ((job = [...jobs.values()].find((item) => item.state === "queued"))) {
      const current = job;
      current.state = "running";
      const timer = setTimeout(() => current.controller.abort(new Error("Geração excedeu o prazo de 120 segundos")), 120_000);
      try {
        const stage = (name: string) => { if (!current.controller.signal.aborted) { current.stage = name; current.stages.push({ name, elapsedMs: Date.now() - current.createdAt }); } };
        stage("Analisando");
        const spec = current.execution.build ? await current.execution.build(current.controller.signal) : createSiteSpec(current.input);
        const generation = await generateFromSpec(spec, { signal: current.controller.signal, assets: await current.execution.assets?.(spec) ?? {}, onStage: stage });
        const db = await getDatabase(); current.controller.signal.throwIfAborted();
        const stored = await saveGeneration(db, generation, current.controller.signal, current.execution.target);
        current.result = { ...stored, report: generation.report }; current.state = "completed";
        current.stage = generation.report.passed ? "Pronto" : "Pronto com pendências";
      } catch (error) {
        const cancelled = current.controller.signal.aborted;
        current.state = cancelled ? "cancelled" : "failed";
        current.stage = cancelled ? "Cancelado" : "Falha na geração";
        current.error = cancelled ? String(current.controller.signal.reason?.message ?? "Geração cancelada") : error instanceof Error ? error.message.slice(0, 300) : "Não foi possível gerar o site.";
      } finally { clearTimeout(timer); try { await current.execution.finish?.(publicJob(current)); } catch { current.error = current.error ?? "A versão foi gerada, mas não foi possível atualizar a conversa. Reabra o site para consultar o histórico."; } }
    }
  } finally { globalThis.leadsiteSiteWorker = false; }
}


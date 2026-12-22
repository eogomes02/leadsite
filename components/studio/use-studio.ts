"use client";
import { useCallback, useEffect, useState } from "react";
import { requestMutation } from "@/lib/client/api";
import type { SiteSpec } from "@/lib/site-engineer/spec";
import type { QualityReport } from "@/lib/site-engineer/pipeline";
import type { LLMSettings } from "@/lib/site-engineer/llm-settings";
export type ProjectSummary = { id: string; name: string; leadId: string | null; publishedUrl: string | null };
export type StudioProject = ProjectSummary & { spec: SiteSpec; selectedVersion: string | null; previewUrl: string | null; versions: { id: string; version: number; parentId: string | null; quality: QualityReport; createdAt: number }[]; completeness: { percent: number; items: { id: string; label: string; complete: boolean; points: number }[] }; messages: { id: string; prompt: string; reply: string; state: string; versionId: string | null; durationMs: number; stages: string; createdAt: number }[]; assets: { id: string; kind: string; metadata: string }[] };
type Job = { id: string; state: string; stage: string; error?: string; result?: { versionId: string } };
export async function studioRequest<T>(path: string, data?: unknown): Promise<T> {
  const response = data === undefined ? await fetch(path, { cache: "no-store" }) : await requestMutation(path, "POST", data);
  const result = await response.json(); if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível concluir o pedido."); return result as T;
}
export async function downloadStudio(project: StudioProject, action: "zip" | "briefing", servicesConfirmed = false) {
  const response = await requestMutation("/api/studio/export", "POST", { action, siteId: project.id, versionId: project.selectedVersion, servicesConfirmed });
  if (!response.ok) { const data = await response.json(); throw new Error(data.error?.message ?? "Não foi possível exportar."); }
  const url = URL.createObjectURL(await response.blob()), link = document.createElement("a"); link.href = url; link.download = action === "zip" ? "site.zip" : "briefing.txt"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function useStudio() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]), [project, setProject] = useState<StudioProject | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [job, setJob] = useState<Job | null>(null);
  const [config, setConfig] = useState<LLMSettings & { keyConfigured?: boolean }>({ provider: "none", model: "", baseUrl: "", cloudConsent: false });
  const [provider, setProvider] = useState<LLMSettings["provider"]>("none");
  const load = useCallback(async (id?: string, versionId?: string) => {
    const query = id ? `?siteId=${id}${versionId ? `&versionId=${versionId}` : ""}` : "";
    try {
      const data = await studioRequest<{ projects: ProjectSummary[]; project: StudioProject | null }>(`/api/studio${query}`);
      setProjects(data.projects); setProject(data.project); return data.project;
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível carregar o site. Tente novamente."); return null; }
  }, []);
  useEffect(() => { let mounted = true; void Promise.all([studioRequest<{ projects: ProjectSummary[] }>("/api/studio"), studioRequest<LLMSettings>("/api/studio/llm")]).then(([data, config]) => { if (mounted) { setProjects(data.projects); setConfig(config); setProvider(config.provider); } }).catch((error) => { if (mounted) setError(error.message); }); return () => { mounted = false; }; }, []);
  const active = job?.state === "running" || job?.state === "queued";
  useEffect(() => {
    if (!job?.id || !active || !project) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        const response = await fetch(`/api/sites/jobs?id=${job.id}`, { cache: "no-store", signal: controller.signal }), next = await response.json();
        if (!response.ok) throw new Error(next.error?.message ?? "Não foi possível ler a geração.");
        setJob(next);
        if (["queued", "running"].includes(next.state)) timer = setTimeout(() => void update(), 750);
        else { await load(project.id, next.result?.versionId ?? project.selectedVersion ?? undefined); if (next.error) setError(next.error); }
      } catch (error) { if (!controller.signal.aborted) { setError(error instanceof Error ? error.message : "Falha ao ler a geração."); setJob(null); await load(project.id).catch(() => undefined); } }
    };
    timer = setTimeout(() => void update(), 400); return () => { controller.abort(); clearTimeout(timer); };
  }, [active, job?.id, project?.id, load]); // Only the project identity controls this polling cycle.
  async function act(payload: Record<string, unknown>) {
    if (busy || active) return; setError(""); setBusy(true);
    try {
      const includeVersion = !["rename", "publish", "create"].includes(String(payload.action));
      const data = await studioRequest<{ project?: StudioProject; job?: Job }>("/api/studio", { ...(project && payload.action !== "create" ? { siteId: project.id, ...(includeVersion && project.selectedVersion ? { versionId: project.selectedVersion } : {}) } : {}), ...payload });
      if (data.project) { setProject(data.project); setProjects((items) => [data.project!, ...items.filter((item) => item.id !== data.project!.id)]); }
      if (data.job) { setJob(data.job); if (project) await load(project.id, project.selectedVersion ?? undefined); }
      return data;
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível aplicar a alteração."); } finally { setBusy(false); }
  }
  async function send(prompt: string) { return act({ action: "message", requestId: crypto.randomUUID(), prompt, provider }); }
  async function cancel() { if (!job) return; try { const response = await requestMutation(`/api/sites/jobs?id=${job.id}`, "DELETE", {}); if (!response.ok) throw new Error("Não foi possível cancelar."); setJob(await response.json()); if (project) await load(project.id, project.selectedVersion ?? undefined); } catch (error) { setError((error as Error).message); } }
  return { projects, project, setProject, load, error, setError, busy, active, job, act, send, cancel, config, setConfig, provider, setProvider };
}
export type Studio = ReturnType<typeof useStudio>;


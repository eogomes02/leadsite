import { createSiteSpec, contrastRatio, siteSpecSchema, type SiteSpec } from "./spec";
import { renderSite, type SiteBundle } from "./render";
import { checkStaticQuality, type QualityCheck } from "./quality-static";
import { checkBrowserQuality } from "./quality-browser";

export type QualityReport = { passed: boolean; verified: "full" | "internal" | "static"; iterations: number; checks: QualityCheck[]; createdAt: number; exportReady: boolean };
export type Generation = { spec: SiteSpec; bundle: SiteBundle; report: QualityReport; screenshots: Record<string, Buffer> };
export type GenerationOptions = { signal?: AbortSignal; forceStatic?: boolean; assets?: Record<string, Buffer>; onStage?: (stage: string) => void; browserCheck?: typeof checkBrowserQuality };
export async function generateSite(input: unknown, options: GenerationOptions = {}): Promise<Generation> {
  options.onStage?.("Analisando"); options.signal?.throwIfAborted();
  const spec = createSiteSpec(input);
  return generateFromSpec(spec, options);
}
export async function generateFromSpec(raw: SiteSpec, options: GenerationOptions = {}): Promise<Generation> {
  let spec = siteSpecSchema.parse(raw), best: Generation | undefined;
  for (let iteration = 1; iteration <= 3; iteration++) {
    options.signal?.throwIfAborted(); options.onStage?.("Estruturando");
    options.onStage?.("Escrevendo"); options.onStage?.("Desenhando");
    const bundle = await renderSite(spec);
    for (const [path, bytes] of Object.entries(options.assets ?? {})) {
      if (!/^(?:assets\/[a-f0-9-]+\.webp|fonts\/[a-f0-9-]+\.woff2)$/.test(path)) throw new Error("Caminho de imagem inválido.");
      bundle.files[path] = bytes;
    }
    options.signal?.throwIfAborted(); options.onStage?.("Verificando");
    const staticChecks = await checkStaticQuality(spec, bundle);
    const browser = staticChecks.some((check) => check.status === "failed") ? { checks: [{ id: "browser", status: "unverified" as const, detail: "Checagens de navegador aguardam correção das falhas estáticas." }], screenshots: {} } : await (options.browserCheck ?? checkBrowserQuality)(bundle, options.signal, options.forceStatic);
    const checks = [...staticChecks, ...browser.checks];
    const report: QualityReport = { passed: !checks.some((check) => check.status === "failed"), verified: checks.find((check) => check.id === "lighthouse")?.status === "passed" ? "full" : checks.find((check) => check.id === "runtime")?.status === "passed" ? "internal" : "static", iterations: iteration, checks, createdAt: Date.now(), exportReady: false };
    report.exportReady = report.passed && spec.sections.every((section) => section.type !== "services" || section.confirmed);
    const generation = { spec, bundle, report, screenshots: browser.screenshots };
    if (!best || checks.filter((check) => check.status === "failed").length < best.report.checks.filter((check) => check.status === "failed").length) best = generation;
    if (report.passed) { options.onStage?.("Pronto"); return generation; }
    const corrected = repairSpec(spec, checks);
    if (JSON.stringify(corrected) === JSON.stringify(spec)) break;
    spec = corrected;
  }
  options.onStage?.("Pronto com pendências"); return best!;
}
export function repairSpec(spec: SiteSpec, checks: QualityCheck[]): SiteSpec {
  if (!checks.some((check) => check.id === "contrast" && check.status === "failed")) return spec;
  return { ...spec, brand: { ...spec.brand, ink: "#111111", paper: "#ffffff", accent: "#eeeeee", onPrimary: contrastRatio(spec.brand.primary, "#ffffff") >= 4.5 ? "#ffffff" : "#111111" } };
}


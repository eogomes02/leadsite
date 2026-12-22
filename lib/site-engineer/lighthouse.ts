import { access } from "node:fs/promises";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { resolveWithin } from "../security/path-guard";
import { type QualityCheck, qualityCheck } from "./quality-static";

export async function checkLighthouse(url: string, signal?: AbortSignal): Promise<QualityCheck> {
  let cli: string;
  try {
    cli = await resolveWithin(process.cwd(), "node_modules/lighthouse/cli/index.js");
    await access(cli);
  } catch { return { id: "lighthouse", status: "unverified", detail: "Pacote Lighthouse não instalado. Substituto interno executado; nenhuma nota foi simulada." }; }
  try { await access(chromium.executablePath()); }
  catch { return { id: "lighthouse", status: "unverified", detail: "Chromium indisponível para o Lighthouse. Nenhuma nota foi simulada." }; }
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [cli, url, "--quiet", "--output=json", "--output-path=stdout", "--only-categories=performance,accessibility,best-practices,seo", "--form-factor=mobile", "--no-enable-error-reporting", "--chrome-flags=--headless --disable-background-networking", "--max-wait-for-load=15000"], { env: { ...process.env, CHROME_PATH: chromium.executablePath() }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true, ...(signal ? { signal } : {}) });
      let output = "";
      const timer = setTimeout(() => { child.kill(); reject(new Error("Prazo de 45 s do Lighthouse excedido")); }, 45_000);
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); if (output.length > 5_000_000) { child.kill(); reject(new Error("Relatório Lighthouse excedeu o limite")); } });
      child.on("error", (error) => { clearTimeout(timer); reject(error); });
      child.on("exit", (code) => { clearTimeout(timer); if (code === 0) resolve(output); else reject(new Error("Lighthouse falhou ao executar")); });
    });
    const report = JSON.parse(output) as { lighthouseVersion: string; fetchTime: string; environment: unknown; configSettings: Record<string, unknown>; audits: Record<string, { score: number | null; title: string; description: string; numericValue?: number; displayValue?: string; details?: unknown }>; categories: Record<string, { score: number | null }> };
    const scores = ["performance", "accessibility", "best-practices", "seo"].map((key) => [key, report.categories[key]?.score] as const);
    if (scores.some(([, score]) => typeof score !== "number")) throw new Error("Relatório Lighthouse incompleto");
    const metrics = Object.fromEntries(["first-contentful-paint", "largest-contentful-paint", "speed-index", "total-blocking-time", "cumulative-layout-shift"].map((id) => [id, { value: report.audits[id]?.numericValue, display: report.audits[id]?.displayValue }]));
    const findings = Object.entries(report.audits).filter(([, audit]) => typeof audit.score === "number" && audit.score < .9).map(([id, audit]) => ({ id, score: audit.score, title: audit.title, display: audit.displayValue }));
    return { ...qualityCheck("lighthouse", scores.every(([, score]) => score! >= .9), scores.map(([key, score]) => `${key}: ${Math.round(score! * 100)}`).join("; ")), evidence: { version: report.lighthouseVersion, fetchTime: report.fetchTime, environment: report.environment, formFactor: report.configSettings.formFactor, throttlingMethod: report.configSettings.throttlingMethod, throttling: report.configSettings.throttling, screenEmulation: report.configSettings.screenEmulation, scores: Object.fromEntries(scores), metrics, findings } };
  } catch (error) {
    signal?.throwIfAborted();
    return { id: "lighthouse", status: "unverified", detail: `${error instanceof Error ? error.message : "Lighthouse falhou"}. Substituto interno executado; nenhuma nota foi simulada.` };
  }
}


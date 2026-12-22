import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { generateFromSpec, generateSite } from "../../lib/site-engineer/pipeline";
import { createSiteSpec } from "../../lib/site-engineer/spec";
import { prepareSiteImage } from "../../lib/site-engineer/images";
import { startSiteJob, readSiteJob, cancelSiteJob } from "../../lib/site-engineer/jobs";
import { writeGeneratedFiles } from "../../lib/site-engineer/storage";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const input = { name: "Casa do teste", city: "Recife", niche: "professional", email: "teste@example.com" };
describe("Site pipeline safety, fallback and correction", () => {
  it("uses the real static/jsdom fallback and never invents Lighthouse scores", async () => {
    const generated = await generateSite(input, { forceStatic: true });
    expect(generated.report.passed).toBe(true); expect(generated.report.verified).toBe("static");
    expect(generated.report.checks.find((check) => check.id === "lighthouse")?.status).toBe("unverified");
    expect(generated.report.checks.find((check) => check.id === "axe-static")?.status).toBe("passed");
    expect(Object.keys(generated.screenshots)).toHaveLength(0);
  });
  it("corrects low contrast without changing facts and requires service confirmation for export", async () => {
    const spec = createSiteSpec({ ...input, services: [{ name: "Serviço informado" }] });
    spec.brand.ink = spec.brand.paper;
    const generated = await generateFromSpec(spec, { forceStatic: true });
    expect(generated.report.passed).toBe(true); expect(generated.report.iterations).toBe(2);
    expect(generated.spec.source).toEqual(spec.source); expect(generated.report.exportReady).toBe(false);
    for (const section of generated.spec.sections) if (section.type === "services") section.confirmed = true;
    const confirmed = await generateFromSpec(generated.spec, { forceStatic: true });
    expect(confirmed.report.exportReady).toBe(true);
  });
  it("retains honest failures without retrying or deleting an unsupported claim", async () => {
    const spec = createSiteSpec(input); const hero = spec.sections.find((section) => section.type === "hero")!;
    hero.title = "Melhor opção garantida em 99 dias";
    const generated = await generateFromSpec(spec, { forceStatic: true });
    expect(generated.report.passed).toBe(false); expect(generated.report.exportReady).toBe(false);
    expect(generated.report.checks.find((check) => check.id === "facts")?.status).toBe("failed");
    expect(generated.report.iterations).toBeLessThanOrEqual(3);
  });
  it("resizes and converts supplied images, requires alt and rejects SVG input", async () => {
    const bytes = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "white" } }).png().toBuffer();
    const prepared = await prepareSiteImage(bytes, "Foto fornecida pelo negócio");
    expect(prepared.image).toMatchObject({ width: 1600, height: 800 });
    expect((await sharp(prepared.bytes).metadata()).format).toBe("webp");
    await expect(prepareSiteImage(bytes, "")).rejects.toThrow(/alternativo/);
    await expect(prepareSiteImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'), "Logo")).rejects.toThrow(/estático/);
  });
  it("includes only supplied photos and testimonials in a six-page site", async () => {
    const photo = await prepareSiteImage(await sharp({ create: { width: 400, height: 200, channels: 3, background: "white" } }).png().toBuffer(), "Foto de teste fornecida pelo negócio");
    const generated = await generateSite({ ...input, kind: "website", gallery: [photo.image], logo: photo.image, testimonials: [{ author: "Pessoa do cenário de teste", quote: "Relato fornecido no cenário de teste." }], latitude: -8.05, longitude: -34.9 }, { forceStatic: true, assets: { [photo.image.path]: photo.bytes } });
    expect(generated.report.passed, JSON.stringify(generated.report.checks)).toBe(true);
    expect(Object.keys(generated.bundle.files).filter((file) => file.endsWith(".html"))).toHaveLength(6);
    expect(generated.bundle.files["galeria.html"]!.toString()).toContain('loading="lazy"');
    expect(generated.bundle.files["sobre.html"]!.toString()).toContain("Relato fornecido no cenário de teste.");
    expect(generated.bundle.files[photo.image.path]).toEqual(photo.bytes);
    expect(generated.spec.sections.find((section) => section.type === "proof")).toBeDefined();
  });
  it("rejects cancelled signals and isolates/cancels queued jobs by session", async () => {
    const signal = AbortSignal.abort(new Error("cancelled"));
    await expect(generateSite(input, { signal })).rejects.toThrow(/cancelled/);
    const job = startSiteJob(input, "session-one");
    expect(() => readSiteJob(job.id, "session-two")).toThrow(/não encontrada/);
    expect(cancelSiteJob(job.id, "session-one").state).toBe("cancelled");
    expect(readSiteJob(job.id, "session-one").stage).toBe("Cancelado");
  });
  it("blocks traversal when writing generated artifacts", async () => {
    const root = await mkdtemp(join(tmpdir(), "leadsite-site-path-"));
    try { await expect(writeGeneratedFiles(root, { "../escape.html": Buffer.from("escape") })).rejects.toThrow(/caminho inválido/); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
});


import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createStudioSite, readStudioSite, loadStudioAssets, addStudioAsset, versionSpec } from "../../lib/site-engineer/studio-store";
import { generateFromSpec } from "../../lib/site-engineer/pipeline";
import { saveGeneration, readVersionFile } from "../../lib/site-engineer/storage";
import { exportSite, exportBriefing, assertExportPath } from "../../lib/site-engineer/export";
import { applySitePatch } from "../../lib/site-engineer/patches";
let db: AppDatabase | undefined, folder = "";
afterEach(async () => { db?.native.close(); db = undefined; vi.unstubAllEnvs(); if (folder) await rm(folder, { recursive: true, force: true }); folder = ""; });
const input = { name: "Casa real de teste", city: "Recife", niche: "gastronomy", email: "teste@example.com", services: [{ name: "Refeição informada", description: "Descrição do proprietário." }] };
async function setup() { folder = await mkdtemp(join(tmpdir(), "leadsite-studio-")); vi.stubEnv("LEADSITE_DATA_DIR", folder); db = await openDatabase(":memory:", folder); return db; }
describe("studio persistent versions and static exports", () => {
  it("keeps previous bytes and spec immutable, restores by branching and gates ZIP", async () => {
    const db = await setup(), project = createStudioSite(db, input);
    const generation = await generateFromSpec(project.spec, { forceStatic: true });
    const first = await saveGeneration(db, generation, undefined, { siteId: project.id });
    const original = await readVersionFile(db, first.versionId, "index.html");
    const changed = await generateFromSpec(applySitePatch(generation.spec, { changes: [{ type: "title-size", value: "large" }] }), { forceStatic: true });
    const second = await saveGeneration(db, changed, undefined, { siteId: project.id, parentVersionId: first.versionId });
    const restored = await saveGeneration(db, generation, undefined, { siteId: project.id, parentVersionId: first.versionId });
    expect(readStudioSite(db, project.id).versions.map((row) => row.version)).toEqual([3, 2, 1]);
    expect(versionSpec(db, project.id, first.versionId).brand.titleScale).toBe("normal");
    expect(versionSpec(db, project.id, second.versionId).brand.titleScale).toBe("large");
    expect(await readVersionFile(db, first.versionId, "index.html")).toEqual(original);
    expect(await readVersionFile(db, restored.versionId, "index.html")).toEqual(original);
    await expect(exportSite(db, project.id, first.versionId, false)).rejects.toThrow(/Confirme/);
    const zip = unzipSync(await exportSite(db, project.id, first.versionId, true));
    expect(Buffer.from(zip["index.html"]!).toString()).toContain("Content-Security-Policy");
    expect(Buffer.from(zip["LEIA-ME.txt"]!).toString()).toContain("Cloudflare");
    expect(Object.keys(zip).every((path) => !/quality|spec_json|secret|studio_llm/.test(path))).toBe(true);
    db.native.prepare("UPDATE site_versions SET quality_report_json = ? WHERE id = ?").run(JSON.stringify({ passed: false }), first.versionId);
    await expect(exportSite(db, project.id, first.versionId, true)).rejects.toThrow(/pendências/);
  });
  it("only loads assets owned by the project, checks uploads and sanitizes ZIP paths", async () => {
    const db = await setup(), project = createStudioSite(db, input), other = createStudioSite(db, input);
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: "white" } }).png().toBuffer();
    const asset = await addStudioAsset(db, project.id, "photo", bytes, "Foto fornecida", "body", false);
    const spec = project.spec; spec.source.gallery = [asset.metadata as typeof spec.source.gallery[number]];
    const loaded = await loadStudioAssets(db, project.id, spec); expect(Object.keys(loaded)).toEqual([asset.path]);
    await expect(loadStudioAssets(db, other.id, spec)).rejects.toThrow(/Anexe/);
    await expect(addStudioAsset(db, project.id, "photo", bytes, "", "body", false)).rejects.toThrow();
    await expect(addStudioAsset(db, project.id, "font", Buffer.from("fake"), "Fonte", "body", true)).rejects.toThrow(/WOFF2/);
    for (const path of ["../secret.txt", "/secret.txt", "assets/../../secret.txt", "C:\\secret.txt"]) expect(() => assertExportPath(path)).toThrow();
    expect(() => versionSpec(db, other.id, "00000000-0000-4000-8000-000000000000")).toThrow(/Versão/);
    const briefing = exportBriefing({ ...spec, source: { ...spec.source, embedApiKey: "FAKE_PUBLIC_KEY_NOT_FOR_BRIEFING" } }, ["index.html"]);
    expect(briefing).toContain("Não inventar"); expect(briefing).not.toContain("FAKE_PUBLIC_KEY_NOT_FOR_BRIEFING");
  });
});


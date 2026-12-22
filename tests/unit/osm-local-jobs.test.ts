import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pausedCatalogJob } from "../helpers/catalog-job";
import { startCatalogJob, cancelCatalogJob, catalogStatus } from "../../lib/osm-local/jobs";
import { atomicJson, localRoot } from "../../lib/osm-local/files";
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
it("detects interruption from a released lock even when the former PID has been reused", async () => {
  const data = await mkdtemp(join(tmpdir(), "local-job-stale-")); dirs.push(data); const job = await pausedCatalogJob(data);
  await atomicJson(await localRoot(data), "ui-norte.json", { ...job, state: "running", ownerPid: process.ppid });
  const status = await catalogStatus("norte", data);
  expect(status.active).toBe(false); expect(status.job?.state).toBe("paused");
});
it("resumes in a real child process, exposes progress, prevents overlap and publishes the catalog", async () => {
  const data = await mkdtemp(join(tmpdir(), "local-job-")); dirs.push(data); await pausedCatalogJob(data);
  const job = await startCatalogJob("norte", "resume", data); expect(job.state).toBe("running");
  await expect(startCatalogJob("norte", "resume", data)).rejects.toThrow(/Já existe/);
  await vi.waitFor(async () => { const status = await catalogStatus("norte", data); expect(status.active).toBe(false); expect(status.job?.state).toBe("completed"); expect(status.catalog?.counts.resolved).toBe(3); }, { timeout: 15000, interval: 100 });
}, 20000);
it("cancels a real worker and resumes from the retained plan without network calls", async () => {
  const data = await mkdtemp(join(tmpdir(), "local-job-cancel-")); dirs.push(data); await pausedCatalogJob(data);
  await startCatalogJob("norte", "resume", data); await cancelCatalogJob("norte", data);
  await vi.waitFor(async () => { const s = await catalogStatus("norte", data); expect(s.active).toBe(false); expect(s.job?.state).toBe("paused"); }, { timeout: 15000, interval: 100 });
  await startCatalogJob("norte", "resume", data);
  await vi.waitFor(async () => { const s = await catalogStatus("norte", data); expect(s.active).toBe(false); expect(s.job?.state).toBe("completed"); }, { timeout: 15000, interval: 100 });
}, 35000);


import { writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { fixturePbf } from "./osm-pbf";
import { atomicJson, directory, localRoot } from "../../lib/osm-local/files";
import type { Region } from "../../lib/osm-local/model";
import { jobSchema } from "../../lib/osm-local/job-model";
export async function pausedCatalogJob(data: string, region: Region = "norte") {
  const root = await localRoot(data), bytes = fixturePbf(9007199254740993n, false, "Restaurante FICTÍCIO de validação");
  const md5 = createHash("md5").update(bytes).digest("hex"), folder = await directory(root, `downloads/${region}`);
  await writeFile(folder + `/${region}-${md5}.pbf`, bytes);
  const job = jobSchema.parse({ id: randomUUID(), region, state: "paused", stage: "download", current: bytes.length, total: bytes.length, freeBytes: 10 * 1024 ** 3, createdAt: Date.now(), updatedAt: Date.now(), ownerPid: process.pid, plan: { region, url: `https://download.geofabrik.de/south-america/brazil/${region}-261031.osm.pbf`, bytes: bytes.length, md5, etag: '"fixture"' } });
  await atomicJson(root, `ui-${region}.json`, job); return job;
}


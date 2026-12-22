import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, stat, statfs } from "node:fs/promises";
import { resolveWithin } from "../security/path-guard";
import { manifestSchema, regionSchema, type CatalogManifest, type Region } from "./model";
import { z } from "zod";
export async function localRoot(data: string) { await mkdir(data, { recursive: true }); const root = await resolveWithin(data, "osm-local"); await mkdir(root, { recursive: true }); return root; }
export async function directory(root: string, relative: string) { const path = await resolveWithin(root, relative); await mkdir(path, { recursive: true }); return path; }
export async function freeBytes(path: string) { const s = await statfs(path); return s.bavail * s.bsize; }
export async function requireSpace(path: string, bytes: number, getFree = () => freeBytes(path)) { const free = await getFree(); if (free < bytes) throw new Error(`Espaço insuficiente: necessários ${Math.ceil(bytes / 1024 ** 2)} MiB, livres ${Math.floor(free / 1024 ** 2)} MiB.`); return free; }
export async function hashFile(file: string, signal?: AbortSignal) {
  const md5 = createHash("md5"), sha256 = createHash("sha256");
  const stream = createReadStream(file, { ...(signal ? { signal } : {}) });
  for await (const chunk of stream) { signal?.throwIfAborted(); md5.update(chunk); sha256.update(chunk); }
  return { md5: md5.digest("hex"), sha256: sha256.digest("hex") };
}
export async function readJson(root: string, name: string) {
  const path = await resolveWithin(root, name); if ((await stat(path)).size > 65536) throw new Error("Manifesto local excede o limite.");
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}
export async function atomicJson(root: string, name: string, value: unknown, signal?: AbortSignal) {
  const target = await resolveWithin(root, name), temp = await resolveWithin(root, `${name}.${randomUUID()}.tmp`), file = await open(temp, "wx", 0o600);
  try { await file.writeFile(JSON.stringify(value, null, 2) + "\n"); await file.sync(); } finally { await file.close(); }
  // One rename on the same filesystem; never unlink the old pointer or a catalog.
  signal?.throwIfAborted(); await rename(temp, target);
}
const pointerSchema = z.object({ buildId: z.uuid(), manifestHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export async function readActive(root: string, region: Region): Promise<{ manifest: CatalogManifest; path: string } | null> {
  regionSchema.parse(region);
  let pointer: z.infer<typeof pointerSchema>;
  try { pointer = pointerSchema.parse(await readJson(root, `active-${region}.json`)); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  const snapshot = await resolveWithin(root, `snapshots/${pointer.buildId}`), manifestFile = await resolveWithin(snapshot, "manifest.json");
  const manifest = manifestSchema.parse(await readJson(snapshot, "manifest.json"));
  if ((await hashFile(manifestFile)).sha256 !== pointer.manifestHash) throw new Error("Checksum do manifesto ativo não confere.");
  if (manifest.region !== region || manifest.buildId !== pointer.buildId) throw new Error("Identidade do catálogo ativo diverge.");
  const path = await resolveWithin(snapshot, manifest.database.file); if ((await stat(path)).size !== manifest.database.bytes) throw new Error("Tamanho do catálogo ativo diverge.");
  return { manifest, path };
}
export async function activate(root: string, manifest: CatalogManifest, signal?: AbortSignal) {
  manifestSchema.parse(manifest);
  const snapshot = await resolveWithin(root, `snapshots/${manifest.buildId}`);
  const manifestPath = await resolveWithin(snapshot, "manifest.json");
  const hash = (await hashFile(manifestPath)).sha256;
  const stored = manifestSchema.parse(await readJson(snapshot, "manifest.json"));
  if (JSON.stringify(stored) !== JSON.stringify(manifest)) throw new Error("Manifesto a publicar diverge do arquivo validado.");
  if ((await hashFile(await resolveWithin(snapshot, "catalog.sqlite"))).sha256 !== manifest.database.sha256) throw new Error("Checksum do novo catálogo não confere.");
  const old = await readActive(root, manifest.region);
  if (old) await atomicJson(root, `previous-${manifest.region}.json`, { buildId: old.manifest.buildId, manifestHash: (await hashFile(await resolveWithin(root, `snapshots/${old.manifest.buildId}/manifest.json`))).sha256 });
  signal?.throwIfAborted(); await atomicJson(root, `active-${manifest.region}.json`, { buildId: manifest.buildId, manifestHash: hash }, signal);
}


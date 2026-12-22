import { randomBytes } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { resolveWithin } from "./path-guard";

let secretPromise: Promise<Buffer> | undefined;

export function getDataDirectory() {
  const configured = process.env.LEADSITE_DATA_DIR;
  return configured ? (isAbsolute(configured) ? configured : resolve(/*turbopackIgnore: true*/ process.cwd(), configured)) : join(process.cwd(), "data");
}

export async function readAppSecret(): Promise<Buffer> {
  secretPromise ??= createOrReadSecret();
  try {
    return await secretPromise;
  } catch (error) {
    secretPromise = undefined;
    throw error;
  }
}

async function createOrReadSecret(): Promise<Buffer> {
  const directory = getDataDirectory();
  await mkdir(directory, { recursive: true });
  const path = await resolveWithin(directory, ".secret");
  try {
    const existing = await readFile(path);
    if (existing.length !== 32) throw new Error("O segredo local está corrompido.");
    return existing;
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }

  const generated = randomBytes(32);
  try {
    const handle = await open(path, "wx", 0o600);
    try {
      await handle.writeFile(generated);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return generated;
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
    const existing = await readFile(path);
    if (existing.length !== 32) throw new Error("O segredo local está corrompido.");
    return existing;
  }
}

function isMissingFile(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isAlreadyExists(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}


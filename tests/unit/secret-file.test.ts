import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function createTemporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "leadsite-secret-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function loadSecretModule() {
  vi.resetModules();
  return import("../../lib/security/secret-file");
}

describe("local application secret file", () => {
  it("resolves absolute, relative, and default data directories", async () => {
    const directory = await createTemporaryDirectory();
    const { getDataDirectory } = await loadSecretModule();
    vi.stubEnv("LEADSITE_DATA_DIR", directory);
    expect(getDataDirectory()).toBe(directory);
    vi.stubEnv("LEADSITE_DATA_DIR", "relative-leadsite-data");
    expect(getDataDirectory()).toBe(resolve(process.cwd(), "relative-leadsite-data"));
    vi.stubEnv("LEADSITE_DATA_DIR", "");
    expect(getDataDirectory()).toBe(join(process.cwd(), "data"));
  });

  it("creates one random 32-byte secret and reuses it", async () => {
    const directory = await createTemporaryDirectory();
    vi.stubEnv("LEADSITE_DATA_DIR", directory);
    const { readAppSecret } = await loadSecretModule();
    const first = await readAppSecret();
    const second = await readAppSecret();
    const saved = await readFile(join(directory, ".secret"));
    expect(first).toHaveLength(32);
    expect(second).toEqual(first);
    expect(saved).toEqual(first);
    if (process.platform !== "win32") expect((await stat(join(directory, ".secret"))).mode & 0o777).toBe(0o600);
  });

  it("rejects a corrupt existing secret and permits a later retry", async () => {
    const directory = await createTemporaryDirectory();
    vi.stubEnv("LEADSITE_DATA_DIR", directory);
    await writeFile(join(directory, ".secret"), Buffer.alloc(31));
    const { readAppSecret } = await loadSecretModule();
    await expect(readAppSecret()).rejects.toThrow("corrompido");
    await writeFile(join(directory, ".secret"), Buffer.alloc(32, 7));
    await expect(readAppSecret()).resolves.toEqual(Buffer.alloc(32, 7));
  });

  it.each([32, 31])("uses a concurrently created secret of %i bytes after an exclusive-create race", async (size) => {
    const directory = await createTemporaryDirectory();
    vi.stubEnv("LEADSITE_DATA_DIR", directory);
    const secretPath = join(directory, ".secret");
    const expected = Buffer.alloc(size, 13);
    await writeFile(secretPath, expected);
    let firstRead = true;
    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const original = await importOriginal<typeof import("node:fs/promises")>();
      const readFile = async (...args: Parameters<typeof original.readFile>) => {
        if (String(args[0]) === secretPath && firstRead) {
          firstRead = false;
          throw Object.assign(new Error("not found before concurrent write"), { code: "ENOENT" });
        }
        return original.readFile(...args);
      };
      const open = (...args: Parameters<typeof original.open>) => {
        if (String(args[0]) === secretPath && args[1] === "wx") {
          return Promise.reject(Object.assign(new Error("file already created"), { code: "EEXIST" }));
        }
        return original.open(...args);
      };
      return { ...original, readFile, open } as unknown as typeof original;
    });
    const { readAppSecret } = await import("../../lib/security/secret-file");
    if (size === 32) {
      await expect(readAppSecret()).resolves.toEqual(expected);
    } else {
      await expect(readAppSecret()).rejects.toThrow("corrompido");
    }
    vi.doUnmock("node:fs/promises");
  });
});


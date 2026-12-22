import Database from "better-sqlite3";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../lib/db";
import { applyMigrations } from "../../lib/db/migrate";
import { defaultSettings, getAppSettings, saveAppSettings } from "../../lib/db/settings-store";

const temporaryDirectories: string[] = [];
afterEach(async () => Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true }))));

describe("SQLite migrations and settings", () => {
  it("applies the initial schema idempotently and persists validated settings", async () => {
    const database = await openDatabase(":memory:");
    try {
      await applyMigrations(database.native, {
        databasePath: ":memory:",
        dataDirectory: tmpdir(),
        rootDirectory: process.cwd(),
      });
      const saved = { ...defaultSettings, agencyName: "Estúdio Local", agencyCity: "Curitiba", onboardingComplete: true };
      await saveAppSettings(saved, database);
      const loaded = await getAppSettings(database);
      expect(loaded.settings).toEqual(saved);
      expect(loaded.pinEnabled).toBe(false);
      const tables = database.native.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
      expect(tables.map(({ name }) => name)).toContain("site_versions");
      expect(tables.map(({ name }) => name)).toContain("leads");
    } finally {
      database.native.close();
    }
  });

  it("backs up an existing database before applying its first managed migration", async () => {
    const directory = await mkdtemp(join(tmpdir(), "leadsite-migration-"));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, "leadsite.db");
    const native = new Database(databasePath);
    native.exec("CREATE TABLE legacy_data (value TEXT NOT NULL); INSERT INTO legacy_data VALUES ('preserved');");
    try {
      await applyMigrations(native, { databasePath, dataDirectory: directory, rootDirectory: process.cwd() });
      const backups = (await readdir(directory)).filter((name) => name.startsWith("leadsite-before-0001_initial"));
      expect(backups).toHaveLength(1);
      const backup = new Database(join(directory, backups[0] ?? ""));
      expect(backup.prepare("SELECT value FROM legacy_data").get()).toEqual({ value: "preserved" });
      backup.close();
    } finally {
      native.close();
    }
  });
});


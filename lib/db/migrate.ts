import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolveWithin } from "../security/path-guard";

type MigrationOptions = { databasePath: string; dataDirectory: string; rootDirectory: string };

export async function applyMigrations(database: Database.Database, options: MigrationOptions) {
  database.pragma("foreign_keys = ON");
  const existingTables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  database.exec("CREATE TABLE IF NOT EXISTS _schema_migrations (name TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)");
  const migrationDirectory = await resolveWithin(options.rootDirectory, "lib/db/migrations");
  const names = (await readdir(migrationDirectory)).filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/.test(name)).sort();

  for (const name of names) {
    const applied = database.prepare("SELECT 1 FROM _schema_migrations WHERE name = ?").get(name);
    if (applied) continue;
    if (existingTables.length > 0 && options.databasePath !== ":memory:") {
      await backupBeforeMigration(database, options, name);
    }
    const migrationPath = await resolveWithin(migrationDirectory, name);
    const sql = await readFile(migrationPath, "utf8");
    const apply = database.transaction(() => {
      database.exec(sql);
      database.prepare("INSERT INTO _schema_migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
    });
    apply.immediate();
  }
}

async function backupBeforeMigration(database: Database.Database, options: MigrationOptions, migrationName: string) {
  await mkdir(options.dataDirectory, { recursive: true });
  const safeSource = await resolveWithin(options.dataDirectory, options.databasePath);
  const timestamp = new Date().toISOString().replaceAll(/[-:.TZ]/g, "");
  const backupName = `leadsite-before-${migrationName}-${timestamp}-${randomUUID().slice(0, 8)}.db`;
  const backupPath = await resolveWithin(options.dataDirectory, backupName);
  const sourceInfo = await database.prepare("PRAGMA database_list").all() as { name: string; file: string }[];
  if (sourceInfo.find((entry) => entry.name === "main")?.file !== safeSource) return;
  database.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
}


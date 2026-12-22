import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { applyMigrations } from "./migrate";
import { refreshLegacyScores } from "../scoring/refresh-policy";
import * as schema from "./schema";
import { getDataDirectory, readAppSecret } from "../security/secret-file";
import { resolveWithin } from "../security/path-guard";

export type AppDatabase = {
  native: Database.Database;
  orm: ReturnType<typeof drizzle<typeof schema>>;
};

let databasePromise: Promise<AppDatabase> | undefined;
let databaseClosingPromise: Promise<void> | undefined;

export async function getDatabase(): Promise<AppDatabase> {
  if (databaseClosingPromise) await databaseClosingPromise;
  databasePromise ??= openLocalDatabase();
  try {
    return await databasePromise;
  } catch (error) {
    databasePromise = undefined;
    throw error;
  }
}

export async function initializeStorage() {
  await readAppSecret();
  await getDatabase();
}

export async function openDatabase(databasePath = join(getDataDirectory(), "leadsite.db"), dataDirectory = getDataDirectory()): Promise<AppDatabase> {
  await mkdir(dataDirectory, { recursive: true });
  const safeDatabasePath = databasePath === ":memory:" ? databasePath : await resolveWithin(dataDirectory, databasePath);
  const native = new Database(safeDatabasePath);
  native.pragma("journal_mode = WAL");
  await applyMigrations(native, {
    databasePath: safeDatabasePath,
    dataDirectory,
    rootDirectory: process.cwd(),
  });
  refreshLegacyScores(native);
  return { native, orm: drizzle(native, { schema }) };
}

export function closeDatabaseForTests() {
  void closeDatabase();
}

export async function closeDatabase() {
  if (databaseClosingPromise) return databaseClosingPromise;
  const current = databasePromise;
  if (!current) return;
  databaseClosingPromise = (async () => {
    const database = await current;
    database.native.close();
    databasePromise = undefined;
  })();
  try { await databaseClosingPromise; }
  finally { databaseClosingPromise = undefined; }
}

async function openLocalDatabase() {
  const dataDirectory = getDataDirectory();
  await mkdir(dataDirectory, { recursive: true });
  const databasePath = await resolveWithin(dataDirectory, "leadsite.db");
  const database = await openDatabase(databasePath, dirname(databasePath));
  database.native.prepare("UPDATE site_messages SET state = 'failed', reply = 'O aplicativo foi reiniciado durante a geração. A versão anterior foi preservada; tente novamente.' WHERE state = 'running'").run();
  return database;
}


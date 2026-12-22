import { copyFile, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { getDatabase, closeDatabase } from "@/lib/db";
import { getDataDirectory } from "@/lib/security/secret-file";
import { resolveWithin } from "@/lib/security/path-guard";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { z } from "zod";
import { mergeGoogleUsageFromBackup } from "@/lib/providers/google/budget";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create") }).strict(),
  z.object({ action: z.literal("restore"), backupId: z.string().regex(/^\d{4}-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/) }).strict(),
]);
const backupsDirectory = "backups";
const backupNamePattern = /^\d{4}-\d{2}-\d{2}-\d{4}(?:-\d{2})?$/;

export async function getBackups() {
  const dataDirectory = getDataDirectory();
  const root = await resolveWithin(dataDirectory, backupsDirectory);
  await mkdir(root, { recursive: true });
  const items = [];
  for (const name of await readdir(root)) {
    if (!backupNamePattern.test(name)) continue;
    const directory = await resolveWithin(root, name);
    const metadata = await lstat(directory).catch(() => null);
    if (!metadata?.isDirectory() || metadata.isSymbolicLink()) continue;
    const databasePath = await resolveWithin(directory, "leadsite.db");
    const exists = await lstat(databasePath).then((info) => info.isFile() && !info.isSymbolicLink()).catch(() => false);
    if (exists) items.push({ id: name, createdAt: name.slice(0, 16) });
  }
  return items.sort((a, b) => b.id.localeCompare(a.id));
}

export async function handleBackupRequest(request: Request) {
  try {
    const input = await parseJsonBody(request, actionSchema);
    if (input.action === "create") return Response.json({ backup: await createBackup() }, { status: 201, headers: noStore() });
    await restoreBackup(input.backupId);
    return Response.json({ restored: true }, { headers: noStore() });
  } catch (error) {
    return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
      : error instanceof z.ZodError ? errorResponse(400, "invalid_backup_action", "Confira a operação de backup/restauração.")
      : error instanceof Error && error.message === "Backup não encontrado."
        ? errorResponse(404, "backup_not_found", error.message)
        : errorResponse(500, "backup_failed", "Não foi possível concluir o backup ou a restauração.");
  }
}

async function createBackup() {
  const dataDirectory = getDataDirectory();
  const root = await resolveWithin(dataDirectory, backupsDirectory);
  await mkdir(root, { recursive: true });
  const base = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  let id = base;
  for (let suffix = 1; await exists(await resolveWithin(root, id)); suffix += 1) id = `${base}-${String(suffix).padStart(2, "0")}`;
  const backupDirectory = await resolveWithin(root, id);
  await mkdir(backupDirectory, { recursive: true });
  const backupDatabase = await resolveWithin(backupDirectory, "leadsite.db");
  const database = await getDatabase();
  database.native.exec(`VACUUM INTO '${backupDatabase.replaceAll("'", "''")}'`);
  const sitesDirectory = await resolveWithin(dataDirectory, "sites");
  const backupSites = await resolveWithin(backupDirectory, "sites");
  await mkdir(backupSites, { recursive: true });
  if (await exists(sitesDirectory)) await copyTree(sitesDirectory, backupSites, dataDirectory, dataDirectory);
  return { id, createdAt: id.slice(0, 16) };
}

async function restoreBackup(id: string) {
  if (!backupNamePattern.test(id)) throw new ApiError(400, "invalid_backup_id", "O identificador do backup é inválido.");
  const dataDirectory = getDataDirectory();
  const backupRoot = await resolveWithin(dataDirectory, backupsDirectory);
  const backupDirectory = await resolveWithin(backupRoot, id);
  const backupMetadata = await lstat(backupDirectory).catch(() => null);
  if (!backupMetadata?.isDirectory() || backupMetadata.isSymbolicLink()) throw new Error("Backup não encontrado.");
  const backupDatabase = await resolveWithin(backupDirectory, "leadsite.db");
  const databaseMetadata = await lstat(backupDatabase).catch(() => null);
  if (!databaseMetadata?.isFile() || databaseMetadata.isSymbolicLink()) throw new Error("Backup não encontrado.");
  await closeDatabase();
  const database = await getDatabase();
  const attachedPath = backupDatabase.replaceAll("'", "''");
  database.native.exec(`ATTACH DATABASE '${attachedPath}' AS restore_source`);
  try {
    database.native.pragma("foreign_keys = OFF");
    const sourceTables = database.native.prepare("SELECT name FROM restore_source.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    const currentTables = database.native.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    const sourceNames = new Set(sourceTables.map(({ name }) => name));
    const names = currentTables.map(({ name }) => name).filter((name) => !["_schema_migrations", "google_usage", "google_confirmations"].includes(name));
    const restore = database.native.transaction(() => {
      for (const name of names) database.native.exec(`DELETE FROM main.${quoteIdentifier(name)}`);
      for (const name of names) {
        if (!sourceNames.has(name)) continue;
        const targetColumns = database.native.prepare(`PRAGMA main.table_info(${quoteString(name)})`).all() as { name: string }[];
        const sourceColumns = database.native.prepare(`PRAGMA restore_source.table_info(${quoteString(name)})`).all() as { name: string }[];
        const sourceColumnNames = new Set(sourceColumns.map(({ name: column }) => column));
        const columns = targetColumns.map(({ name: column }) => column).filter((column) => sourceColumnNames.has(column));
        if (!columns.length) continue;
        const list = columns.map(quoteIdentifier).join(", ");
        database.native.exec(`INSERT INTO main.${quoteIdentifier(name)} (${list}) SELECT ${list} FROM restore_source.${quoteIdentifier(name)}`);
      }
      mergeGoogleUsageFromBackup(database);
    });
    restore();
  } finally {
    database.native.pragma("foreign_keys = ON");
    database.native.exec("DETACH DATABASE restore_source");
  }

  const currentSites = await resolveWithin(dataDirectory, "sites");
  await rm(currentSites, { recursive: true, force: true });
  const backupSites = await resolveWithin(backupDirectory, "sites");
  await mkdir(currentSites, { recursive: true });
  if (await exists(backupSites)) await copyTree(backupSites, currentSites, backupDirectory, dataDirectory);
  await closeDatabase();
  await getDatabase();
}

async function copyTree(source: string, target: string, sourceRoot: string, targetRoot: string) {
  const safeSource = await resolveWithin(sourceRoot, source);
  const safeTarget = await resolveWithin(targetRoot, target);
  await mkdir(safeTarget, { recursive: true });
  for (const name of await readdir(safeSource)) {
    const from = await resolveWithin(sourceRoot, join(safeSource, name));
    const to = await resolveWithin(targetRoot, join(safeTarget, name));
    const metadata = await lstat(from);
    if (metadata.isSymbolicLink()) throw new Error("A pasta de sites contém um link simbólico.");
    if (metadata.isDirectory()) await copyTree(from, to, sourceRoot, targetRoot);
    else if (metadata.isFile()) await copyFile(from, to);
  }
}

async function exists(path: string) { return lstat(path).then(() => true).catch(() => false); }
function noStore() { return { "Cache-Control": "no-store" }; }
function quoteIdentifier(value: string) { return `"${value.replaceAll('"', '""')}"`; }
function quoteString(value: string) { return `"${value.replaceAll('"', '""')}"`; }


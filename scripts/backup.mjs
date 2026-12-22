import Database from "better-sqlite3";
import { copyFile, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { join, resolve, relative, sep } from "node:path";

const requestedDataDirectory = resolve(process.env.LEADSITE_DATA_DIR || join(process.cwd(), "data"));
await mkdir(requestedDataDirectory, { recursive: true });
const dataDirectory = await realpath(requestedDataDirectory);
const databasePath = await verifyPath(dataDirectory, join(dataDirectory, "leadsite.db"));
const backupRoot = await verifyPath(dataDirectory, join(dataDirectory, "backups"));
const within = (root, path) => {
  const rel = relative(root, path);
  if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(path) !== path) throw new Error("Caminho de backup fora da pasta local permitida.");
  return path;
};
const date = new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "");
await mkdir(backupRoot, { recursive: true });
await verifyPath(dataDirectory, backupRoot);
let id = date;
for (let suffix = 1; await exists(join(backupRoot, id)); suffix += 1) id = `${date}-${String(suffix).padStart(2, "0")}`;
const target = within(backupRoot, join(backupRoot, id));
await mkdir(target, { recursive: true });
await verifyPath(backupRoot, target);
const database = new Database(databasePath);
try { database.exec(`VACUUM INTO '${join(target, "leadsite.db").replaceAll("'", "''")}'`); }
finally { database.close(); }
await copyTree(join(dataDirectory, "sites"), join(target, "sites")).catch((error) => {
  if (error?.code !== "ENOENT") throw error;
});
process.stdout.write(`Backup local criado em ${target}\n`);

async function exists(path) { return lstat(path).then(() => true).catch((error) => error?.code === "ENOENT" ? false : Promise.reject(error)); }
async function verifyPath(root, path) {
  const safeRoot = await realpath(root);
  const target = resolve(path);
  const rel = relative(safeRoot, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || resolve(target) !== target) throw new Error("Caminho de backup fora da pasta local permitida.");
  let cursor = target;
  while (true) {
    try {
      const metadata = await lstat(cursor);
      const resolved = await realpath(cursor);
      const resolvedRel = relative(safeRoot, resolved);
      if (metadata.isSymbolicLink() || resolvedRel === ".." || resolvedRel.startsWith(`..${sep}`)) throw new Error("O caminho de backup contém um link simbólico inseguro.");
      return target;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      const parent = resolve(cursor, "..");
      if (parent === cursor) throw new Error("Não foi possível validar o caminho do backup.");
      cursor = parent;
    }
  }
}
async function copyTree(source, destination) {
  const metadata = await lstat(source);
  if (metadata.isSymbolicLink()) throw new Error("A pasta de sites contém um link simbólico.");
  if (!metadata.isDirectory()) return;
  await mkdir(destination, { recursive: true });
  for (const name of await readdir(source)) {
    const from = join(source, name);
    const to = join(destination, name);
    const child = await lstat(from);
    if (child.isSymbolicLink()) throw new Error("A pasta de sites contém um link simbólico.");
    if (child.isDirectory()) await copyTree(from, to);
    else if (child.isFile()) await copyFile(from, to);
  }
}


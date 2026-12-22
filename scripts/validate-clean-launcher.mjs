import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, copyFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir, networkInterfaces } from "node:os";
import { createConnection } from "node:net";
import { join, dirname, relative, isAbsolute } from "node:path";
import { chromium } from "playwright";

if (process.platform !== "win32") throw new Error("Este ensaio verifica iniciar.bat no Windows.");
const root = await realpath(process.cwd());
const target = await mkdtemp(join(tmpdir(), "leadsite clean release-"));
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const additions = ["playwright.demo.config.ts", "tests/release-demo/demo.spec.ts", "tests/unit/analysis-cancellation.test.ts", "scripts/validate-clean-launcher.mjs"];
for (const file of [...new Set([...tracked, ...additions])]) {
  const source = await realpath(join(root, file));
  const local = relative(root, source);
  if (isAbsolute(local) || local === ".." || local.startsWith("..\\") || local.startsWith("../")) throw new Error("Arquivo fora do checkout.");
  const destination = join(target, file);
  const within = relative(target, destination);
  if (isAbsolute(within) || within.startsWith("..")) throw new Error("Destino fora da pasta limpa.");
  await mkdir(dirname(destination), { recursive: true }); await copyFile(source, destination);
}
const started = Date.now();
const child = spawn("cmd.exe", ["/d", "/c", "iniciar.bat"], {
  cwd: target, env: { ...process.env, LEADSITE_DATA_DIR: join(target, "data"), PORT: "3236", LEADSITE_NO_BROWSER: "1" }, windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
const record = chunk => { output += chunk.toString(); process.stdout.write(chunk); };
child.stdout.on("data", record); child.stderr.on("data", record);
child.on("error", error => { output += error.message; });
let browser;
try {
  let ready = false;
  while (Date.now() - started < 900_000) {
    if (child.exitCode !== null) throw new Error(`Launcher encerrou com ${child.exitCode}.`);
    try { const response = await fetch("http://127.0.0.1:3236", { signal: AbortSignal.timeout(500) }); ready = response.ok; } catch { /* instalação/build ainda em execução */ }
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error("Launcher não respondeu em 15 minutos.");
  const sqlite = JSON.parse(execFileSync(process.execPath, ["-e", "const D=require('better-sqlite3'); const d=new D(':memory:'); d.exec('CREATE TABLE probe(value INTEGER); INSERT INTO probe VALUES(1)'); if(d.prepare('SELECT value FROM probe').get().value!==1)process.exit(1); console.log(JSON.stringify({version:d.prepare('select sqlite_version() v').get().v,readWrite:true})); d.close();"], { cwd: target, encoding: "utf8", windowsHide: true }));
  browser = await chromium.launch(); const page = await browser.newPage();
  await page.goto("http://127.0.0.1:3236");
  await page.getByRole("heading", { name: "Conte um pouco sobre sua agência" }).waitFor();
  let addresses = null;
  try { addresses = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-NetTCPConnection -LocalPort 3236 -State Listen | Select-Object -ExpandProperty LocalAddress"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim().split(/\s+/); } catch { /* CIM pode não enxergar listeners neste runtime; os probes TCP abaixo continuam obrigatórios. */ }
  if (addresses?.some(address => address !== "127.0.0.1")) throw new Error("Listener fora do loopback.");
  const nonLoopbackProbes = [];
  for (const entry of Object.values(networkInterfaces()).flat().filter(entry => entry?.family === "IPv4" && !entry.internal)) {
    const connected = await new Promise(resolve => {
      const socket = createConnection({ host: entry.address, port: 3236 });
      const finish = result => { socket.destroy(); resolve(result); };
      socket.once("connect", () => finish(true)); socket.once("error", () => finish(false)); socket.setTimeout(1000, () => finish(false));
    });
    nonLoopbackProbes.push({ address: entry.address, connected });
    if (connected) throw new Error("Servidor alcançável fora de loopback.");
  }
  await page.screenshot({ path: join(root, "tests/e2e/__screens__/final-clean-launcher-1280.png") });
  await writeFile(join(root, "data/final-clean-launcher.json"), JSON.stringify({ checkedAt: new Date().toISOString(), platform: process.platform, node: process.version, cleanFolder: target, nodeModulesInitiallyAbsent: true, buildInitiallyAbsent: true, command: "iniciar.bat", browserAutoOpenDisabledForTest: true, firstUseWizardVisible: true, sqlite, loopbackHttpPassed: true, listenerAddressesFromCim: addresses, nonLoopbackProbes, elapsedMs: Date.now() - started }, null, 2));
} finally {
  await browser?.close();
  if (child.pid && child.exitCode === null) {
    try { execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* processo próprio já encerrou */ }
  }
  await writeFile(join(root, "data/final-clean-launcher-output.log"), output);
}


import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { access, mkdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const preferredPort = process.env.PORT === undefined ? 3210 : Number(process.env.PORT);
if (!Number.isInteger(preferredPort) || preferredPort < 1024 || preferredPort > 65535) throw new Error("PORT deve estar entre 1024 e 65535.");
const port = await findAvailablePort(preferredPort);
const env = { ...process.env, PORT: String(port) };

if (!isSupportedNode()) {
  console.error("O LeadSite requer Node.js 22.22.2, 24.15 ou uma versão LTS mais recente compatível. Instale uma versão LTS e tente novamente.");
  process.exit(1);
}

if (!(await exists(join(root, "node_modules")))) {
  await run("npm", ["ci"]);
}
const { chromium } = await import("playwright");

if (!(await exists(join(root, ".next", "BUILD_ID")))) {
  await run("npm", ["run", "build"]);
}

await askAboutChromium();
const server = spawn(process.execPath, [join(root, "scripts", "start.mjs")], { cwd: root, env, stdio: "inherit", windowsHide: true });
server.on("error", (error) => {
  console.error(`Não foi possível iniciar o LeadSite: ${error.message}`);
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
let desktopClosed = false;
server.on("exit", (code, signal) => { process.exitCode = desktopClosed ? 0 : code ?? (signal ? 1 : 0); });

if (process.env.LEADSITE_DESKTOP === "1" && process.platform === "win32") {
  const { openDesktop, stopOwnedTree } = await import("./windows-desktop.mjs");
  try {
    if (!(await waitForServer(port, server))) throw new Error("Não foi possível iniciar o servidor local.");
    await openDesktop(root, `http://127.0.0.1:${port}`);
    desktopClosed = true;
  } finally { stopOwnedTree(server); }
} else if (process.env.LEADSITE_NO_BROWSER !== "1") {
  const ready = await waitForServer(port, server);
  if (ready) openBrowser(`http://127.0.0.1:${port}`);
}

function isSupportedNode() {
  const [major = 0, minor = 0, patch = 0] = process.versions.node.split(".").map(Number);
  return major >= 26 || (major === 24 && minor >= 15) || (major === 22 && (minor > 22 || (minor === 22 && patch >= 2)));
}

async function exists(path) {
  try { await access(path, constants.F_OK); return true; } catch { return false; }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", windowsHide: true, shell: process.platform === "win32" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} ${args.join(" ")} falhou (${code}).`)));
  });
}

async function askAboutChromium() {
  const marker = join(root, "data", ".chromium-setup-complete");
  if (await exists(marker) || await exists(chromium.executablePath())) return;
  if (!stdin.isTTY) {
    console.info("Chromium do Playwright não instalado; o Estúdio usará as verificações internas.");
    return;
  }
  const readline = createInterface({ input: stdin, output: stdout });
  const answer = await readline.question("Instalar Chromium do Playwright para checagens completas? (s/N) ");
  readline.close();
  await mkdir(join(root, "data"), { recursive: true });
  if (/^s(im)?$/i.test(answer.trim())) await run("npx", ["playwright", "install", "chromium"]);
  else console.info("Chromium não instalado; o Estúdio usará as verificações internas.");
  await writeFile(marker, "configurado\n", { flag: "w" });
}

async function findAvailablePort(start) {
  for (let candidate = start; candidate < Math.min(start + 100, 65536); candidate += 1) {
    const available = await new Promise((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(false));
      probe.listen(candidate, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (available) return candidate;
  }
  throw new Error(`Não foi encontrada uma porta livre a partir de ${start}.`);
}

async function waitForServer(serverPort, child) {
  const url = `http://127.0.0.1:${serverPort}`;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) return false;
    try { if ((await fetch(url)).ok) return true; } catch { /* servidor ainda iniciando */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.error("O servidor não respondeu em 30 segundos. Confira as mensagens acima.");
  return false;
}

function openBrowser(url) {
  if (process.platform === "win32") spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  else if (process.platform === "darwin") spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
  else spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}


import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const nextCli = join(root, "node_modules", "next", "dist", "bin", "next");
const port = Number(process.env.PORT ?? 3210);

if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error("PORT precisa ser um número entre 1024 e 65535.");
  process.exit(1);
}

const server = spawn(process.execPath, [nextCli, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: root,
  env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: String(port) },
  stdio: "inherit",
  windowsHide: true,
});

server.on("error", (error) => {
  console.error(`Não foi possível iniciar o LeadSite: ${error.message}`);
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}

server.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});


import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const demoName = process.env.LEADSITE_DEMO_NAME ?? "demo";
if (!/^demo(?:-[a-zA-Z0-9_-]{1,80})?$/.test(demoName)) throw new Error("Nome de demonstração inválido.");
const root = fileURLToPath(new URL("../", import.meta.url));
const seeded = await new Promise((resolve, reject) => { const child = spawn(process.execPath, ["--import", "tsx", join(root, "scripts/seed-demo.ts")], { cwd: root, stdio: "inherit", windowsHide: true }); child.on("error", reject); child.on("exit", resolve); });
if (seeded !== 0) process.exit(1);
const child = spawn(process.execPath, [join(root, "scripts/launch.mjs")], { cwd: root, env: { ...process.env, LEADSITE_DATA_DIR: join(root, "data", demoName) }, stdio: "inherit", windowsHide: true });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => { process.exitCode = code ?? 1; });


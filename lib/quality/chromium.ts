import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

type InstallStatus = "not-installed" | "installing" | "installed" | "failed";
let installStatus: InstallStatus = "not-installed";

export async function getChromiumStatus(): Promise<InstallStatus> {
  try {
    await access(chromium.executablePath());
    installStatus = "installed";
  } catch {
    if (installStatus === "installed") installStatus = "not-installed";
  }
  return installStatus;
}

export async function installChromium(): Promise<InstallStatus> {
  const current = await getChromiumStatus();
  if (current === "installed" || current === "installing") return current;
  const cli = join(process.cwd(), "node_modules", "playwright", "cli.js");
  installStatus = "installing";
  const child = spawn(process.execPath, [cli, "install", "chromium"], { cwd: process.cwd(), stdio: "ignore", windowsHide: true });
  let spawnFailed = false;
  child.once("error", () => { spawnFailed = true; installStatus = "failed"; });
  child.once("exit", (code) => {
    if (!spawnFailed) installStatus = code === 0 ? "installed" : "failed";
  });
  return installStatus;
}


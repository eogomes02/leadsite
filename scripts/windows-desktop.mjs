import { spawn, execFileSync } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

export async function openDesktop(root, url) {
  const candidates = [
    join(process.env.ProgramFiles ?? "C:/Program Files", "Microsoft/Edge/Application/msedge.exe"),
    join(process.env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)", "Microsoft/Edge/Application/msedge.exe"),
    join(process.env.ProgramFiles ?? "C:/Program Files", "Google/Chrome/Application/chrome.exe"),
    join(process.env.ProgramFiles ?? "C:/Program Files", "BraveSoftware/Brave-Browser/Application/brave.exe"),
    chromium.executablePath(),
  ];
  let executable;
  for (const path of candidates) { try { await access(path); executable = path; break; } catch { /* próximo navegador instalado */ } }
  if (!executable) throw new Error("Instale Edge/Chrome/Brave ou o Chromium em Ajustes para abrir a janela do LeadSite.");
  if (!process.env.LOCALAPPDATA) throw new Error("A pasta de aplicativos deste usuário não está disponível.");
  const checkoutId = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16).toUpperCase();
  const profile = join(process.env.LOCALAPPDATA, "LeadSite", `browser-${checkoutId}`); await mkdir(profile, { recursive: true });
  const browser = spawn(executable, [`--app=${url}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-background-mode"], { windowsHide: false, stdio: "ignore" });
  await new Promise((resolve, reject) => { browser.once("spawn", resolve); browser.once("error", reject); });
  const decorate = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "scripts/windows.ps1"), "-Mode", "Window", "-BrowserProcessId", String(browser.pid)], { windowsHide: true, stdio: "inherit" });
  try { await new Promise((resolve, reject) => { decorate.once("error", reject); decorate.once("exit", code => code === 0 ? resolve() : reject(new Error("Não foi possível configurar a janela do LeadSite."))); }); }
  finally { stopOwnedTree(browser); }
}

export function stopOwnedTree(child) {
  if (child.pid && child.exitCode === null) { try { execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* processo próprio já encerrou */ } }
}


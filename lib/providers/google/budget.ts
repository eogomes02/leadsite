import { createHash, randomBytes } from "node:crypto";
import type { AppDatabase } from "@/lib/db";
import { ApiError } from "@/lib/security/api";
import { readGoogleSettings, googleKeyConfigured } from "./settings";

export const GOOGLE_TIMEZONE = "America/Sao_Paulo";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export function googlePeriod(now: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: GOOGLE_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  const month = `${get("year")}-${get("month")}`;
  return { month, day: `${month}-${get("day")}` };
}
export function googleUsage(db: AppDatabase, now = Date.now()) {
  const periods = googlePeriod(now);
  const used = (type: string, key: string) => (db.native.prepare("SELECT requests FROM google_usage WHERE period_type = ? AND period_key = ?").get(type, key) as { requests: number } | undefined)?.requests ?? 0;
  const { settings } = readGoogleSettings(db);
  const monthUsed = used("month", periods.month);
  const dayUsed = used("day", periods.day);
  return { ...periods, monthUsed, dayUsed, monthRemaining: Math.max(0, settings.monthlyLimit - monthUsed), dayRemaining: Math.max(0, settings.dailyLimit - dayUsed), monthlyLimit: settings.monthlyLimit, dailyLimit: settings.dailyLimit, timeZone: GOOGLE_TIMEZONE };
}
function assertAvailable(db: AppDatabase, now: number) {
  const config = readGoogleSettings(db);
  if (!config.settings.enabled) throw new ApiError(409, "google_disabled", "Ative o Google Places em Ajustes para consultar.");
  if (!googleKeyConfigured(db)) throw new ApiError(409, "google_key_required", "Configure sua chave Google em Ajustes.");
  const usage = googleUsage(db, now);
  if (usage.monthRemaining < 1) throw new ApiError(429, "google_monthly_limit", "Teto mensal local do Google atingido. Nenhuma requisição foi enviada.");
  if (usage.dayRemaining < 1) throw new ApiError(429, "google_daily_limit", "Teto diário local do Google atingido. Nenhuma requisição foi enviada.");
  return { config, usage };
}
export function issueGoogleConfirmation(db: AppDatabase, query: string, session: string, now = Date.now()) {
  if (!session) throw new ApiError(403, "session_required", "Abra novamente o aplicativo antes de confirmar a busca.");
  return db.native.transaction(() => {
    const { config, usage } = assertAvailable(db, now);
    db.native.prepare("DELETE FROM google_confirmations WHERE expires_at <= ?").run(now);
    const token = randomBytes(32).toString("base64url");
    db.native.prepare("INSERT INTO google_confirmations (token_hash, session_hash, query_hash, revision, month_key, day_key, month_used, day_used, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(hash(token), hash(session), hash(query), config.revision, usage.month, usage.day, usage.monthUsed, usage.dayUsed, now + 120_000);
    return { token, usage, message: `Esta busca gasta 1 requisição, restam ${usage.monthRemaining} neste mês (${usage.monthRemaining - 1} após esta busca). Restam ${usage.dayRemaining} hoje. Esta busca pode gerar custo na sua conta Google. Confirmar?` };
  }).immediate();
}
export function reserveGoogleRequest(db: AppDatabase, query: string, session: string, token: string, now = Date.now()) {
  return db.native.transaction(() => {
    const { config, usage } = assertAvailable(db, now);
    const confirmation = db.native.prepare("SELECT * FROM google_confirmations WHERE token_hash = ?").get(hash(token)) as {
      session_hash: string; query_hash: string; revision: string; month_key: string; day_key: string; month_used: number; day_used: number; expires_at: number; used_at: number | null;
    } | undefined;
    if (!confirmation || confirmation.used_at !== null || confirmation.expires_at <= now || confirmation.session_hash !== hash(session) || confirmation.query_hash !== hash(query)) throw new ApiError(409, "google_confirmation_required", "Confirme esta busca antes de executar. A confirmação é de uso único e vale por dois minutos.");
    if (confirmation.revision !== config.revision || confirmation.month_key !== usage.month || confirmation.day_key !== usage.day || confirmation.month_used !== usage.monthUsed || confirmation.day_used !== usage.dayUsed) throw new ApiError(409, "google_balance_changed", "O saldo ou os limites mudaram. Confirme novamente antes de gastar uma requisição.");
    db.native.prepare("UPDATE google_confirmations SET used_at = ? WHERE token_hash = ?").run(now, hash(token));
    const increment = db.native.prepare("INSERT INTO google_usage (period_type, period_key, requests) VALUES (?, ?, 1) ON CONFLICT(period_type, period_key) DO UPDATE SET requests = requests + 1");
    increment.run("month", usage.month); increment.run("day", usage.day);
    return googleUsage(db, now);
  }).immediate();
}

export function mergeGoogleUsageFromBackup(db: AppDatabase) {
  const exists = db.native.prepare("SELECT name FROM restore_source.sqlite_master WHERE type = 'table' AND name = 'google_usage'").get();
  if (exists) db.native.exec("INSERT INTO main.google_usage (period_type, period_key, requests) SELECT period_type, period_key, requests FROM restore_source.google_usage WHERE 1 ON CONFLICT(period_type, period_key) DO UPDATE SET requests = MAX(google_usage.requests, excluded.requests)");
  db.native.prepare("DELETE FROM google_confirmations").run();
}


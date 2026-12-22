import { z } from "zod";
import type { AppDatabase } from "../db";
import { encryptSecret, decryptSecret } from "../security/crypto";
import { readAppSecret } from "../security/secret-file";
import { normalizeSafeUrl, isLocalProviderUrl } from "../security/safe-fetch";
export const providerIds = ["none", "ollama", "openai-compat", "openai", "anthropic"] as const;
export const llmSettingsSchema = z.object({ provider: z.enum(providerIds), model: z.string().trim().max(120).refine((value) => !/[\r\n<>]/.test(value)), baseUrl: z.string().max(2000), cloudConsent: z.boolean() }).strict().superRefine((config, ctx) => {
  if (config.provider === "none") return;
  if (!config.model) ctx.addIssue({ code: "custom", message: "Informe o modelo instalado ou disponível na sua conta." });
  try { providerEndpoint(config, false); } catch { ctx.addIssue({ code: "custom", message: "Use URL HTTPS pública ou um servidor local compatível em 127.0.0.1:1234, 8000 ou 8080/v1." }); }
});
export type LLMSettings = z.infer<typeof llmSettingsSchema>;
export const defaultLLMSettings: LLMSettings = { provider: "none", model: "", baseUrl: "", cloudConsent: false };
export function providerEndpoint(config: LLMSettings, models: boolean) {
  if (config.provider === "ollama") return `http://127.0.0.1:11434/api/${models ? "tags" : "chat"}`;
  if (config.provider === "openai") return `https://api.openai.com/v1/${models ? "models" : "chat/completions"}`;
  if (config.provider === "anthropic") return `https://api.anthropic.com/v1/${models ? "models" : "messages"}`;
  const base = new URL(config.baseUrl); if (base.hostname === "localhost") base.hostname = "127.0.0.1";
  base.pathname = `${base.pathname.replace(/\/$/, "")}/${models ? "models" : "chat/completions"}`;
  if (base.search || base.hash) throw new Error("URL base sem query ou fragmento.");
  if (isLocalProviderUrl(base, "openai-compat")) return base.href;
  if (normalizeSafeUrl(base).protocol !== "https:") throw new Error("Use HTTPS.");
  return base.href;
}
export function readLLMSettings(db: AppDatabase) {
  const row = db.native.prepare("SELECT value FROM settings WHERE key = 'studio_llm'").get() as { value: string } | undefined;
  const config = row ? llmSettingsSchema.parse(JSON.parse(row.value)) : defaultLLMSettings;
  return { ...config, keyConfigured: Boolean(db.native.prepare("SELECT key FROM secrets WHERE key = ?").get(`studio_llm_${config.provider}`)) };
}
export async function saveLLMSettings(db: AppDatabase, raw: unknown, key?: string, clear = false, secret?: Uint8Array) {
  const config = llmSettingsSchema.parse(raw), encrypted = key?.trim() ? encryptSecret(z.string().max(5000).parse(key.trim()), secret ?? await readAppSecret()) : null;
  db.native.transaction(() => {
    if (clear) db.native.prepare("DELETE FROM secrets WHERE key = ?").run(`studio_llm_${config.provider}`);
    if (encrypted) db.native.prepare("INSERT INTO secrets (key, ciphertext, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at").run(`studio_llm_${config.provider}`, encrypted, Date.now());
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('studio_llm', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(JSON.stringify(config), Date.now());
  }).immediate();
  return readLLMSettings(db);
}
export async function readLLMKey(db: AppDatabase, provider: string, secret?: Uint8Array) {
  const row = db.native.prepare("SELECT ciphertext FROM secrets WHERE key = ?").get(`studio_llm_${provider}`) as { ciphertext: string } | undefined;
  if (!row) return "";
  try { return decryptSecret(row.ciphertext, secret ?? await readAppSecret()); } catch { throw new Error("Informe novamente a chave do provedor no Estúdio."); }
}


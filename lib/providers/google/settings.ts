import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/security/crypto";
import { readAppSecret } from "@/lib/security/secret-file";
import { normalizeSafeUrl } from "@/lib/security/safe-fetch";
import { ApiError } from "@/lib/security/api";

const policyUrl = z.union([z.literal(""), z.string().max(2000).refine((value) => {
  try { const url = normalizeSafeUrl(value); return url.protocol === "https:" && !url.hostname.endsWith(".local"); } catch { return false; }
}, "Use um endereço HTTPS público.")]);
export const googleSettingsSchema = z.object({
  enabled: z.boolean(), monthlyLimit: z.number().int().min(0).max(100_000), dailyLimit: z.number().int().min(0).max(10_000),
  termsUrl: policyUrl, privacyUrl: policyUrl,
}).strict().refine((value) => !value.enabled || Boolean(value.termsUrl && value.privacyUrl), "Informe os links públicos dos termos e da política de privacidade para ativar o Google.");
export type GoogleSettings = z.infer<typeof googleSettingsSchema>;
export const defaultGoogleSettings: GoogleSettings = { enabled: false, monthlyLimit: 900, dailyLimit: 30, termsUrl: "", privacyUrl: "" };
const configKey = "google_places_settings";
const secretKey = "google_places_api_key";

export function readGoogleSettings(db: AppDatabase) {
  const row = db.native.prepare("SELECT value FROM settings WHERE key = ?").get(configKey) as { value: string } | undefined;
  try {
    const value = z.object({ settings: googleSettingsSchema, revision: z.string() }).parse(JSON.parse(row?.value ?? "null"));
    return value;
  } catch { return { settings: defaultGoogleSettings, revision: "initial" }; }
}
export function googleKeyConfigured(db: AppDatabase) { return Boolean(db.native.prepare("SELECT key FROM secrets WHERE key = ?").get(secretKey)); }
export async function readGoogleKey(db: AppDatabase, secret?: Uint8Array) {
  const row = db.native.prepare("SELECT ciphertext FROM secrets WHERE key = ?").get(secretKey) as { ciphertext: string } | undefined;
  if (!row) throw new ApiError(409, "google_key_required", "Configure sua chave do Google Places em Ajustes.");
  try { return decryptSecret(row.ciphertext, secret ?? await readAppSecret()); }
  catch { throw new ApiError(409, "google_key_unreadable", "Não foi possível abrir a chave Google salva. Informe a chave novamente em Ajustes."); }
}
export async function saveGoogleSettings(input: GoogleSettings, key: string | undefined, clear: boolean, database?: AppDatabase, secret?: Uint8Array) {
  const settings = googleSettingsSchema.parse(input);
  const db = database ?? await getDatabase();
  const value = key?.trim();
  if (value && !/^[A-Za-z0-9_-]{20,200}$/.test(value)) throw new ApiError(400, "invalid_google_key", "Confira o formato da chave Google.");
  if (settings.enabled && !value && (clear || !googleKeyConfigured(db))) throw new ApiError(409, "google_key_required", "Informe uma chave para ativar o Google Places.");
  const encrypted = value ? encryptSecret(value, secret ?? await readAppSecret()) : null;
  db.native.transaction(() => {
    if (clear) db.native.prepare("DELETE FROM secrets WHERE key = ?").run(secretKey);
    if (encrypted) db.native.prepare("INSERT INTO secrets (key, ciphertext, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at").run(secretKey, encrypted, Date.now());
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(configKey, JSON.stringify({ settings, revision: randomUUID() }), Date.now());
    db.native.prepare("DELETE FROM google_confirmations").run();
  }).immediate();
  return { settings, keyConfigured: googleKeyConfigured(db) };
}


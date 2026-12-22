import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/security/crypto";
import { readAppSecret } from "@/lib/security/secret-file";
import { proposalItemSchema, starterCatalog } from "./pricing";
import { defaultMessageTemplates, messageTemplatesSchema } from "./messages";
import { normalizePixKey, validPixKey } from "./pix";

export const salesConfigSchema = z.object({
  catalog: z.array(proposalItemSchema).length(9),
  messages: messageTemplatesSchema,
  pix: z.object({ type: z.enum(["cpf", "cnpj", "email", "phone", "random"]), receiver: z.string().trim().max(100), city: z.string().trim().max(100) }).strict(),
}).strict();
export type SalesConfig = z.infer<typeof salesConfigSchema>;
export const defaultSalesConfig: SalesConfig = { catalog: starterCatalog, messages: defaultMessageTemplates, pix: { type: "email", receiver: "", city: "" } };
const configKey = "sales_config";
const pixKeyName = "pix_payment_key";

export async function getSalesConfig(database?: AppDatabase) {
  const db = database ?? await getDatabase();
  const row = db.native.prepare("SELECT value FROM settings WHERE key = ?").get(configKey) as { value: string } | undefined;
  let config = defaultSalesConfig;
  try { config = salesConfigSchema.parse(JSON.parse(row?.value ?? "null")); } catch { /* Use the initial catalog until configured. */ }
  const configured = Boolean(db.native.prepare("SELECT key FROM secrets WHERE key = ?").get(pixKeyName));
  return { config, pixConfigured: configured };
}

export async function readPixKey(database: AppDatabase, secret?: Uint8Array) {
  const row = database.native.prepare("SELECT ciphertext FROM secrets WHERE key = ?").get(pixKeyName) as { ciphertext: string } | undefined;
  return row ? decryptSecret(row.ciphertext, secret ?? await readAppSecret()) : null;
}

export async function saveSalesConfig(input: SalesConfig, key: string | undefined, clear: boolean, database?: AppDatabase, secret?: Uint8Array) {
  const config = salesConfigSchema.parse(input);
  const db = database ?? await getDatabase();
  const existing = clear ? null : await readPixKey(db, secret);
  const normalizedKey = key ? normalizePixKey(config.pix.type, key) : "";
  const effectiveKey = normalizedKey || existing;
  if (effectiveKey && (!validPixKey(config.pix.type, effectiveKey) || !config.pix.receiver || !config.pix.city)) throw new Error("Confira o tipo da chave Pix, o nome do recebedor e a cidade.");
  const encrypted = normalizedKey ? encryptSecret(normalizedKey, secret ?? await readAppSecret()) : null;
  db.native.transaction(() => {
    if (clear) db.native.prepare("DELETE FROM secrets WHERE key = ?").run(pixKeyName);
    if (encrypted) db.native.prepare("INSERT INTO secrets (key, ciphertext, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at").run(pixKeyName, encrypted, Date.now());
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(configKey, JSON.stringify(config), Date.now());
  })();
  return getSalesConfig(db);
}


import { randomUUID } from "node:crypto";
import { getSalesConfig } from "@/lib/proposals/config";
import { suggestedSetupCents } from "@/lib/proposals/pricing";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { categoryIds } from "@/lib/providers/contracts";
import { ApiError, errorResponse } from "@/lib/security/api";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { scoreLead } from "@/lib/scoring/score-lead";
import { parseCsv } from "./csv";

const mappingSchema = z.object({
  name: z.string().min(1).max(100), category: z.string().max(100).optional(), street: z.string().max(100).optional(),
  houseNumber: z.string().max(100).optional(), suburb: z.string().max(100).optional(), city: z.string().max(100).optional(),
  postcode: z.string().max(100).optional(), phone: z.string().max(100).optional(), whatsapp: z.string().max(100).optional(),
  email: z.string().max(100).optional(), website: z.string().max(100).optional(), facebook: z.string().max(100).optional(),
  instagram: z.string().max(100).optional(), openingHours: z.string().max(100).optional(), notes: z.string().max(100).optional(),
}).strict();
const categorySet = new Set<string>(categoryIds);
const fieldAliases: Record<string, string[]> = {
  name: ["nome", "name", "negocio", "estabelecimento", "empresa", "business", "company"],
  category: ["categoria", "category", "ramo", "segmento", "tipo"], street: ["rua", "logradouro", "street", "endereco"],
  houseNumber: ["numero", "n", "housenumber", "numero da rua"], suburb: ["bairro", "suburb", "district"],
  city: ["cidade", "municipio", "city"], postcode: ["cep", "postcode", "postal code"], phone: ["telefone", "phone", "fone"],
  whatsapp: ["whatsapp", "celular", "mobile"], email: ["email", "e mail", "correio eletronico"],
  website: ["site", "website", "url"], facebook: ["facebook"], instagram: ["instagram"],
  openingHours: ["horario", "horario de funcionamento", "opening hours"], notes: ["notas", "observacoes", "notes"],
};

type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string; consumeLimit?: () => boolean };

export function createCsvImportHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  const consumeLimit = dependencies.consumeLimit ?? (() => consumeRateLimit("csv-import", { limit: 5, windowMs: 60_000 }).allowed);
  return async (request: Request): Promise<Response> => {
    try {
      if (!consumeLimit()) throw new ApiError(429, "rate_limited", "Aguarde antes de importar outro arquivo CSV.");
      const body = await readLimitedBody(request, 6 * 1024 * 1024);
      const copy = new Request(request.url, { method: "POST", headers: request.headers, body });
      const form = await copy.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new ApiError(400, "csv_file_required", "Selecione um arquivo CSV.");
      if (file.size > 5 * 1024 * 1024) throw new ApiError(413, "csv_too_large", "O arquivo CSV pode ter no máximo 5 MB.");
      const parsed = parseCsv(new Uint8Array(await file.arrayBuffer()));
      const mode = z.enum(["preview", "import"]).safeParse(form.get("mode") ?? "preview");
      if (!mode.success) throw new ApiError(400, "invalid_csv_mode", "A operação do CSV é inválida.");
      const suggestedMapping = suggestMapping(parsed.headers);
      if (mode.data === "preview") {
        return Response.json({
          encoding: parsed.encoding, delimiter: parsed.delimiter, headers: parsed.headers,
          rows: parsed.rows.slice(0, 20), suggestedMapping,
        }, { headers: noStore() });
      }
      const rawMapping = form.get("mapping");
      if (typeof rawMapping !== "string") throw new ApiError(400, "csv_mapping_required", "Revise o mapeamento das colunas antes de importar.");
      let mappingValue: unknown;
      try { mappingValue = JSON.parse(rawMapping) as unknown; } catch { throw new ApiError(400, "invalid_csv_mapping", "O mapeamento das colunas é inválido."); }
      const mapping = mappingSchema.safeParse(mappingValue);
      if (!mapping.success) throw new ApiError(400, "invalid_csv_mapping", "Mapeie a coluna de nome do negócio e confira as demais colunas.");
      if (!parsed.headers.includes(mapping.data.name)) throw new ApiError(400, "invalid_csv_mapping", "Mapeie a coluna de nome do negócio e confira as demais colunas.");

      const database = await getDatabase();
      const { config: salesConfig } = await getSalesConfig(database);
      const timestamp = now();
      const imported: string[] = [];
      const duplicates: number[] = [];
      const invalid: { line: number; reason: string }[] = [];
      const indexes = Object.fromEntries(Object.entries(mapping.data).filter((entry): entry is [string, string] => Boolean(entry[1]))
        .map(([field, header]) => [field, parsed.headers.indexOf(header)])) as Record<string, number>;
      const existing = database.native.prepare("SELECT name, street, house_number, suburb, city, phone_e164, whatsapp_e164 FROM leads").all() as LeadIdentity[];
      const phoneSet = new Set(existing.flatMap((lead) => [lead.phone_e164, lead.whatsapp_e164].filter((value): value is string => Boolean(value))));
      const addressSet = new Set(existing.map((lead) => leadAddressKey({ ...lead, houseNumber: lead.house_number })));

      database.native.transaction(() => {
        for (const [rowIndex, values] of parsed.rows.entries()) {
          const line = rowIndex + 2;
          database.native.exec("SAVEPOINT csv_import_row");
          try {
            const get = (field: string, maximum: number) => {
              const columnIndex = indexes[field];
              const rawValue = columnIndex === undefined ? "" : (values[columnIndex] ?? "").trim();
              const value = rawValue.startsWith("'") ? rawValue.slice(1) : rawValue;
              if (value.length > maximum) throw new Error(`A coluna ${fieldLabel(field)} excede ${maximum} caracteres.`);
              return value;
            };
            const name = get("name", 500);
            if (!name) throw new Error("O nome do negócio está vazio.");
            const category = mapCategory(get("category", 100));
            const phone = normalizePhone(get("phone", 100), "telefone");
            const whatsapp = normalizePhone(get("whatsapp", 100), "WhatsApp");
            const email = get("email", 320);
            if (email && !z.email().safeParse(email).success) throw new Error("O e-mail não é válido.");
            const website = normalizeWebsite(get("website", 2_048));
            const lead = {
              name, category, street: get("street", 500), houseNumber: get("houseNumber", 100), suburb: get("suburb", 200),
              city: get("city", 200), postcode: get("postcode", 40), phone, whatsapp, email,
              website, facebook: get("facebook", 1_000), instagram: get("instagram", 1_000), openingHours: get("openingHours", 500), notes: get("notes", 5_000),
            };
            const addressKey = leadAddressKey({ name, street: lead.street || null, houseNumber: lead.houseNumber || null, suburb: lead.suburb || null, city: lead.city || null });
            if ((phone && phoneSet.has(phone)) || (whatsapp && phoneSet.has(whatsapp)) || (addressKey && addressSet.has(addressKey))) {
              duplicates.push(line);
              database.native.exec("RELEASE SAVEPOINT csv_import_row");
              continue;
            }
            const score = scoreLead({ category, website, socials: { facebook: lead.facebook, instagram: lead.instagram }, phone, whatsapp, email: email || null, street: lead.street, houseNumber: lead.houseNumber, openingHours: lead.openingHours });
            const id = createId();
            database.native.prepare("INSERT INTO leads (id, name, category, street, house_number, suburb, city, postcode, phone_e164, whatsapp_e164, email, website_raw, social_json, opening_hours, need, reach, opportunity, tier, reasons_json, notes, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'csv', ?, ?)")
              .run(id, name, category, nullable(lead.street), nullable(lead.houseNumber), nullable(lead.suburb), nullable(lead.city), nullable(lead.postcode), phone, whatsapp, nullable(email), website, JSON.stringify(socials(lead.facebook, lead.instagram)), nullable(lead.openingHours), score.need, score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), lead.notes, timestamp, timestamp);
            database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'csv_importado', ?, ?)")
              .run(createId(), id, JSON.stringify({ fileName: file.name, line }), timestamp);
            if (phone) phoneSet.add(phone);
            if (whatsapp) phoneSet.add(whatsapp);
            if (addressKey) addressSet.add(addressKey);
            imported.push(id);
            database.native.prepare("UPDATE leads SET deal_value_cents = ? WHERE id = ?").run(suggestedSetupCents(salesConfig.catalog, category, website), id);
            database.native.exec("RELEASE SAVEPOINT csv_import_row");
          } catch (error) {
            database.native.exec("ROLLBACK TO SAVEPOINT csv_import_row");
            database.native.exec("RELEASE SAVEPOINT csv_import_row");
            invalid.push({ line, reason: error instanceof Error ? error.message : "Linha inválida." });
          }
        }
      })();
      return Response.json({ imported: imported.length, duplicates: duplicates.length, invalid, duplicateLines: duplicates }, { headers: noStore() });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
        : error instanceof Error && /CSV|aspas|cabeçalho|linhas|colunas/.test(error.message)
          ? errorResponse(400, "invalid_csv", error.message)
          : errorResponse(500, "internal_error", "Não foi possível processar o arquivo CSV.");
    }
  };
}

export function suggestMapping(headers: string[]) {
  return Object.fromEntries(Object.entries(fieldAliases).flatMap(([field, aliases]) => {
    const match = headers.find((header) => aliases.includes(normalizeHeader(header)));
    return match ? [[field, match]] : [];
  }));
}

function normalizeHeader(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function mapCategory(value: string) {
  if (!value) return "outros";
  const normalized = normalizeHeader(value).replaceAll(" ", "_");
  if (categorySet.has(normalized)) return normalized;
  const aliases: Record<string, string> = { restaurante: "restaurante", restaurantes: "restaurante", cafe: "restaurante", clinica: "saude", saude: "saude", beleza: "beleza", academia: "fitness", academias: "fitness", oficina: "automotivo", padaria: "alimentos", loja: "varejo", servicos: "servicos" };
  return aliases[normalized] ?? "outros";
}
function normalizePhone(value: string, label: string) {
  if (!value) return null;
  try {
    const parsed = parsePhoneNumberFromString(value, "BR");
    if (parsed?.country === "BR" && parsed.isValid()) return parsed.number;
  } catch { /* The import report describes malformed values. */ }
  throw new Error(`O ${label} não é válido no Brasil.`);
}
function normalizeWebsite(value: string) {
  if (!value) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return url.href;
  } catch { /* Row-level validation below provides the report. */ }
  throw new Error("O endereço do site precisa usar HTTP ou HTTPS.");
}
function leadAddressKey(lead: { name: string; street: string | null; houseNumber: string | null; suburb: string | null; city: string | null }) {
  const address = [lead.street, lead.houseNumber, lead.suburb, lead.city].filter(Boolean).join(" ");
  return address ? `${normalizeHeader(lead.name)}|${normalizeHeader(address)}` : "";
}
function fieldLabel(field: string) { return field.replaceAll(/([A-Z])/g, " $1").toLowerCase(); }
function socials(facebook: string, instagram: string) { return Object.fromEntries(Object.entries({ facebook, instagram }).filter(([, value]) => value)); }
function nullable(value: string) { return value || null; }
function noStore() { return { "Cache-Control": "no-store" }; }
async function readLimitedBody(request: Request, maxBytes: number) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new ApiError(413, "request_too_large", "O envio do CSV ultrapassa o limite permitido."); }
    chunks.push(part.value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

type LeadIdentity = {
  name: string; street: string | null; house_number: string | null; suburb: string | null; city: string | null;
  phone_e164: string | null; whatsapp_e164: string | null;
};


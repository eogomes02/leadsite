import { randomUUID } from "node:crypto";
import { getSalesConfig } from "@/lib/proposals/config";
import { suggestedSetupCents } from "@/lib/proposals/pricing";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { categoryIds } from "@/lib/providers/contracts";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { scoreLead } from "@/lib/scoring/score-lead";

const manualLeadSchema = z.object({
  name: z.string().trim().min(1).max(500),
  category: z.enum(categoryIds),
  street: text(500), houseNumber: text(100), suburb: text(200), city: text(200), postcode: text(40),
  phone: text(100), whatsapp: text(100), email: text(320), website: text(2_048), facebook: text(1_000), instagram: text(1_000),
  openingHours: text(500), notes: z.string().trim().max(5_000).default(""), dealValueCents: z.number().int().min(0).max(100_000_000).optional(),
}).strict();

type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };

export function createManualLeadHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  return async (request: Request): Promise<Response> => {
    try {
      const input = await parseJsonBody(request, manualLeadSchema);
      const phone = normalizePhone(input.phone);
      const whatsapp = normalizePhone(input.whatsapp);
      if (input.phone && !phone) throw new ApiError(400, "invalid_phone", "O telefone precisa ser válido no Brasil.");
      if (input.whatsapp && !whatsapp) throw new ApiError(400, "invalid_whatsapp", "O WhatsApp precisa ser válido no Brasil.");
      if (input.email && !z.email().safeParse(input.email).success) throw new ApiError(400, "invalid_email", "Informe um e-mail válido.");
      const website = input.website ? normalizeWebsite(input.website) : null;
      const database = await getDatabase();
      const { config } = await getSalesConfig(database);
      const dealValue = input.dealValueCents ?? suggestedSetupCents(config.catalog, input.category, website);
      const duplicate = findDuplicate(database, input.name, input.street, input.houseNumber, input.suburb, input.city, phone, whatsapp);
      if (duplicate) throw new ApiError(409, "duplicate_lead", `Este negócio já está salvo como “${duplicate}”.`);

      const timestamp = now();
      const id = createId();
      const score = scoreLead({ category: input.category, website, socials: { facebook: input.facebook, instagram: input.instagram }, phone, whatsapp, email: input.email || null, street: input.street, houseNumber: input.houseNumber, openingHours: input.openingHours });
      database.native.transaction(() => {
        database.native.prepare(
          "INSERT INTO leads (id, name, category, street, house_number, suburb, city, postcode, phone_e164, whatsapp_e164, email, website_raw, social_json, opening_hours, need, reach, opportunity, tier, reasons_json, deal_value_cents, notes, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)",
        ).run(id, input.name, input.category, nullable(input.street), nullable(input.houseNumber), nullable(input.suburb), nullable(input.city), nullable(input.postcode), phone, whatsapp, nullable(input.email), website, JSON.stringify(socials(input.facebook, input.instagram)), nullable(input.openingHours), score.need, score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), dealValue, input.notes, timestamp, timestamp);
        database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'lead_criado', ?, ?)")
          .run(createId(), id, JSON.stringify({ source: "manual" }), timestamp);
      })();
      return Response.json({ lead: { id, name: input.name, source: "manual", ...score } }, { status: 201, headers: noStore() });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
        : errorResponse(500, "internal_error", "Não foi possível cadastrar o lead.");
    }
  };
}

function normalizePhone(value: string) {
  if (!value) return null;
  try {
    const parsed = parsePhoneNumberFromString(value, "BR");
    return parsed?.country === "BR" && parsed.isValid() ? parsed.number : null;
  } catch { return null; }
}

function normalizeWebsite(value: string) {
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new ApiError(400, "invalid_website", "O endereço do site contém caracteres inválidos.");
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || !url.hostname) throw new Error();
    return url.href;
  } catch { throw new ApiError(400, "invalid_website", "Informe um endereço de site HTTP ou HTTPS válido."); }
}

function findDuplicate(database: AppDatabase, name: string, street: string, houseNumber: string, suburb: string, city: string, phone: string | null, whatsapp: string | null) {
  if (phone || whatsapp) {
    const found = database.native.prepare("SELECT name FROM leads WHERE phone_e164 IN (?, ?) OR whatsapp_e164 IN (?, ?) LIMIT 1")
      .get(phone, whatsapp, phone, whatsapp) as { name: string } | undefined;
    if (found) return found.name;
  }
  const normalizedAddress = normalize(`${street} ${houseNumber} ${suburb} ${city}`);
  if (!normalizedAddress) return null;
  const rows = database.native.prepare("SELECT name, street, house_number, suburb, city FROM leads").all() as {
    name: string; street: string | null; house_number: string | null; suburb: string | null; city: string | null;
  }[];
  return rows.find((row) => normalize(row.name) === normalize(name)
    && normalize(`${row.street ?? ""} ${row.house_number ?? ""} ${row.suburb ?? ""} ${row.city ?? ""}`) === normalizedAddress)?.name ?? null;
}

function normalize(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
function socials(facebook: string, instagram: string) { return Object.fromEntries(Object.entries({ facebook, instagram }).filter(([, value]) => value)); }
function nullable(value: string) { return value || null; }
function text(maximum: number) { return z.string().trim().max(maximum).default(""); }
function noStore() { return { "Cache-Control": "no-store" }; }


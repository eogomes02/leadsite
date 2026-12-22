import { randomUUID } from "node:crypto";
import { getSalesConfig } from "@/lib/proposals/config";
import { suggestedSetupCents } from "@/lib/proposals/pricing";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { categoryIds, type RawBusiness } from "@/lib/providers/contracts";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { scoreQualifiedLead as scoreLead, qualifiedTierSql } from "@/lib/scoring/qualified-lead";
import { isLeadSuppressed } from "./suppression";
import { scoreStoredLead } from "@/lib/scoring/stored-lead";
import { probableMarks } from "./probable-verification";
import { readOsmAnalyses, analysisMatches, readPresenceReviews, knownWebsitesFromHistory } from "./osm-presence";

export const businessSchema = z.object({
  source: z.literal("osm"),
  osmRef: z.string().regex(/^(?:node|way|relation)\/\d{1,20}$/),
  name: z.string().trim().min(1).max(500),
  category: z.enum(categoryIds),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  distanceM: z.number().finite().min(0).max(50_000),
  street: optionalText(500),
  houseNumber: optionalText(100),
  suburb: optionalText(200),
  city: optionalText(200),
  postcode: optionalText(40),
  phone: optionalText(100),
  whatsapp: optionalText(100),
  email: optionalText(500),
  website: optionalText(2_048),
  facebook: optionalText(1_000),
  instagram: optionalText(1_000),
  openingHours: optionalText(500),
}).strict();

const requestSchema = z.object({ items: z.array(businessSchema).min(1).max(300) }).strict();
const osmRefSchema = z.string().regex(/^(?:node|way|relation)\/\d{1,20}$/);
const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["novo", "contatado", "respondeu", "proposta", "fechado", "perdido"]).optional(),
  tier: z.enum(["Quente", "Morno", "Frio", "Não analisado", "Verificar"]).optional(),
  sort: z.enum(["opportunity", "updated", "name"]).default("opportunity"),
  order: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  osmRefs: z.string().max(15_000).optional(),
}).strict();

type LeadHandlerDependencies = {
  getDatabase?: () => Promise<AppDatabase>;
  now?: () => number;
  createId?: () => string;
};

export function createLeadCollectionHandlers(dependencies: LeadHandlerDependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;

  return {
    GET: async (request: Request): Promise<Response> => {
      try {
        const url = new URL(request.url);
        const query = querySchema.safeParse(Object.fromEntries(url.searchParams.entries()));
        if (!query.success) throw new ApiError(400, "invalid_query", "Confira os filtros da lista de leads.");
        const database = await getDatabase();
        if (query.data.osmRefs !== undefined) {
          const references = z.array(osmRefSchema).min(1).max(300).safeParse(query.data.osmRefs.split(","));
          if (!references.success) throw new ApiError(400, "invalid_osm_refs", "A lista de referências OSM é inválida.");
          const placeholders = references.data.map(() => "?").join(",");
          const rows = database.native.prepare(`SELECT id, osm_ref, status FROM leads WHERE osm_ref IN (${placeholders})`)
            .all(...references.data) as { id: string; osm_ref: string; status: string }[];
          return Response.json({ items: rows.map(({ id, osm_ref, status }) => ({ id, osmRef: osm_ref, status })) }, { headers: noStore() });
        }

        const conditions: string[] = [];
        const parameters: (string | number)[] = [];
        if (query.data.q) {
          conditions.push("(name LIKE ? OR city LIKE ? OR suburb LIKE ? OR street LIKE ?)");
          const pattern = `%${query.data.q}%`;
          parameters.push(pattern, pattern, pattern, pattern);
        }
        if (query.data.status) { conditions.push("status = ?"); parameters.push(query.data.status); }
        if (query.data.tier) { conditions.push(`(${qualifiedTierSql}) = ?`); parameters.push(query.data.tier); }
        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const columns = { opportunity: "opportunity", updated: "updated_at", name: "name" } as const;
        const direction = query.data.order.toUpperCase();
        const totalRow = database.native.prepare(`SELECT COUNT(*) AS total FROM leads ${where}`).get(...parameters) as { total: number };
        const rows = database.native.prepare(
          `SELECT id, osm_ref, name, category, street, house_number, suburb, city, phone_e164, whatsapp_e164, email, website_raw, social_json, opening_hours, analysis_json, need, reach, opportunity, tier, reasons_json, status, deal_value_cents, mrr_cents, renewal_date, payment_status, notes, source, created_at, updated_at FROM leads ${where} ORDER BY ${columns[query.data.sort]} ${direction}, name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
        ).all(...parameters, query.data.limit, query.data.offset) as LeadListRow[];
        const reviews = await readPresenceReviews(rows.map((row) => row.osm_ref ?? `lead:${row.id}`), database);
        const marks = probableMarks(rows.flatMap(row=>row.osm_ref ? [row.osm_ref] : []),database);
        return Response.json({ total: totalRow.total, items: rows.map((row) => ({ ...toLeadListItem(row), ...scoreStoredLead(row, reviews[row.osm_ref ?? `lead:${row.id}`]), probableVerification: row.osm_ref ? marks[row.osm_ref] ?? null : null, presenceReview: reviews[row.osm_ref ?? `lead:${row.id}`] ?? null, contactAllowed: !isLeadSuppressed(database, row).blocked })) }, { headers: noStore() });
      } catch (error) {
        return error instanceof ApiError
          ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível carregar os leads.");
      }
    },

    POST: async (request: Request): Promise<Response> => {
      try {
        const input = await parseJsonBody(request, requestSchema);
        const database = await getDatabase();
        const { config: salesConfig } = await getSalesConfig(database);
        const timestamp = now();
        const presence = await readPresenceReviews(input.items.map((b) => b.osmRef), database);
        const analyses = await readOsmAnalyses(input.items.map(b=>b.osmRef),database);
        const known = knownWebsitesFromHistory(input.items.map(b=>b.osmRef),database);
        const insert = database.native.prepare(
          "INSERT OR IGNORE INTO leads (id, osm_ref, name, category, street, house_number, suburb, city, postcode, latitude, longitude, phone_e164, whatsapp_e164, email, website_raw, social_json, opening_hours, need, reach, opportunity, tier, reasons_json, status, source, created_at, updated_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'novo', 'osm', ?, ?)",
        );
        const find = database.native.prepare("SELECT id,status FROM leads WHERE osm_ref = ?");
        const saveBatch = database.native.transaction((businesses: RawBusiness[]) => businesses.map((business) => {
          const website = (presence[business.osmRef]?.state === "own_site" ? presence[business.osmRef]?.url : null) ?? business.website ?? known[business.osmRef] ?? null;
          const score = scoreLead({
            analysis: analysisMatches(website,analyses[business.osmRef]),
            category: business.category,
            website,
            presenceReview: presence[business.osmRef] ?? null,
            socials: { facebook: business.facebook, instagram: business.instagram },
            phone: business.phone,
            whatsapp: business.whatsapp,
            email: business.email,
            street: business.street,
            houseNumber: business.houseNumber,
            openingHours: business.openingHours,
          });
          const result = insert.run(
            createId(), business.osmRef, business.name, business.category, business.street, business.houseNumber,
            business.suburb, business.city, business.postcode, business.latitude, business.longitude,
            normalizeBrazilianPhone(business.phone), normalizeBrazilianPhone(business.whatsapp), business.email,
            website, JSON.stringify(socialValues(business)), business.openingHours, score.need,
            score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), timestamp, timestamp,
          );
          const saved = find.get(business.osmRef) as { id: string; status: string } | undefined;
          if (!saved) throw new Error("Saved OSM lead could not be read.");
          if(result.changes>0 && analysisMatches(website,analyses[business.osmRef])) database.native.prepare("UPDATE leads SET analysis_json=? WHERE id=?").run(JSON.stringify(analysisMatches(website,analyses[business.osmRef])),saved.id);
          if (result.changes > 0) database.native.prepare("UPDATE leads SET deal_value_cents = ? WHERE id = ?").run(suggestedSetupCents(salesConfig.catalog, business.category, business.website), saved.id);
          if (result.changes > 0 && presence[business.osmRef]) database.native.prepare("INSERT INTO lead_events(id,lead_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)").run(randomUUID(), saved.id, "website_confirmation", JSON.stringify({ source: "manual", review: presence[business.osmRef] }), timestamp);
          return { id: saved.id, osmRef: business.osmRef, created: result.changes > 0, status: saved.status };
        }));
        const items = saveBatch(input.items as RawBusiness[]);
        return Response.json({ items }, { status: 201, headers: noStore() });
      } catch (error) {
        if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
        return errorResponse(500, "internal_error", "Não foi possível salvar os leads.");
      }
    },
  };
}

type LeadListRow = {
  id: string; osm_ref: string | null; name: string; category: string; street: string | null; house_number: string | null;
  suburb: string | null; city: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null;
  website_raw: string | null; social_json: string; opening_hours: string | null; analysis_json: string | null;
  need: number | null; reach: number | null; opportunity: number | null; tier: string | null; reasons_json: string;
  status: string; deal_value_cents: number; mrr_cents: number; renewal_date: string | null; payment_status: string;
  notes: string; source: string; created_at: number; updated_at: number;
};

function toLeadListItem(row: LeadListRow) {
  return {
    id: row.id, osmRef: row.osm_ref, name: row.name, category: row.category, street: row.street,
    houseNumber: row.house_number, suburb: row.suburb, city: row.city, phone: row.phone_e164,
    whatsapp: row.whatsapp_e164, email: row.email, website: row.website_raw, socials: parseJsonRecord(row.social_json),
    openingHours: row.opening_hours, analysis: parseJsonValue(row.analysis_json), need: row.need, reach: row.reach,
    opportunity: row.opportunity, tier: row.tier, reasons: parseJsonStringArray(row.reasons_json), status: row.status,
    dealValueCents: row.deal_value_cents, mrrCents: row.mrr_cents, renewalDate: row.renewal_date,
    paymentStatus: row.payment_status, notes: row.notes, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function optionalText(maximum: number) {
  return z.string().trim().max(maximum).nullable();
}

function normalizeBrazilianPhone(value: string | null) {
  if (!value) return null;
  try {
    const phone = parsePhoneNumberFromString(value, "BR");
    return phone?.country === "BR" && phone.isValid() ? phone.number : null;
  } catch { return null; }
}

function socialValues(business: RawBusiness) {
  return Object.fromEntries(Object.entries({ facebook: business.facebook, instagram: business.instagram })
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].trim().length > 0));
}

function parseJsonValue(value: string | null): unknown {
  if (!value) return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

function parseJsonRecord(value: string): Record<string, unknown> {
  const parsed = parseJsonValue(value);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

function parseJsonStringArray(value: string): string[] {
  const parsed = parseJsonValue(value);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

function noStore() {
  return { "Cache-Control": "no-store" };
}


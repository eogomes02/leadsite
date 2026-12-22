import { reviewsFromDatabase } from "./osm-presence";
import { scoreStoredLead } from "../scoring/stored-lead";
import { probableMarks } from "./probable-verification";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse } from "@/lib/security/api";
import { isLeadSuppressed } from "./suppression";

const paramsSchema = z.object({ id: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/) }).strict();
const rowSchema = z.object({
  id: z.string(), osm_ref: z.string().nullable(), name: z.string(), category: z.string(), street: z.string().nullable(),
  house_number: z.string().nullable(), suburb: z.string().nullable(), city: z.string().nullable(), postcode: z.string().nullable(),
  latitude: z.number().nullable(), longitude: z.number().nullable(), phone_e164: z.string().nullable(), whatsapp_e164: z.string().nullable(),
  email: z.string().nullable(), website_raw: z.string().nullable(), social_json: z.string(), opening_hours: z.string().nullable(),
  analysis_json: z.string().nullable(), need: z.number().nullable(), reach: z.number().nullable(), opportunity: z.number().nullable(),
  tier: z.string().nullable(), reasons_json: z.string(), status: z.string(), deal_value_cents: z.number(), closed_at: z.number().nullable(),
  mrr_cents: z.number(), renewal_date: z.string().nullable(), payment_status: z.string(), notes: z.string(), source: z.string(),
  score_policy_version: z.number(), created_at: z.number(), updated_at: z.number(),
}).strict();

type Dependencies = { getDatabase?: () => Promise<AppDatabase> };
export type LeadRouteContext = { params: Promise<{ id: string }> };

export function createLeadDetailGetHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;

  return async (_request: Request, context: LeadRouteContext): Promise<Response> => {
    try {
      const params = paramsSchema.safeParse(await context.params);
      if (!params.success) throw new ApiError(400, "invalid_lead_id", "O identificador do lead é inválido.");
      const database = await getDatabase();
      const rowValue = database.native.prepare("SELECT * FROM leads WHERE id = ?").get(params.data.id) as unknown;
      if (rowValue === undefined) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      const lead = rowSchema.parse(rowValue);
      const review = reviewsFromDatabase([lead.osm_ref ?? `lead:${lead.id}`], database.native)[lead.osm_ref ?? `lead:${lead.id}`] ?? null;
      const score = scoreStoredLead(lead, review);
      const suppressionState = isLeadSuppressed(database, lead);
      const events = database.native.prepare("SELECT id, kind, payload_json, created_at FROM lead_events WHERE lead_id = ? ORDER BY created_at DESC, id DESC")
        .all(lead.id) as { id: string; kind: string; payload_json: string; created_at: number }[];
      const tasks = database.native.prepare("SELECT id, kind, title, due_at, status FROM tasks WHERE lead_id = ? ORDER BY due_at ASC, id ASC")
        .all(lead.id) as { id: string; kind: string; title: string; due_at: number; status: string }[];

      return Response.json({
        lead: {
          id: lead.id, osmRef: lead.osm_ref, name: lead.name, category: lead.category, street: lead.street,
          houseNumber: lead.house_number, suburb: lead.suburb, city: lead.city, postcode: lead.postcode,
          latitude: lead.latitude, longitude: lead.longitude, phone: lead.phone_e164, whatsapp: lead.whatsapp_e164,
          email: lead.email, website: lead.website_raw, socials: parseRecord(lead.social_json), openingHours: lead.opening_hours,
          analysis: parseJson(lead.analysis_json), ...score, presenceReview: review, probableVerification: lead.osm_ref ? probableMarks([lead.osm_ref],database)[lead.osm_ref] ?? null : null, status: lead.status,
          dealValueCents: lead.deal_value_cents, closedAt: lead.closed_at, mrrCents: lead.mrr_cents,
          renewalDate: lead.renewal_date, paymentStatus: lead.payment_status, notes: lead.notes,
          source: lead.source, createdAt: lead.created_at, updatedAt: lead.updated_at,
          websiteConfirmedAt: (database.native.prepare("SELECT confirmed_at FROM osm_presence WHERE osm_ref=?").get(lead.osm_ref) as { confirmed_at: number } | undefined)?.confirmed_at ?? null,
          acceptedProposalId: (database.native.prepare("SELECT id FROM proposals WHERE lead_id = ? AND status = 'aceita' ORDER BY created_at DESC LIMIT 1").get(lead.id) as { id: string } | undefined)?.id ?? null,
          contactAllowed: !suppressionState.blocked, suppressionReason: suppressionState.reason,
        },
        events: events.map(({ id, kind, payload_json, created_at }) => ({ id, kind, payload: parseJson(payload_json), createdAt: created_at })),
        tasks: tasks.map(({ id, kind, title, due_at, status }) => ({ id, kind, title, dueAt: due_at, status })),
      }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return error instanceof ApiError
        ? errorResponse(error.status, error.code, error.message)
        : errorResponse(500, "internal_error", "Não foi possível carregar os dados do lead.");
    }
  };
}

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

function parseRecord(value: string): Record<string, unknown> {
  const parsed = parseJson(value);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}


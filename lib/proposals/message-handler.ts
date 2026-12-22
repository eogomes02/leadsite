import { reviewsFromDatabase } from "@/lib/crm/osm-presence";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { getAppSettings } from "@/lib/db/settings-store";
import { isLeadSuppressed } from "@/lib/crm/suppression";
import { normalizeSafeUrl } from "@/lib/security/safe-fetch";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { getSalesConfig } from "./config";
import { messageBody, renderMessage } from "./messages";

const selectionSchema = z.object({ channel: z.enum(["whatsapp", "email"]), template: z.enum(["abordagem", "followup_d2", "followup_d5"]) }).strict();
type Context = { params: Promise<{ id: string }> };
export function createMessageHandler(preparing: boolean, getDb: () => Promise<AppDatabase> = getDatabase) {
  return async (request: Request, context: Context): Promise<Response> => {
    try {
      const id = z.string().min(1).max(100).regex(/^[\w-]+$/).parse((await context.params).id);
      const selection = preparing ? await parseJsonBody(request, selectionSchema) : selectionSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
      const db = await getDb();
      const lead = db.native.prepare("SELECT id, name, osm_ref, city, street, house_number, phone_e164, whatsapp_e164, email, website_raw, analysis_json, reasons_json FROM leads WHERE id = ?").get(id) as {
        id: string; name: string; osm_ref: string | null; city: string | null; street: string | null; house_number: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null; website_raw: string | null; analysis_json: string | null; reasons_json: string;
      } | undefined;
      if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      const blocked = isLeadSuppressed(db, lead).blocked;
      const phone = (lead.whatsapp_e164 ?? lead.phone_e164 ?? "").replace(/\D/g, "");
      const hasContact = selection.channel === "whatsapp" ? /^[1-9]\d{7,14}$/.test(phone) : z.email().safeParse(lead.email).success;
      if (preparing && (blocked || !hasContact)) throw new ApiError(409, "contact_blocked", blocked ? "Este lead está na lista Não contatar." : "Sem contato disponível. Considere uma visita presencial e copie o endereço no detalhe.");
      const { config } = await getSalesConfig(db);
      const { settings } = await getAppSettings(db);
      const site = db.native.prepare("SELECT published_url FROM sites WHERE lead_id = ? AND published_url IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(id) as { published_url: string } | undefined;
      let demo: string | null = null;
      try { if (site?.published_url) demo = normalizeSafeUrl(site.published_url).href; } catch { /* A local or invalid preview cannot be sent to a client. */ }
      const isSocial = /(?:instagram\.com|facebook\.com|fb\.com|tiktok\.com)/i.test(lead.website_raw ?? "");
      const review = reviewsFromDatabase([lead.osm_ref ?? `lead:${lead.id}`], db.native)[lead.osm_ref ?? `lead:${lead.id}`];
      const confirmed = review?.state === "own_site";
      const kind = selection.template !== "abordagem" ? selection.template : confirmed ? "site_issues" : review?.state === "social_only" ? "social_only" : (!review || review.state === "unverified") && (!lead.website_raw || isSocial) ? "unverified" : !lead.website_raw ? "no_site" : isSocial ? "social_only" : "site_issues";
      const reasons = z.array(z.string()).catch([]).parse(JSON.parse(lead.reasons_json)).slice(0, 2).join("; ");
      const values = { nome_negocio: lead.name, cidade: lead.city ?? "", motivos: reasons || "o diagnóstico ainda não foi concluído", nome_agencia: settings.agencyName || "uma agência local", link_demo: demo ?? "" };
      const neutral = "Olá, equipe {nome_negocio}! Sou da {nome_agencia}. Encontrei o negócio nos dados públicos e gostaria de saber: vocês já possuem site próprio? Se fizer sentido, posso apresentar uma proposta.";
      const template = kind === "unverified" ? { short: neutral, email: neutral, subject: "Uma conversa sobre o site de {nome_negocio}" } : config.messages[kind];
      const text = messageBody(selection.channel === "whatsapp" ? template.short : template.email, values, demo);
      const subject = renderMessage(template.subject, values, demo).replace(/[\r\n]/g, " ");
      const href = !blocked && hasContact ? selection.channel === "whatsapp" ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : `mailto:${encodeURIComponent(lead.email!)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` : null;
      if (preparing) db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'mensagem_preparada', ?, ?)").run(randomUUID(), id, JSON.stringify(selection), Date.now());
      return Response.json({ text, subject, href, contactAllowed: !blocked && hasContact, blocked, kind }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(400, "invalid_message", "Não foi possível preparar a mensagem. Confira os dados do lead e os modelos.");
    }
  };
}


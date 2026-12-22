import { getDatabase } from "@/lib/db";
import { serializeCsv } from "@/lib/crm/csv";
import { withGuard } from "@/lib/security/with-guard";
import { z } from "zod";

export const GET = withGuard(async (request) => {
  try {
    const database = await getDatabase();
    const rawIds = new URL(request.url).searchParams.get("ids");
    const ids = rawIds === null ? null : z.array(z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)).min(1).max(300).safeParse(rawIds.split(","));
    if (ids && !ids.success) return Response.json({ error: { code: "invalid_ids", message: "A seleção de leads para exportação é inválida." } }, { status: 400 });
    const where = ids ? `WHERE id IN (${ids.data.map(() => "?").join(",")})` : "";
    const leads = database.native.prepare(`SELECT osm_ref, name, category, street, house_number, suburb, city, postcode, phone_e164, whatsapp_e164, email, website_raw, social_json, opening_hours, status, deal_value_cents, mrr_cents, renewal_date, payment_status, notes, source, created_at, updated_at FROM leads ${where} ORDER BY name COLLATE NOCASE ASC`).all(...(ids?.success ? ids.data : [])) as ExportRow[];
    const rows: unknown[][] = [["osm_ref", "nome", "categoria", "rua", "número", "bairro", "cidade", "CEP", "telefone", "WhatsApp", "e-mail", "site", "Facebook", "Instagram", "horário", "status", "valor_estimado_centavos", "MRR_centavos", "renovação", "pagamento", "notas", "origem", "criado_em", "atualizado_em"]];
    for (const lead of leads) {
      const socials = parseSocials(lead.social_json);
      rows.push([lead.osm_ref, lead.name, lead.category, lead.street, lead.house_number, lead.suburb, lead.city, lead.postcode,
        digits(lead.phone_e164), digits(lead.whatsapp_e164), lead.email, lead.website_raw, socials.facebook, socials.instagram,
        lead.opening_hours, lead.status, lead.deal_value_cents, lead.mrr_cents, lead.renewal_date, lead.payment_status,
        lead.notes, lead.source, lead.created_at, lead.updated_at]);
    }
    return new Response(serializeCsv(rows), { headers: {
      "Cache-Control": "no-store", "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=leadsite-leads.csv",
    } });
  } catch {
    return Response.json({ error: { code: "internal_error", message: "Não foi possível exportar os leads." } }, { status: 500 });
  }
});

type ExportRow = { osm_ref: string | null; name: string; category: string; street: string | null; house_number: string | null; suburb: string | null; city: string | null; postcode: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null; website_raw: string | null; social_json: string; opening_hours: string | null; status: string; deal_value_cents: number; mrr_cents: number; renewal_date: string | null; payment_status: string; notes: string; source: string; created_at: number; updated_at: number };
function digits(value: string | null) { return value?.replace(/\D/g, "") ?? ""; }
function parseSocials(value: string) { try { return JSON.parse(value) as Record<string, string>; } catch { return {}; } }


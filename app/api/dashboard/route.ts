import { getDatabase } from "@/lib/db";
import { withGuard } from "@/lib/security/with-guard";
import { isLeadSuppressed } from "@/lib/crm/suppression";
import { getAppSettings } from "@/lib/db/settings-store";
import { probableConfirmationSummary } from "@/lib/crm/probable-verification";
import { qualifiedTierSql } from "@/lib/scoring/qualified-lead";

export const GET = withGuard(async () => {
  try {
    const database = await getDatabase();
    const { settings } = await getAppSettings(database);
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const closed = database.native.prepare("SELECT COALESCE(SUM(deal_value_cents), 0) AS total FROM leads WHERE status = 'fechado' AND closed_at >= ?")
      .get(monthStart.getTime()) as { total: number };
    const mrr = database.native.prepare("SELECT COALESCE(SUM(mrr_cents), 0) AS total FROM leads WHERE status = 'fechado' AND payment_status <> 'cancelado'").get() as { total: number };
    const saved = database.native.prepare("SELECT COUNT(*) AS total FROM leads").get() as { total: number };
    const weekStart = new Date(); weekStart.setHours(0, 0, 0, 0); weekStart.setDate(weekStart.getDate() - 6);
    const contacted = database.native.prepare("SELECT COUNT(*) AS total FROM lead_events WHERE kind = 'status_alterado' AND json_extract(payload_json, '$.to') = 'contatado' AND created_at >= ?").get(weekStart.getTime()) as { total: number };
    const proposals = database.native.prepare("SELECT COALESCE(SUM(total_setup_cents), 0) AS total, COUNT(*) AS count FROM proposals WHERE status IN ('enviada', 'rascunho')").get() as { total: number; count: number };
    const outcomes = database.native.prepare("SELECT SUM(CASE WHEN status = 'fechado' THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN status = 'perdido' THEN 1 ELSE 0 END) AS lost, SUM(CASE WHEN status IN ('respondeu', 'proposta', 'fechado') THEN 1 ELSE 0 END) AS responded, SUM(CASE WHEN status IN ('contatado', 'respondeu', 'proposta', 'fechado', 'perdido') THEN 1 ELSE 0 END) AS contacted FROM leads").get() as { closed: number | null; lost: number | null; responded: number | null; contacted: number | null };
    const outcomeTotal = (outcomes.closed ?? 0) + (outcomes.lost ?? 0);
    const statuses = database.native.prepare("SELECT status, COUNT(*) AS total FROM leads GROUP BY status").all() as { status: string; total: number }[];
    const hot = database.native.prepare(`SELECT id, name, osm_ref, phone_e164, whatsapp_e164 FROM leads WHERE (${qualifiedTierSql}) = 'Quente' AND status = 'novo'`).all() as SuppressionLead[];
    const hotAvailable = hot.filter((lead) => !isLeadSuppressed(database, lead)).length;
    const upcoming = database.native.prepare("SELECT t.id, t.title, t.due_at, l.name FROM tasks t JOIN leads l ON l.id = t.lead_id WHERE t.status = 'aberta' AND t.due_at >= ? ORDER BY t.due_at ASC LIMIT 6").all(Date.now()) as { id: string; title: string; due_at: number; name: string }[];
    const chart = Array.from({ length: 6 }, (_, index) => {
      const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0); start.setMonth(start.getMonth() - (5 - index));
      const end = new Date(start); end.setMonth(end.getMonth() + 1);
      const result = database.native.prepare("SELECT COALESCE(SUM(deal_value_cents), 0) AS total FROM leads WHERE status = 'fechado' AND closed_at >= ? AND closed_at < ?").get(start.getTime(), end.getTime()) as { total: number };
      return { month: start.toLocaleDateString("pt-BR", { month: "short" }), totalCents: result.total };
    });
    const renewals = database.native.prepare("SELECT id, name, renewal_date, mrr_cents, payment_status FROM leads WHERE status = 'fechado' AND renewal_date IS NOT NULL").all() as { id: string; name: string; renewal_date: string; mrr_cents: number; payment_status: string }[];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const renewalLimit = new Date(today); renewalLimit.setDate(renewalLimit.getDate() + 30);
    const renewalsNext30Days = renewals.filter((lead) => {
      const date = new Date(`${lead.renewal_date}T00:00:00`);
      return date >= today && date <= renewalLimit;
    }).sort((a, b) => a.renewal_date.localeCompare(b.renewal_date));
    const mrrAtRiskCents = renewals.reduce((sum, lead) => {
      const renewsSoon = lead.renewal_date && new Date(`${lead.renewal_date}T00:00:00`) <= renewalLimit;
      return sum + (lead.payment_status !== "cancelado" && (lead.payment_status === "atrasado" || renewsSoon) ? lead.mrr_cents : 0);
    }, 0);
    return Response.json({
      probableConfirmation: probableConfirmationSummary(database),
      savedLeads: saved.total, revenueClosedCents: closed.total, mrrCents: mrr.total, monthlyGoalCents: settings.monthlyGoalCents,
      hotUncontacted: hotAvailable, contactsThisWeek: contacted.total, responseRate: outcomes.contacted ? Math.round((outcomes.responded ?? 0) / outcomes.contacted * 100) : 0,
      closeRate: outcomeTotal ? Math.round((outcomes.closed ?? 0) / outcomeTotal * 100) : 0,
      openProposalCents: proposals.total, openProposalCount: proposals.count, mrrAtRiskCents,
      renewalsNext30Days: renewalsNext30Days.map((lead) => ({ id: lead.id, name: lead.name, renewalDate: lead.renewal_date, mrrCents: lead.mrr_cents, paymentStatus: lead.payment_status })),
      funnel: Object.fromEntries(statuses.map((item) => [item.status, item.total])),
      upcomingTasks: upcoming.map((task) => ({ id: task.id, title: task.title, dueAt: task.due_at, leadName: task.name })), chart,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: { code: "internal_error", message: "Não foi possível carregar o painel." } }, { status: 500 });
  }
});

type SuppressionLead = { id: string; name: string; osm_ref: string | null; phone_e164: string | null; whatsapp_e164: string | null };


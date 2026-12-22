import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { saveAppSettings, defaultSettings } from "../../lib/db/settings-store";
import { createManualLeadHandler } from "../../lib/crm/manual-lead-handler";
import { createLeadUpdateHandler } from "../../lib/crm/lead-update-handler";
import { createProposalsHandler, createProposalDetailHandler, type ProposalContent } from "../../lib/proposals/proposal-handler";
import { createContractHandler } from "../../lib/proposals/contract-handler";
import { createMessageHandler } from "../../lib/proposals/message-handler";
import { defaultSalesConfig, getSalesConfig, readPixKey, saveSalesConfig } from "../../lib/proposals/config";
import { starterCatalog } from "../../lib/proposals/pricing";

let db: AppDatabase;
afterEach(() => db?.native.close());
const timestamp = new Date("2026-10-31T12:00:00-03:00").getTime();
const request = (body: unknown, method = "POST") => new Request("http://127.0.0.1:3210/api/proposals", { method, body: JSON.stringify(body) });
const context = (id: string) => ({ params: Promise.resolve({ id }) });
async function setup() {
  db = await openDatabase(":memory:", process.cwd());
  await saveAppSettings({ ...defaultSettings, agencyName: "Agência de teste", agencyCity: "Rio de Janeiro" }, db);
  const response = await createManualLeadHandler({ getDatabase: async () => db })(request({ name: "Negócio de teste", category: "restaurante", phone: "21912345678", email: "contato@example.com", city: "Rio de Janeiro" }));
  const data = await response.json() as { lead: { id: string } };
  return data.lead.id;
}
async function propose(leadId: string) {
  return createProposalsHandler({ getDatabase: async () => db, now: () => timestamp }).POST(request({ leadId, items: [starterCatalog[0], starterCatalog[2]], solution: "Site institucional", deliverables: "Página e contato", deadline: "15 dias úteis", conditions: "Pagamento após aceite", acceptance: "Confirmação escrita", validDays: 7 }));
}

describe("proposal persistence and workflow", () => {
  it("creates numbered immutable snapshots without Pix when no key is configured", async () => {
    const leadId = await setup();
    const first = await propose(leadId);
    expect(first.status).toBe(201);
    const data = await first.json() as { id: string; version: number };
    expect(data.version).toBe(1);
    expect(await (await propose(leadId)).json()).toMatchObject({ version: 2 });
    await saveAppSettings({ ...defaultSettings, agencyName: "Novo nome da agência" }, db);
    const response = await createProposalDetailHandler({ getDatabase: async () => db }).GET(new Request("http://127.0.0.1"), context(data.id));
    const detail = await response.json() as { proposal: { content: ProposalContent; total_setup_cents: number }; qr: string | null };
    expect(detail.proposal.content.agency.name).toBe("Agência de teste");
    expect(detail.proposal.total_setup_cents).toBe(160000);
    expect(detail.proposal.content.pixPayload).toBeNull(); expect(detail.qr).toBeNull();
  });

  it("moves sent proposals to the funnel and accepts exact totals with one renewal task atomically", async () => {
    const leadId = await setup();
    const initial = db.native.prepare("SELECT deal_value_cents FROM leads WHERE id = ?").get(leadId);
    expect(initial).toEqual({ deal_value_cents: 160000 });
    await createLeadUpdateHandler({ getDatabase: async () => db, now: () => timestamp })(request({ status: "contatado" }, "PATCH"), context(leadId));
    const { id } = await (await propose(leadId)).json() as { id: string };
    const handlers = createProposalDetailHandler({ getDatabase: async () => db, now: () => timestamp });
    db.native.prepare("UPDATE leads SET closed_at = ? WHERE id = ?").run(timestamp - 86400000, leadId);
    expect((await handlers.PATCH(request({ status: "enviada" }, "PATCH"), context(id))).status).toBe(200);
    expect(db.native.prepare("SELECT status FROM leads WHERE id = ?").get(leadId)).toEqual({ status: "proposta" });
    expect((await handlers.PATCH(request({ status: "aceita" }, "PATCH"), context(id))).status).toBe(200);
    expect((await handlers.PATCH(request({ status: "aceita" }, "PATCH"), context(id))).status).toBe(200);
    expect(db.native.prepare("SELECT status, deal_value_cents, mrr_cents, closed_at FROM leads WHERE id = ?").get(leadId)).toEqual({ status: "fechado", deal_value_cents: 160000, mrr_cents: 14990, closed_at: timestamp });
    expect(db.native.prepare("SELECT COUNT(*) AS total FROM tasks WHERE kind = 'renewal' AND status = 'aberta'").get()).toEqual({ total: 1 });
    expect(db.native.prepare("SELECT COUNT(*) AS total FROM tasks WHERE kind LIKE 'followup_%' AND status = 'aberta'").get()).toEqual({ total: 0 });
    expect((await createLeadUpdateHandler({ getDatabase: async () => db })(request({ dealValueCents: 1 }, "PATCH"), context(leadId))).status).toBe(409);
    expect((await handlers.PATCH(request({ status: "recusada" }, "PATCH"), context(id))).status).toBe(409);
    const contractHandler = createContractHandler(async () => db);
    const generated = await contractHandler(request({}), context(id));
    expect(generated.status).toBe(200);
    const contract = await generated.json() as { text: string };
    expect(contract.text).toContain("LGPD"); expect(contract.text).toContain("R$ 1.600,00");
    const edited = `${contract.text}\nCondição adicional revisada pelas partes.`;
    expect((await contractHandler(request({ text: edited }), context(id))).status).toBe(200);
    expect(db.native.prepare("SELECT COUNT(*) AS total FROM contracts WHERE proposal_id = ?").get(id)).toEqual({ total: 1 });
  });

  it("requires acceptance for contracts, blocks suppressed sends and rejects expired acceptances", async () => {
    const leadId = await setup();
    const { id } = await (await propose(leadId)).json() as { id: string };
    expect((await createContractHandler(async () => db)(request({}), context(id))).status).toBe(409);
    db.native.prepare("INSERT INTO suppression (id, type, value_normalized, reason, created_at) VALUES ('suppression', 'nome', ?, 'Teste', ?)").run("negocio de teste", timestamp);
    expect((await createProposalDetailHandler({ getDatabase: async () => db }).PATCH(request({ status: "enviada" }, "PATCH"), context(id))).status).toBe(409);
    expect(db.native.prepare("SELECT status FROM proposals WHERE id = ?").get(id)).toEqual({ status: "rascunho" });
    const late = createProposalDetailHandler({ getDatabase: async () => db, now: () => timestamp + 9 * 86400000 });
    expect((await late.PATCH(request({ status: "aceita" }, "PATCH"), context(id))).status).toBe(409);
  });

  it("encrypts optional Pix keys, never returns them in configuration and can remove them", async () => {
    await setup();
    const secret = new Uint8Array(32).fill(4);
    const config = { ...defaultSalesConfig, pix: { type: "email" as const, receiver: "Agência", city: "Rio" } };
    const saved = await saveSalesConfig(config, "pagamento@example.com", false, db, secret);
    expect(saved.pixConfigured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("pagamento@example.com");
    expect(JSON.stringify(db.native.prepare("SELECT ciphertext FROM secrets").all())).not.toContain("pagamento@example.com");
    expect(await readPixKey(db, secret)).toBe("pagamento@example.com");
    await saveSalesConfig(config, undefined, true, db, secret);
    expect((await getSalesConfig(db)).pixConfigured).toBe(false);
  });
});

describe("message preparation", () => {
  it("omits local previews, logs actions and blocks suppression or unavailable channels", async () => {
    const leadId = await setup();
    db.native.prepare("INSERT INTO sites (id, lead_id, name, kind, style, published_url, created_at) VALUES ('site', ?, 'Prévia', 'landing', 'clean', 'http://localhost:3210/preview', ?)").run(leadId, timestamp);
    const previewHandler = createMessageHandler(false, async () => db);
    const preview = await previewHandler(new Request("http://127.0.0.1/message?channel=whatsapp&template=abordagem"), context(leadId));
    const data = await preview.json() as { text: string; href: string };
    expect(data.text).not.toContain("prévia"); expect(data.href).toContain("https://wa.me/5521912345678?text=");
    const prepare = createMessageHandler(true, async () => db);
    expect((await prepare(request({ channel: "whatsapp", template: "followup_d5" }), context(leadId))).status).toBe(200);
    expect(db.native.prepare("SELECT COUNT(*) AS total FROM lead_events WHERE kind = 'mensagem_preparada'").get()).toEqual({ total: 1 });
    db.native.prepare("UPDATE leads SET email = NULL WHERE id = ?").run(leadId);
    expect((await prepare(request({ channel: "email", template: "abordagem" }), context(leadId))).status).toBe(409);
    db.native.prepare("INSERT INTO suppression (id, type, value_normalized, reason, created_at) VALUES ('suppression', 'telefone', '5521912345678', 'Teste', ?)").run(timestamp);
    expect((await prepare(request({ channel: "whatsapp", template: "abordagem" }), context(leadId))).status).toBe(409);
  });
});


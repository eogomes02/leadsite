import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createLeadUpdateHandler } from "../../lib/crm/lead-update-handler";
import { createTaskHandlers } from "../../lib/crm/tasks-handler";
import { createLeadDeleteHandler } from "../../lib/crm/lead-delete-handler";
import { defaultSettings, saveAppSettings } from "../../lib/db/settings-store";

const now = 1_800_000_000_000;
let database: AppDatabase | undefined;

afterEach(() => { database?.native.close(); database = undefined; });

async function setup() {
  database = await openDatabase(":memory:", process.cwd());
  await saveAppSettings({ ...defaultSettings, agencyName: "Agência", followupsEnabled: true }, database);
  const leads = createLeadCollectionHandlers({ getDatabase: async () => database!, now: () => now, createId: () => "lead-1" });
  await leads.POST(new Request("http://127.0.0.1:3210/api/leads", {
    method: "POST", body: JSON.stringify({ items: [{
      source: "osm", osmRef: "node/123", name: "Restaurante Central", category: "restaurante",
      latitude: -22.97, longitude: -43.18, distanceM: 20, street: "Rua A", houseNumber: "10",
      suburb: "Copacabana", city: "Rio de Janeiro", postcode: null, phone: "+5521912345678",
      whatsapp: null, email: null, website: null, facebook: null, instagram: null, openingHours: null,
    }] }),
  }));
  return {
    update: createLeadUpdateHandler({ getDatabase: async () => database!, now: () => now, createId: (() => { let n = 0; return () => `event-${++n}`; })() }),
    tasks: createTaskHandlers({ getDatabase: async () => database!, now: () => now, createId: (() => { let n = 0; return () => `task-${++n}`; })() }),
  };
}

function patchLead(update: ReturnType<typeof createLeadUpdateHandler>, body: Record<string, unknown>) {
  return update(new Request("http://127.0.0.1:3210/api/leads/lead-1", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "lead-1" }),
  });
}

describe("CRM workflow handlers", () => {
  it("creates D+2 and D+5 follow-ups when a lead becomes contacted", async () => {
    const { update } = await setup();
    const response = await patchLead(update, { status: "contatado" });
    const tasks = database!.native.prepare("SELECT kind, due_at, status FROM tasks WHERE lead_id = ? ORDER BY due_at").all("lead-1");

    expect(response.status).toBe(200);
    expect(tasks).toEqual([
      { kind: "followup_d2", due_at: now + 2 * 86_400_000, status: "aberta" },
      { kind: "followup_d5", due_at: now + 5 * 86_400_000, status: "aberta" },
    ]);
  });

  it("uses the configured follow-up delays or disables automatic tasks", async () => {
    const { update } = await setup();
    await saveAppSettings({ ...defaultSettings, agencyName: "Agência", followupsEnabled: true, followupD2Days: 3, followupD5Days: 9 }, database);
    await patchLead(update, { status: "contatado" });
    expect(database!.native.prepare("SELECT kind, due_at FROM tasks ORDER BY due_at").all()).toEqual([
      { kind: "followup_d2", due_at: now + 3 * 86_400_000 }, { kind: "followup_d5", due_at: now + 9 * 86_400_000 },
    ]);

    await saveAppSettings({ ...defaultSettings, agencyName: "Agência", followupsEnabled: false }, database);
    database!.native.prepare("DELETE FROM tasks").run();
    await patchLead(update, { status: "respondeu" });
    await patchLead(update, { status: "contatado" });
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM tasks").get()).toEqual({ total: 0 });
  });

  it("cancels only pending follow-ups on reply and preserves renewal tasks", async () => {
    const { update } = await setup();
    await patchLead(update, { status: "contatado" });
    database!.native.prepare("INSERT INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("renewal-1", "lead-1", "renewal", "Renovação", now, "aberta", "renewal-1", now);

    const response = await patchLead(update, { status: "respondeu" });
    const tasks = database!.native.prepare("SELECT kind, status FROM tasks ORDER BY kind").all();

    expect(response.status).toBe(200);
    expect(tasks).toEqual([
      { kind: "followup_d2", status: "cancelada" },
      { kind: "followup_d5", status: "cancelada" },
      { kind: "renewal", status: "aberta" },
    ]);
  });

  it("records close date and schedules renewal seven days before its due date", async () => {
    const { update } = await setup();
    const renewalDate = new Date(now + 365 * 86_400_000).toISOString().slice(0, 10);
    const response = await patchLead(update, { status: "fechado", mrrCents: 19_900, renewalDate, paymentStatus: "em_dia" });
    const lead = database!.native.prepare("SELECT status, closed_at, mrr_cents, renewal_date FROM leads WHERE id = ?").get("lead-1");
    const renewal = database!.native.prepare("SELECT kind, due_at, status FROM tasks WHERE kind = 'renewal'").get();
    const expectedDue = new Date(`${renewalDate}T12:00:00`).getTime() - 7 * 86_400_000;

    expect(response.status).toBe(200);
    expect(lead).toEqual({ status: "fechado", closed_at: now, mrr_cents: 19_900, renewal_date: renewalDate });
    expect(renewal).toEqual({ kind: "renewal", due_at: expectedDue, status: "aberta" });
  });

  it("defaults a closed lead renewal to twelve calendar months ahead", async () => {
    const { update } = await setup();
    const response = await patchLead(update, { status: "fechado" });
    const renewalDate = database!.native.prepare("SELECT renewal_date FROM leads WHERE id = ?").get("lead-1") as { renewal_date: string };
    const expectedDate = new Date(now); expectedDate.setFullYear(expectedDate.getFullYear() + 1);
    expect(response.status).toBe(200);
    expect(renewalDate.renewal_date).toBe(expectedDate.toISOString().slice(0, 10));
  });

  it("creates and completes a manual task through the task API", async () => {
    const { tasks } = await setup();
    const created = await tasks.POST(new Request("http://127.0.0.1:3210/api/tasks", {
      method: "POST", body: JSON.stringify({ leadId: "lead-1", title: "Separar referências", dueAt: now + 60_000 }),
    }));
    expect(created.status).toBe(201);
    const result = await created.json() as { task: { id: string; kind: string; status: string } };
    const completed = await tasks.PATCH(new Request(`http://127.0.0.1:3210/api/tasks/${result.task.id}`, {
      method: "PATCH", body: JSON.stringify({ status: "concluida" }),
    }), { params: Promise.resolve({ id: result.task.id }) });

    expect(result.task).toMatchObject({ id: "task-1", kind: "manual", status: "aberta" });
    expect(completed.status).toBe(200);
    expect(database!.native.prepare("SELECT status FROM tasks WHERE id = ?").get(result.task.id)).toEqual({ status: "concluida" });
  });

  it("deletes a lead and preserves minimal suppression entries when requested", async () => {
    await setup();
    const deleteLead = createLeadDeleteHandler({ getDatabase: async () => database!, now: () => now, createId: (() => { let n = 0; return () => `suppression-${++n}`; })() });
    const response = await deleteLead(new Request("http://127.0.0.1:3210/api/leads/lead-1", { method: "DELETE", body: JSON.stringify({ retainSuppression: true }) }), { params: Promise.resolve({ id: "lead-1" }) });

    expect(response.status).toBe(200);
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM leads").get()).toEqual({ total: 0 });
    expect(database!.native.prepare("SELECT type FROM suppression ORDER BY type").all()).toEqual([{ type: "nome" }, { type: "osm_ref" }, { type: "telefone" }]);
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM lead_events").get()).toEqual({ total: 0 });
  });
});


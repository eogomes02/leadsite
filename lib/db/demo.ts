import type { AppDatabase } from "./index";
import { defaultSettings, saveAppSettings } from "./settings-store";
import { scoreLead } from "../scoring/score-lead";
export const DEMO_MARKER = "demo_fixture_v1";
export async function seedDemo(db: AppDatabase, now = Date.now()) {
  if (db.native.prepare("SELECT key FROM settings WHERE key = ?").get(DEMO_MARKER)) return { created: false, count: 6 };
  for (const table of ["leads", "proposals", "sites", "secrets", "settings", "suppression"]) if ((db.native.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count) throw new Error("A demonstração só pode ser criada em uma base nova. Nenhum dado existente foi alterado.");
  const examples = [["restaurante", "Restaurante Aurora", "novo"], ["beleza", "Salão Íris", "contatado"], ["saude", "Clínica Horizonte", "respondeu"], ["fitness", "Academia Movimento", "proposta"], ["automotivo", "Oficina Trajeto", "fechado"], ["juridico", "Escritório Norte", "perdido"]];
  db.native.transaction(() => {
    for (const [index, [category, name, status]] of examples.entries()) {
      const id = `demo-business-${index + 1}`, score = scoreLead({ category: category! });
      db.native.prepare("INSERT INTO leads (id, name, category, city, need, reach, opportunity, tier, reasons_json, status, notes, source, deal_value_cents, mrr_cents, closed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)").run(id, `DEMONSTRAÇÃO — ${name}`, category, "Cidade fictícia", score.need, score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), status, "DADOS FICTÍCIOS: não representam negócios reais. Sem telefone, e-mail, site ou coordenadas. Não contatar.", status === "fechado" ? 150_000 : 0, status === "fechado" ? 3900 : 0, status === "fechado" ? now : null, now, now);
      db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'demo_seed', ?, ?)").run(`demo-event-${index}`, id, JSON.stringify({ synthetic: true }), now);
      if (["novo", "contatado", "proposta"].includes(status!)) db.native.prepare("INSERT INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, 'manual', ?, ?, 'aberta', ?, ?)").run(`demo-task-${index}`, id, "DEMONSTRAÇÃO — revisar proposta fictícia", now + (index - 1) * 86_400_000, `demo-task-${index}`, now);
    }
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'true', ?)").run(DEMO_MARKER, now);
  }).immediate();
  await saveAppSettings({ ...defaultSettings, agencyName: "DEMONSTRAÇÃO — Agência fictícia", agencyCity: "Cidade fictícia", onboardingComplete: true, followupsEnabled: false }, db);
  return { created: true, count: examples.length };
}


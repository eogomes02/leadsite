"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Check, CircleAlert, Plus } from "lucide-react";
import { requestMutation } from "@/lib/client/api";

type Task = { id: string; leadId: string; kind: string; title: string; dueAt: number; status: string; contactAllowed: boolean; lead: { name: string; phone: string | null; whatsapp: string | null; city: string | null; suburb: string | null } };
type LeadOption = { id: string; name: string };

export function TodayPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState(localDateTimeInput());
  const [leadId, setLeadId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const [tasksResponse, leadsResponse] = await Promise.all([
        fetch("/api/tasks?range=today&status=aberta&limit=200", { cache: "no-store" }),
        fetch("/api/leads?sort=name&order=asc&limit=100", { cache: "no-store" }),
      ]);
      const [taskData, leadData] = await Promise.all([tasksResponse.json(), leadsResponse.json()]) as [{ items?: Task[]; error?: { message?: string } }, { items?: LeadOption[] }];
      if (!tasksResponse.ok || !taskData.items) throw new Error(taskData.error?.message ?? "Não foi possível carregar as tarefas.");
      setTasks(taskData.items); setLeads(leadData.items ?? []); setLeadId((current) => current || leadData.items?.[0]?.id || "");
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar as tarefas."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function createTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!leadId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await requestMutation("/api/tasks", "POST", { leadId, title, dueAt: new Date(dueAt).getTime() });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível criar a tarefa.");
      setTitle(""); setNotice("Tarefa adicionada."); await load();
    } catch (createError) { setError(createError instanceof Error ? createError.message : "Não foi possível criar a tarefa."); }
    finally { setBusy(false); }
  }

  async function setTaskStatus(task: Task, status: "aberta" | "concluida") {
    setError("");
    try {
      const response = await requestMutation(`/api/tasks/${encodeURIComponent(task.id)}`, "PATCH", { status });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível atualizar a tarefa.");
      await load();
    } catch (updateError) { setError(updateError instanceof Error ? updateError.message : "Não foi possível atualizar a tarefa."); }
  }

  const openTasks = tasks.filter((task) => task.status === "aberta");
  const overdue = openTasks.filter((task) => task.dueAt < startOfToday());
  const todays = openTasks.filter((task) => task.dueAt >= startOfToday() && task.dueAt <= endOfToday());
  const upcoming = openTasks.filter((task) => task.dueAt > endOfToday());

  return <div className="section-page crm-work-page">
    <div className="page-title-row"><div><span className="eyebrow">PRÓXIMAS TAREFAS</span><h1>Hoje</h1><p className="page-subtitle">Follow-ups e renovações que pedem sua atenção.</p></div><span className="lead-total-pill">{openTasks.length} abertas</span></div>
    {error ? <p className="form-error" role="alert">{error}<button className="text-button" type="button" onClick={() => void load()}>Tentar novamente</button></p> : null}
    {notice ? <p className="settings-feedback" role="status">{notice}</p> : null}
    <form className="task-create-form" onSubmit={createTask}>
      <label className="field-label">Lead<select required value={leadId} onChange={(event) => setLeadId(event.currentTarget.value)}><option value="" disabled>Selecione um lead</option>{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.name}</option>)}</select></label>
      <label className="field-label">Tarefa<input required maxLength={200} value={title} onChange={(event) => setTitle(event.currentTarget.value)} placeholder="Ex.: preparar proposta" /></label>
      <label className="field-label">Data e hora<input required type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.currentTarget.value)} /></label>
      <button className="button button-primary" type="submit" disabled={busy || !leads.length}><Plus size={16} />{busy ? "Adicionando…" : "Adicionar tarefa"}</button>
    </form>
    {overdue.length + todays.length + upcoming.length ? <div className="task-groups">
      {overdue.length ? <TaskGroup title="Atrasadas" icon={<CircleAlert size={16} />} items={overdue} onStatus={setTaskStatus} /> : null}
      {todays.length ? <TaskGroup title="Hoje" icon={<CalendarClock size={16} />} items={todays} onStatus={setTaskStatus} /> : null}
      {upcoming.length ? <TaskGroup title="Próximas renovações" icon={<CalendarClock size={16} />} items={upcoming} onStatus={setTaskStatus} /> : null}
    </div> : <section className="empty-state-card"><div className="empty-icon"><Check size={22} /></div><h2>Tudo em dia</h2><p>As tarefas vencidas e do dia aparecerão aqui.</p></section>}
  </div>;
}

function TaskGroup({ title, icon, items, onStatus }: { title: string; icon: React.ReactNode; items: Task[]; onStatus: (task: Task, status: "aberta" | "concluida") => void }) {
  return <section className="task-group"><header><h2>{icon}{title}</h2><span>{items.length}</span></header><ul>{items.map((task) => {
    const phone = (task.lead.whatsapp ?? task.lead.phone)?.replace(/\D/g, "") ?? "";
    return <li key={task.id}><div className="task-item-main"><strong>{task.title}</strong><Link href={`/leads/${encodeURIComponent(task.leadId)}`}>{task.lead.name}</Link><small>{formatTaskDate(task.dueAt)} · {[task.lead.suburb, task.lead.city].filter(Boolean).join(" · ") || task.kind}</small></div><div className="task-actions">{task.contactAllowed && /^[1-9]\d{7,14}$/.test(phone) ? <Link className="button button-secondary" href={`/leads/${encodeURIComponent(task.leadId)}?message=${task.kind === "followup_d5" ? "followup_d5" : "followup_d2"}`}>Preparar follow-up</Link> : task.contactAllowed ? null : <span className="suppressed-pill">Não contatar</span>}<button className="button button-secondary" type="button" onClick={() => onStatus(task, "concluida")}><Check size={14} />Concluir</button></div></li>;
  })}</ul></section>;
}

function startOfToday() { const date = new Date(); date.setHours(0, 0, 0, 0); return date.getTime(); }
function endOfToday() { const date = new Date(); date.setHours(23, 59, 59, 999); return date.getTime(); }
function formatTaskDate(value: number) { return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" }).format(value); }
function localDateTimeInput() { const date = new Date(Date.now() + 60 * 60_000); const pad = (value: number) => String(value).padStart(2, "0"); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; }


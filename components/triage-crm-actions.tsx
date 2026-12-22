"use client";
import { useState, type FormEvent } from "react";
import { requestMutation } from "@/lib/client/api";
export function TriageCrmActions({ leadId }: { leadId: string }) {
  const [note, setNote] = useState(""), [title, setTitle] = useState(""), [due, setDue] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  async function submit(event: FormEvent, kind: "note" | "task") {
    event.preventDefault(); setError(null); setMessage(null); setBusy(true);
    try {
      const response = await requestMutation(kind === "note" ? `/api/leads/${encodeURIComponent(leadId)}` : "/api/tasks", kind === "note" ? "PATCH" : "POST", kind === "note" ? { appendNote: note } : { leadId, title, dueAt: new Date(due).getTime() }, { signal: AbortSignal.timeout(8000) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível confirmar a gravação. Confira o CRM antes de repetir.");
      if (kind === "note") setNote(""); else { setTitle(""); setDue(""); }
      setMessage(kind === "note" ? "Observação adicionada às notas do CRM." : "Tarefa criada no CRM. Nenhuma mensagem foi enviada.");
    } catch (error) { setError(error instanceof Error && error.name !== "TimeoutError" ? error.message : "Não foi possível confirmar a gravação. Confira o CRM antes de repetir."); } finally { setBusy(false); }
  }
  return <details className="triage-crm-actions"><summary>Observações e acompanhamento</summary>
    <p>Estas ações alteram apenas o lead salvo. Não substituem notas anteriores nem enviam mensagens.</p>
    <form onSubmit={event => void submit(event, "note")}><label>Adicionar observação comercial<textarea value={note} onChange={e => setNote(e.target.value)} maxLength={2000} required rows={3} disabled={busy} /></label><button className="button button-secondary" disabled={busy || !note.trim()}>Adicionar observação</button></form>
    <form onSubmit={event => void submit(event, "task")}><label>Título do acompanhamento<input value={title} onChange={e => setTitle(e.target.value)} required maxLength={200} disabled={busy} /></label><label>Data e hora do acompanhamento<input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} required disabled={busy} /></label><button className="button button-secondary" disabled={busy || !title.trim() || !due}>Criar acompanhamento</button></form>
    {(note || title || due) && <p>Rascunhos acima ainda não foram salvos; conclua antes de trocar de registro.</p>}
    {message && <p role="status">{message}</p>}{error && <p role="alert" className="form-error">{error}</p>}
  </details>;
}


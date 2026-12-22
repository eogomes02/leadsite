"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, GripVertical, Kanban } from "lucide-react";
import { requestMutation } from "@/lib/client/api";

const stages = [
  ["novo", "Novo"], ["contatado", "Contatado"], ["respondeu", "Respondeu"],
  ["proposta", "Proposta enviada"], ["fechado", "Fechado"], ["perdido", "Perdido"],
] as const;
type Lead = { id: string; name: string; category: string; suburb: string | null; city: string | null; status: string; dealValueCents: number; opportunity: number | null };

export function FunnelPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [draggedId, setDraggedId] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/leads?sort=updated&order=desc&limit=100", { cache: "no-store" });
      const result = await response.json() as { items?: Lead[]; error?: { message?: string } };
      if (!response.ok || !result.items) throw new Error(result.error?.message ?? "Não foi possível carregar o funil.");
      setLeads(result.items);
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar o funil."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function move(lead: Lead, status: string) {
    if (lead.status === status) return;
    setBusyId(lead.id); setError("");
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(lead.id)}`, "PATCH", { status });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível mover o lead.");
      setLeads((current) => current.map((item) => item.id === lead.id ? { ...item, status } : item));
    } catch (moveError) { setError(moveError instanceof Error ? moveError.message : "Não foi possível mover o lead."); }
    finally { setBusyId(""); setDraggedId(""); }
  }

  return <div className="section-page crm-work-page">
    <div className="page-title-row"><div><span className="eyebrow">ACOMPANHAMENTO</span><h1>Funil</h1><p className="page-subtitle">Acompanhe cada conversa até a decisão.</p></div><span className="lead-total-pill">{leads.length} leads</span></div>
    {error ? <p className="form-error" role="alert">{error}<button className="text-button" type="button" onClick={() => void load()}>Tentar novamente</button></p> : null}
    {!loading && leads.length ? <p className="field-hint kanban-hint">Arraste os cartões para mover entre etapas ou use o seletor em cada cartão. Role horizontalmente para ver todas as etapas.</p> : null}
    {loading ? <div className="inline-note" role="status" aria-busy="true">Carregando o funil…</div> : leads.length ? <div className="kanban-board" aria-label="Quadro do funil">
      {stages.map(([status, label]) => {
        const items = leads.filter((lead) => lead.status === status);
        const total = items.reduce((sum, lead) => sum + lead.dealValueCents, 0);
        return <section key={status} className={`kanban-column stage-${status}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const lead = leads.find((item) => item.id === (event.dataTransfer.getData("text/plain") || draggedId)); if (lead) void move(lead, status); }}>
          <header><div><h2>{label}</h2><span>{items.length}</span></div><small>{formatCurrency(total)}</small></header>
          <div className="kanban-cards">
            {items.map((lead) => <article key={lead.id} className="kanban-card" draggable onDragStart={(event) => { setDraggedId(lead.id); event.dataTransfer.setData("text/plain", lead.id); event.dataTransfer.effectAllowed = "move"; }}>
              <div className="kanban-card-title"><GripVertical size={14} aria-hidden="true" /><Link href={`/leads/${encodeURIComponent(lead.id)}`}>{lead.name}<ArrowRight size={13} aria-hidden="true" /></Link></div>
              <p>{[lead.suburb, lead.city].filter(Boolean).join(" · ") || lead.category}</p>
              <strong>{formatCurrency(lead.dealValueCents)}</strong>
              <label className="kanban-move-label">Mover para<select aria-label={`Mover ${lead.name} para`} value={lead.status} disabled={busyId === lead.id} onChange={(event) => void move(lead, event.currentTarget.value)}>{stages.map(([value, stage]) => <option value={value} key={value}>{stage}</option>)}</select></label>
            </article>)}
            {!items.length ? <p className="kanban-empty">Solte um lead nesta etapa</p> : null}
          </div>
        </section>;
      })}
    </div> : <section className="empty-state-card"><div className="empty-icon"><Kanban size={22} /></div><h2>Nenhum lead no funil</h2><p>Salve um negócio no CRM ou cadastre um lead manualmente para começar.</p><Link className="button button-primary" href="/leads">Abrir Leads</Link></section>}
  </div>;
}

function formatCurrency(value: number) { return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100); }


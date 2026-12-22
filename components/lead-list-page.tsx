"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, Search, UsersRound } from "lucide-react";
import type { FormEvent } from "react";
import { categoryLabels } from "./search-types";
import type { CategoryId } from "./search-types";
import { LeadEntryActions } from "./lead-entry-dialog";
import { requestMutation } from "@/lib/client/api";
import { z } from "zod";
import { needsProbableReview, type ProbableMark } from "@/lib/scoring/probable";
import type { PresenceReview } from "@/lib/scoring/presence-review";
import { ProbableBadge } from "./probable-badge";

const savedFilterSchema = z.array(z.object({ name: z.string().min(1).max(50), query: z.string().max(120), status: z.string(), tier: z.string() }).strict()).max(30);

type LeadListItem = {
  probableVerification?: ProbableMark | null; presenceReview?: PresenceReview | null;
  id: string; name: string; category: CategoryId; city: string | null; suburb: string | null;
  need: number | null; reach: number | null; opportunity: number | null; tier: string | null; status: string;
  website: string | null; phone: string | null; contactAllowed?: boolean; paymentStatus?: string;
};

export function LeadListPage() {
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [leads, setLeads] = useState<LeadListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [tierFilter, setTierFilter] = useState("");
  const [sort, setSort] = useState("opportunity");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState("contatado");
  const [retainSuppression, setRetainSuppression] = useState(false);
  const [savedFilters, setSavedFilters] = useState<{ name: string; query: string; status: string; tier: string }[]>([]);
  const [savedFilter, setSavedFilter] = useState("");

  const load = useCallback(async (value: string, status: string, tier: string, orderBy: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sort: orderBy, order: orderBy === "name" ? "asc" : "desc", limit: "100" });
      if (value) params.set("q", value);
      if (status) params.set("status", status);
      if (tier) params.set("tier", tier);
      const response = await fetch(`/api/leads?${params}`, { cache: "no-store" });
      const data = await response.json() as { total?: number; items?: LeadListItem[]; error?: { message?: string } };
      if (!response.ok || !data.items) throw new Error(data.error?.message ?? "Não foi possível carregar o CRM.");
      setLeads(data.items);
      setTotal(data.total ?? data.items.length);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar o CRM.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(query, statusFilter, tierFilter, sort); }, [load, query, statusFilter, tierFilter, sort]);
  useEffect(() => {
    try {
      const parsed = savedFilterSchema.safeParse(JSON.parse(window.localStorage.getItem("leadsite-saved-filters") ?? "[]") as unknown);
      setSavedFilters(parsed.success ? parsed.data : []);
    } catch { setSavedFilters([]); }
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(searchText.trim()); setSavedFilter("");
  }

  function saveFilter() {
    const name = window.prompt("Nome para este filtro:");
    if (!name?.trim()) return;
    const next = [...savedFilters.filter((filter) => filter.name !== name.trim()), { name: name.trim().slice(0, 50), query, status: statusFilter, tier: tierFilter }];
    setSavedFilters(next); window.localStorage.setItem("leadsite-saved-filters", JSON.stringify(next)); setSavedFilter(name.trim());
  }

  function selectLead(id: string, checked: boolean) {
    setSelectedIds((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id));
  }

  async function changeSelectedStatus() {
    setError(null);
    try {
      const responses = await Promise.all(selectedIds.map((id) => requestMutation(`/api/leads/${encodeURIComponent(id)}`, "PATCH", { status: bulkStatus })));
      if (responses.some((response) => !response.ok)) throw new Error();
      setSelectedIds([]); await load(query, statusFilter, tierFilter, sort);
    } catch { setError("Não foi possível atualizar todos os leads selecionados."); }
  }

  async function deleteSelected() {
    if (!selectedIds.length || !window.confirm(`Excluir definitivamente ${selectedIds.length} leads?`)) return;
    try {
      const responses = await Promise.all(selectedIds.map((id) => requestMutation(`/api/leads/${encodeURIComponent(id)}`, "DELETE", { retainSuppression })));
      if (responses.some((response) => !response.ok)) throw new Error();
      setSelectedIds([]); await load(query, statusFilter, tierFilter, sort);
    } catch { setError("Não foi possível excluir todos os leads selecionados."); }
  }

  return (
    <div className="section-page leads-page">
      <div className="page-title-row">
        <div><span className="eyebrow">SEUS CONTATOS</span><h1>Leads</h1><p className="page-subtitle">Negócios que você guardou para acompanhar com cuidado.</p></div>
        <span className="lead-total-pill">{total} {total === 1 ? "lead" : "leads"}</span>
      </div>

      <LeadEntryActions onSaved={() => void load(query, statusFilter, tierFilter, sort)} />

      <div className="lead-filter-toolbar">
        <label className="field-label">Etapa<select value={statusFilter} onChange={(event) => { setStatusFilter(event.currentTarget.value); setSavedFilter(""); }}><option value="">Todas</option>{[["novo", "Novo"], ["contatado", "Contatado"], ["respondeu", "Respondeu"], ["proposta", "Proposta enviada"], ["fechado", "Fechado"], ["perdido", "Perdido"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="field-label">Oportunidade<select value={tierFilter} onChange={(event) => { setTierFilter(event.currentTarget.value); setSavedFilter(""); }}><option value="">Todas</option><option>Quente</option><option>Morno</option><option>Frio</option><option>Não analisado</option><option>Verificar</option></select></label>
        <label className="field-label">Ordenar<select value={sort} onChange={(event) => setSort(event.currentTarget.value)}><option value="opportunity">Oportunidade</option><option value="updated">Atualização</option><option value="name">Nome</option></select></label>
        <button className="button button-secondary" type="button" onClick={saveFilter}>Salvar filtro</button>
        {savedFilters.length ? <label className="field-label">Filtros salvos<select value={savedFilter} onChange={(event) => { const filter = savedFilters.find((item) => item.name === event.currentTarget.value); setSavedFilter(event.currentTarget.value); if (filter) { setQuery(filter.query); setSearchText(filter.query); setStatusFilter(filter.status); setTierFilter(filter.tier); } }}><option value="">Escolher filtro</option>{savedFilters.map((filter) => <option key={filter.name}>{filter.name}</option>)}</select></label> : null}
      </div>

      {leads.length ? <div className="bulk-toolbar"><label><input type="checkbox" aria-label="Selecionar todos os leads visíveis" checked={leads.every((lead) => selectedIds.includes(lead.id))} onChange={(event) => setSelectedIds(event.currentTarget.checked ? leads.map((lead) => lead.id) : [])} />Selecionar visíveis</label>{selectedIds.length ? <><span>{selectedIds.length} selecionados</span><select aria-label="Nova etapa para selecionados" value={bulkStatus} onChange={(event) => setBulkStatus(event.currentTarget.value)}>{[["novo", "Novo"], ["contatado", "Contatado"], ["respondeu", "Respondeu"], ["proposta", "Proposta"], ["fechado", "Fechado"], ["perdido", "Perdido"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="button button-secondary" type="button" onClick={() => void changeSelectedStatus()}>Atualizar etapa</button><a className="button button-secondary" href={`/api/export/leads.csv?ids=${encodeURIComponent(selectedIds.join(","))}`}>Exportar selecionados</a><label className="bulk-retain"><input type="checkbox" checked={retainSuppression} onChange={(event) => setRetainSuppression(event.currentTarget.checked)} />Manter bloqueio ao excluir</label><button className="button button-danger" type="button" onClick={() => void deleteSelected()}>Excluir</button></> : null}</div> : null}

      <form className="lead-search-form" onSubmit={submit} role="search">
        <label className="sr-only" htmlFor="lead-search">Buscar nos leads</label>
        <Search aria-hidden="true" size={17} />
        <input id="lead-search" type="search" value={searchText} onChange={(event) => setSearchText(event.currentTarget.value)} placeholder="Buscar por nome, bairro ou cidade" />
        <button className="button button-secondary" type="submit">Buscar</button>
      </form>

      {error ? <div className="inline-error" role="alert">{error}<button className="text-button" type="button" onClick={() => void load(query, statusFilter, tierFilter, sort)}>Tentar novamente</button></div> : null}
      {loading ? (
        <div className="lead-list-skeleton" role="status" aria-busy="true" aria-label="Carregando leads">
          {[0, 1, 2].map((item) => <div className="lead-skeleton-row" key={item} />)}
        </div>
      ) : leads.length ? (
        <div className="lead-list" aria-label="Leads salvos">
          {leads.map((lead) => <div className="selectable-lead-row" key={lead.id}><label><input type="checkbox" aria-label={`Selecionar ${lead.name}`} checked={selectedIds.includes(lead.id)} onChange={(event) => selectLead(lead.id, event.currentTarget.checked)} /></label><LeadRow lead={lead} /></div>)}
        </div>
      ) : (
        <section className="empty-state-card lead-empty-state">
          <div className="empty-icon"><UsersRound aria-hidden="true" size={23} /></div>
          <h2>{query ? "Nenhum lead corresponde à busca" : "Seu CRM ainda está vazio"}</h2>
          <p>{query ? "Tente outro nome, bairro ou cidade." : "Faça uma busca na sua região e salve os negócios que quer acompanhar."}</p>
          {!query ? <Link className="button button-primary" href="/buscar">Buscar negócios<ArrowUpRight aria-hidden="true" size={16} /></Link> : null}
        </section>
      )}
    </div>
  );
}

function LeadRow({ lead }: { lead: LeadListItem }) {
  const tier = lead.tier ?? "Não analisado";
  const tierClass = tier === "Quente" ? "hot" : tier === "Morno" ? "warm" : tier === "Frio" ? "cool" : "unknown";
  return (
    <Link className="lead-list-row" href={`/leads/${encodeURIComponent(lead.id)}`}>
      <span className={`result-tier-icon ${tierClass}`} aria-hidden="true"><UsersRound size={16} /></span>
      <span className="lead-row-main"><strong>{lead.name}{lead.contactAllowed === false ? <em className="suppressed-pill">Não contatar</em> : null}{lead.paymentStatus === "atrasado" ? <em className="payment-risk-label">Pagamento atrasado</em> : null}</strong><small>{categoryLabels[lead.category]} · {[lead.suburb, lead.city].filter(Boolean).join(" · ") || "Localização não informada"}</small>{needsProbableReview(lead.probableVerification,lead.presenceReview) && <ProbableBadge saved />}</span>
      <span className={`tier-label ${tierClass}`}>{tier}</span>
      <span className="lead-row-opportunity"><b>{lead.opportunity ?? "—"}</b><small>oportunidade</small></span>
      <span className={`lead-status-label status-${lead.status}`}>{statusLabel(lead.status)}</span>
      <ArrowUpRight className="lead-row-arrow" aria-hidden="true" size={16} />
    </Link>
  );
}

function statusLabel(status: string) {
  const labels: Record<string, string> = { novo: "Novo", contatado: "Contatado", respondeu: "Respondeu", proposta: "Proposta", fechado: "Fechado", perdido: "Perdido" };
  return labels[status] ?? status;
}


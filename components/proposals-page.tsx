"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { requestMutation } from "@/lib/client/api";
import type { SalesConfig } from "@/lib/proposals/config";
import { calculateTotals, type ProposalItem } from "@/lib/proposals/pricing";
import type { ProposalContent } from "@/lib/proposals/proposal-handler";

type LeadOption = { id: string; name: string; category: string };
type ProposalSummary = { id: string; name: string; status: string; version: number; total_setup_cents: number; monthly_cents: number; valid_until: string };
export const formatMoney = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const defaults = {
  solution: "Criar uma presença digital própria com informações claras e canais de contato do negócio.",
  deliverables: "Layout responsivo; conteúdo baseado em informações aprovadas; apresentação dos serviços; canais de contato; configuração básica de acessibilidade e desempenho.",
  deadline: "15 dias úteis após aceite e recebimento dos materiais necessários.",
  conditions: "Implantação paga após aceite, conforme combinado por escrito. Mensalidade a partir da publicação. Serviços anuais cobrem o primeiro período de 12 meses e dependem de renovação posterior. Alterações de escopo exigem novo orçamento.",
  acceptance: "O aceite deve ser confirmado por escrito, identificando esta versão da proposta e os responsáveis de ambas as partes.",
};

export function ProposalsPage() {
  const router = useRouter();
  const [leads, setLeads] = useState<LeadOption[]>([]);
  const [proposals, setProposals] = useState<ProposalSummary[]>([]);
  const [config, setConfig] = useState<SalesConfig | null>(null);
  const [leadId, setLeadId] = useState("");
  const [leadQuery, setLeadQuery] = useState("");
  const [items, setItems] = useState<ProposalItem[]>([]);
  const [copy, setCopy] = useState(defaults);
  const [days, setDays] = useState(7);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void (async () => {
    const responses = await Promise.all([fetch("/api/leads?limit=100&sort=name&order=asc"), fetch("/api/proposals"), fetch("/api/sales/settings")]);
    if (responses.some((response) => !response.ok)) throw new Error("Não foi possível carregar as propostas.");
    const [leadData, proposalData, sales] = await Promise.all(responses.map((response) => response.json())) as [{ items: LeadOption[] }, { items: ProposalSummary[] }, { config: SalesConfig }];
    const params = new URLSearchParams(window.location.search);
    const chosen = params.get("leadId") ?? leadData.items[0]?.id ?? "";
    if (chosen && !leadData.items.some((lead) => lead.id === chosen)) {
      const response = await fetch(`/api/leads/${encodeURIComponent(chosen)}`);
      if (response.ok) { const data = await response.json() as { lead: LeadOption }; leadData.items.unshift(data.lead); }
    }
    setLeads(leadData.items); setLeadId(chosen); setProposals(proposalData.items); setConfig(sales.config);
    const lead = leadData.items.find((item) => item.id === chosen);
    setItems([sales.config.catalog[lead && ["saude", "juridico"].includes(lead.category) ? 1 : 0]!, sales.config.catalog[2]!]);
    const copyId = params.get("copy");
    if (copyId) {
      const response = await fetch(`/api/proposals/${encodeURIComponent(copyId)}`);
      if (!response.ok) throw new Error("Não foi possível carregar a versão anterior.");
      const data = await response.json() as { proposal: { lead_id: string; content: ProposalContent } };
      setLeadId(data.proposal.lead_id);
      if (!leadData.items.some((lead) => lead.id === data.proposal.lead_id)) {
        const leadResponse = await fetch(`/api/leads/${encodeURIComponent(data.proposal.lead_id)}`);
        if (leadResponse.ok) { const data = await leadResponse.json() as { lead: LeadOption }; setLeads((current) => [...current, data.lead]); }
      }
      const content = data.proposal.content;
      setItems(content.items.map(({ name, billing, unitCents, quantity, discountBps }) => ({ name, billing, unitCents, quantity, discountBps })));
      setCopy({ solution: content.solution, deliverables: content.deliverables, deadline: content.deadline, conditions: content.conditions, acceptance: content.acceptance });
    }
  })().catch((error: unknown) => setError(error instanceof Error ? error.message : "Falha ao carregar propostas.")); }, []);
  async function filterLeads() {
    try {
      const response = await fetch(`/api/leads?limit=100&sort=name&order=asc&q=${encodeURIComponent(leadQuery)}`);
      if (!response.ok) throw new Error("Não foi possível filtrar leads.");
      const data = await response.json() as { items: LeadOption[] };
      setLeads((current) => [...current.filter((lead) => lead.id === leadId && !data.items.some((item) => item.id === lead.id)), ...data.items]);
    } catch (error) { setError(error instanceof Error ? error.message : "Falha ao filtrar leads."); }
  }
  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      calculateTotals(items);
      const response = await requestMutation("/api/proposals", "POST", { leadId, items, ...copy, validDays: days });
      const data = await response.json() as { id?: string; error?: { message: string } };
      if (!response.ok || !data.id) throw new Error(data.error?.message ?? "Confira a proposta.");
      router.push(`/propostas/${data.id}`);
    } catch (error) { setError(error instanceof Error ? error.message : "Não foi possível criar a proposta."); setBusy(false); }
  }
  let totals = { totalSetupCents: 0, monthlyCents: 0 };
  try { totals = calculateTotals(items); } catch { /* The form displays a validation error on submission. */ }
  return <div className="section-page proposals-page"><div className="page-title-row"><div><span className="eyebrow">VENDAS</span><h1>Propostas</h1><p className="page-subtitle">Combine escopo, prazo e investimento antes de começar.</p></div></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="proposal-layout"><aside className="detail-card proposal-history"><h2>Versões salvas</h2>{proposals.length ? <ul>{proposals.map((item) => <li key={item.id}><Link href={`/propostas/${item.id}`}><strong>{item.name}</strong><span>Versão {item.version} · {item.status}</span><b>{formatMoney(item.total_setup_cents)}</b><small>{formatMoney(item.monthly_cents)} / mês</small></Link></li>)}</ul> : <p className="muted-copy">Suas propostas aparecerão aqui. Cada criação guarda uma nova versão.</p>}</aside>
      <section className="detail-card proposal-editor"><h2>Nova proposta</h2>{!leads.length && <p className="muted-copy">Cadastre um negócio em Leads para começar.</p>}
        <div className="lead-entry-actions lead-picker"><label className="field-label">Encontrar lead<input value={leadQuery} onChange={(event) => setLeadQuery(event.currentTarget.value)} maxLength={120} /></label><button type="button" className="button button-secondary" onClick={() => void filterLeads()}>Filtrar leads</button></div>
        <form onSubmit={(event) => void create(event)}><label className="field-label">Lead da proposta<select required value={leadId} onChange={(event) => { const id = event.currentTarget.value; setLeadId(id); const lead = leads.find((item) => item.id === id); if (config) setItems([config.catalog[lead && ["saude", "juridico"].includes(lead.category) ? 1 : 0]!, config.catalog[2]!]); }}><option value="">Escolha um lead</option>{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.name}</option>)}</select></label>
          <h3>Investimento</h3><div className="proposal-item-list">{items.map((item, index) => <div className="proposal-item-editor" key={index}><label className="field-label">Item {index + 1}<input value={item.name} maxLength={150} required onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, name: event.currentTarget.value } : row))} /></label><div className="proposal-item-values"><label className="field-label">Preço unitário (R$)<input type="number" min="0" max="1000000" step="0.01" value={item.unitCents / 100} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, unitCents: Math.round(Number(event.currentTarget.value) * 100) } : row))} /></label><label className="field-label">Quantidade<input type="number" min="1" max="100" value={item.quantity} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, quantity: Number(event.currentTarget.value) } : row))} /></label><label className="field-label">Desconto (%)<input type="number" min="0" max="100" step="0.01" value={item.discountBps / 100} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, discountBps: Math.round(Number(event.currentTarget.value) * 100) } : row))} /></label></div><div className="lead-entry-actions"><label className="field-label">Cobrança<select value={item.billing} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, billing: event.currentTarget.value as ProposalItem["billing"] } : row))}><option value="setup">Implantação</option><option value="monthly">Mensal</option><option value="annual">Anual — primeiro período</option></select></label><button className="text-button" type="button" onClick={() => setItems(items.filter((_, i) => i !== index))}>Remover item {index + 1}</button></div></div>)}</div>
          {config && <label className="field-label">Adicionar do catálogo<select value="" onChange={(event) => { if (event.currentTarget.value !== "") setItems([...items, { ...config.catalog[Number(event.currentTarget.value)]! }]); }}><option value="">Escolha um serviço</option>{config.catalog.map((item, index) => <option key={index} value={index}>{item.name} · {formatMoney(item.unitCents)}</option>)}</select></label>}
          <div className="proposal-totals"><div><small>Implantação e primeiro período anual</small><strong>{formatMoney(totals.totalSetupCents)}</strong></div><div><small>Mensalidade</small><strong>{formatMoney(totals.monthlyCents)}</strong></div></div>
          {([['solution','Solução proposta'],['deliverables','Entregáveis'],['deadline','Prazo'],['conditions','Condições de pagamento'],['acceptance','Forma de aceite']] as const).map(([key, label]) => <label className="field-label" key={key}>{label}<textarea rows={key === "deadline" ? 2 : 4} required maxLength={10000} value={copy[key]} onChange={(event) => setCopy({ ...copy, [key]: event.currentTarget.value })} /></label>)}
          <label className="field-label">Validade (dias)<input type="number" min="1" max="90" value={days} onChange={(event) => setDays(Number(event.currentTarget.value))} /></label>
          <p className="muted-copy">A proposta registra o escopo combinado, sem prometer quantidade de clientes ou posição no Google.</p><button className="button button-primary" type="submit" disabled={busy || !leadId || !items.length}>{busy ? "Criando…" : "Criar versão da proposta"}</button>
        </form></section></div>
  </div>;
}


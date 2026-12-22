"use client";
import { LeadEvidence } from "./lead-evidence";
import { PresenceReviewEditor } from "./presence-review-editor";
import type { LeadEvidence as Evidence, PresenceReview, PresenceReviewInput } from "@/lib/scoring/presence-review";
import { MessageComposer } from "./message-composer";
import { needsProbableReview, type ProbableMark } from "@/lib/scoring/probable";
import { ProbableBadge } from "./probable-badge";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Clock3, Copy, ExternalLink, Globe2, Mail, MapPin, Phone, SearchCheck, ShieldAlert } from "lucide-react";
import type { FormEvent } from "react";
import { requestMutation } from "@/lib/client/api";
import { SearchMap, type MapCenter } from "./search-map";
import type { CategoryId } from "./search-types";
import { categoryLabels } from "./search-types";

type LeadDetail = {
  probableVerification?: ProbableMark | null;
  id: string; osmRef: string | null; name: string; category: CategoryId; street: string | null; houseNumber: string | null;
  suburb: string | null; city: string | null; postcode: string | null; latitude: number | null; longitude: number | null;
  phone: string | null; whatsapp: string | null; email: string | null; website: string | null; socials: Record<string, unknown>;
  estimated?: boolean; websiteConfirmedAt?: number | null; presenceReview?: PresenceReview | null; evidence?: Evidence;
  openingHours: string | null; acceptedProposalId?: string | null; analysis: { websiteType: string; status: string; message: string; signals: Record<string, boolean> | null } | null;
  need: number | null; reach: number | null; opportunity: number | null; tier: string | null; reasons: string[]; status: string;
  dealValueCents: number; mrrCents: number; renewalDate: string | null; paymentStatus: "em_dia" | "atrasado" | "cancelado"; notes: string; updatedAt: number;
  contactAllowed: boolean; suppressionReason: string | null;
};
type DetailResponse = { lead: LeadDetail; events: { id: string; kind: string; payload: unknown; createdAt: number }[]; tasks: { id: string; title: string; dueAt: number; status: string }[] };

export function LeadDetailPage({ id }: { id: string }) {
  const analysisRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    const leave = () => analysisRequest.current?.abort();
    window.addEventListener("pagehide", leave);
    return () => { leave(); window.removeEventListener("pagehide", leave); };
  }, [id]);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [notes, setNotes] = useState("");
  const [estimate, setEstimate] = useState("");
  const [mrr, setMrr] = useState("");
  const [renewalDate, setRenewalDate] = useState("");
  const [paymentStatus, setPaymentStatus] = useState<LeadDetail["paymentStatus"]>("em_dia");
  const [retainSuppression, setRetainSuppression] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [suppressionBusy, setSuppressionBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch(`/api/leads/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json() as DetailResponse | { error?: { message?: string } };
        if (!response.ok || !("lead" in data)) throw new Error("error" in data ? data.error?.message ?? "Lead não encontrado." : "Lead não encontrado.");
        if (!active) return;
        setDetail(data);
        setNotes(data.lead.notes);
        setEstimate(data.lead.dealValueCents ? (data.lead.dealValueCents / 100).toFixed(2) : "");
        setMrr(data.lead.mrrCents ? (data.lead.mrrCents / 100).toFixed(2) : "");
        setRenewalDate(data.lead.renewalDate ?? "");
        setPaymentStatus(data.lead.paymentStatus);
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : "Não foi possível carregar o lead."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  async function savePresence(value: PresenceReviewInput) {
    setReviewBusy(true); setError(null);
    try {
      const response = await requestMutation("/api/osm-local/presence", "POST", { leadId: id, ...value });
      const data = await response.json() as { error?: { message?: string } }; if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível registrar a verificação.");
      const refreshed = await fetch(`/api/leads/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!refreshed.ok) throw new Error("Verificação registrada; atualize o detalhe para conferir a classificação.");
      setDetail(await refreshed.json() as DetailResponse); setMessage("Observação manual registrada com data. Nenhuma mensagem foi enviada.");
    } finally { setReviewBusy(false); }
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const amount = estimate.trim() ? Number(estimate.replace(",", ".")) : 0;
    const recurring = mrr.trim() ? Number(mrr.replace(",", ".")) : 0;
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000 || !Number.isFinite(recurring) || recurring < 0 || recurring > 1_000_000) { setError("Informe valores válidos em reais."); return; }
    setSaving(true); setError(null); setMessage(null);
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(id)}`, "PATCH", {
        notes,
        dealValueCents: Math.round(amount * 100),
        mrrCents: Math.round(recurring * 100),
        renewalDate: renewalDate || null,
        paymentStatus,
      });
      const result = await response.json() as { lead?: { notes: string; dealValueCents: number }; error?: { message?: string } };
      if (!response.ok || !result.lead) throw new Error(result.error?.message ?? "Não foi possível salvar as alterações.");
      setDetail((current) => current ? { ...current, lead: { ...current.lead, ...result.lead } } : current);
      setMessage("Alterações salvas neste computador.");
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Não foi possível salvar as alterações."); }
    finally { setSaving(false); }
  }

  async function deleteLead() {
    if (!window.confirm("Excluir definitivamente este lead, suas tarefas e o histórico?")) return;
    setSaving(true); setError(null);
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(id)}`, "DELETE", { retainSuppression });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível excluir o lead.");
      window.location.assign("/leads");
    } catch (deleteError) { setError(deleteError instanceof Error ? deleteError.message : "Não foi possível excluir o lead."); setSaving(false); }
  }

  async function changeStatus(status: string) {
    if (!detail || status === detail.lead.status) return;
    setSaving(true); setError(null);
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(id)}`, "PATCH", { status });
      const result = await response.json() as { lead?: Partial<LeadDetail>; error?: { message?: string } };
      if (!response.ok || !result.lead) throw new Error(result.error?.message ?? "Não foi possível atualizar o status.");
      const refreshedResponse = await fetch(`/api/leads/${encodeURIComponent(id)}`, { cache: "no-store" });
      const refreshed = await refreshedResponse.json() as DetailResponse;
      if (refreshedResponse.ok && refreshed.lead) {
        setDetail(refreshed);
        setNotes(refreshed.lead.notes);
        setEstimate(refreshed.lead.dealValueCents ? (refreshed.lead.dealValueCents / 100).toFixed(2) : "");
        setMrr(refreshed.lead.mrrCents ? (refreshed.lead.mrrCents / 100).toFixed(2) : "");
        setRenewalDate(refreshed.lead.renewalDate ?? "");
        setPaymentStatus(refreshed.lead.paymentStatus);
      }
      setMessage("Status atualizado.");
    } catch (statusError) { setError(statusError instanceof Error ? statusError.message : "Não foi possível atualizar o status."); }
    finally { setSaving(false); }
  }

  async function analyzeSite() {
    analysisRequest.current?.abort();
    const controller = new AbortController(); analysisRequest.current = controller;
    setAnalyzing(true); setError(null); setMessage(null);
    try {
      const response = await requestMutation(`/api/leads/${encodeURIComponent(id)}/analyze`, "POST", undefined, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
      const result = await response.json() as { analysis?: LeadDetail["analysis"]; score?: Pick<LeadDetail, "need" | "reach" | "opportunity" | "tier" | "reasons">; error?: { message?: string } };
      if (controller.signal.aborted) return;
      if (!response.ok || !result.analysis || !result.score) throw new Error(result.error?.message ?? "Não foi possível analisar o site.");
      setDetail((current) => current ? { ...current, lead: { ...current.lead, analysis: result.analysis!, ...result.score! } } : current);
      setMessage(result.analysis.message);
    } catch (analysisError) { if (!controller.signal.aborted) setError(analysisError instanceof Error && analysisError.name !== "TimeoutError" ? analysisError.message : "A análise excedeu o prazo. Diagnóstico anterior preservado."); }
    finally { if (analysisRequest.current === controller) { analysisRequest.current = null; setAnalyzing(false); } }
  }

  async function copyValue(label: string, value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(label); window.setTimeout(() => setCopied(null), 1800); }
    catch { setError("A cópia não está disponível nesta janela."); }
  }

  async function blockContact() {
    setSuppressionBusy(true); setError(null); setMessage(null);
    try {
      const response = await requestMutation("/api/suppression", "POST", { leadId: id, reason: "Bloqueado manualmente pelo usuário." });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "Não foi possível bloquear o contato.");
      setDetail((current) => current ? { ...current, lead: { ...current.lead, contactAllowed: false, suppressionReason: "Bloqueado manualmente pelo usuário." } } : current);
      setMessage("Contato incluído na lista Não contatar.");
    } catch (blockError) { setError(blockError instanceof Error ? blockError.message : "Não foi possível bloquear o contato."); }
    finally { setSuppressionBusy(false); }
  }

  if (loading) return <div className="detail-loading" role="status" aria-busy="true">Carregando lead…</div>;
  if (!detail) return <section className="empty-state-card"><div className="empty-icon"><ShieldAlert size={22} /></div><h1>Lead indisponível</h1><p>{error ?? "Não foi possível carregar os dados."}</p><Link className="button button-secondary" href="/leads">Voltar para Leads</Link></section>;

  const lead = detail.lead;
  const center = lead.latitude !== null && lead.longitude !== null ? { lat: lead.latitude, lon: lead.longitude } : null;
  const tierClass = lead.tier === "Quente" ? "hot" : lead.tier === "Morno" ? "warm" : lead.tier === "Frio" ? "cool" : "unknown";
  const phoneDigits = (lead.whatsapp ?? lead.phone)?.replace(/\D/g, "") ?? "";
  const whatsappHref = /^[1-9]\d{7,14}$/.test(phoneDigits) ? `https://wa.me/${phoneDigits}` : null;
  const telephoneHref = lead.contactAllowed && lead.phone && /^\+[1-9]\d{1,14}$/.test(lead.phone) ? `tel:${lead.phone}` : null;
  const emailHref = lead.contactAllowed && validEmail(lead.email) ? `mailto:${encodeURIComponent(lead.email).replace("%40", "@")}` : null;
  const websiteHref = safeWebsite(lead.website);
  const address = [lead.street, lead.houseNumber, lead.suburb, lead.city, lead.postcode].filter(Boolean).join(", ");

  return (
    <div className="section-page lead-detail-page">
      <Link className="back-link" href="/leads"><ArrowLeft aria-hidden="true" size={16} />Voltar para Leads</Link>
      <header className="lead-detail-heading">
        <div><span className="eyebrow">{categoryLabels[lead.category]} · {lead.status}</span><h1>{lead.name}</h1><p>{[lead.suburb, lead.city].filter(Boolean).join(" · ") || "Localização não informada"}</p>{lead.paymentStatus === "atrasado" ? <span className="payment-risk-label">Pagamento atrasado</span> : null}<label className="status-edit-label">Etapa do funil<select value={lead.status} disabled={saving} onChange={(event) => void changeStatus(event.currentTarget.value)}>{[["novo", "Novo"], ["contatado", "Contatado"], ["respondeu", "Respondeu"], ["proposta", "Proposta enviada"], ["fechado", "Fechado"], ["perdido", "Perdido"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
        <span className={`tier-label tier-label-large ${tierClass}`}>{lead.tier ?? "Não analisado"}</span>
          {needsProbableReview(lead.probableVerification,lead.presenceReview) && <ProbableBadge saved />}
      </header>
      {error ? <p className="form-error detail-feedback" role="alert">{error}</p> : null}
      {message ? <p className="settings-feedback detail-feedback" role="status">{message}</p> : null}

      <div className="lead-detail-grid">
        <div className="lead-detail-main-column">
          <section className="detail-card diagnosis-card">
            <div className="detail-card-heading"><div><span className="eyebrow">DIAGNÓSTICO</span><h2>Oportunidade</h2></div>
              {lead.website ? <button className="button button-secondary" type="button" onClick={() => void analyzeSite()} disabled={analyzing}><SearchCheck size={16} />{analyzing ? "Analisando…" : "Analisar site"}</button> : null}
              {analyzing && <button className="button button-secondary" type="button" onClick={() => { analysisRequest.current?.abort(); setMessage("Análise cancelada."); }}>Cancelar análise do site</button>}
            </div>
            <div className="diagnosis-scores">
              <Score label="Oportunidade" value={lead.opportunity} help="Prioridade de abordagem" />
              <Score label={lead.estimated ? "Necessidade provisória" : "Necessidade de site"} value={lead.need} help="Sinais de presença digital" />
              <Score label="Facilidade de contato" value={lead.reach} help="Dados disponíveis" />
            </div>
            <p className="formula-note">Oportunidade = ⌊Necessidade × (100 + Contato) ÷ 200⌋. A busca não analisa sites automaticamente.</p>
            {lead.analysis ? <p className="analysis-message"><Globe2 size={15} />{lead.analysis.message}</p> : null}
            <LeadEvidence evidence={lead.evidence} reasons={lead.reasons} />
            <PresenceReviewEditor name={lead.name} city={lead.city} suburb={lead.suburb} review={lead.presenceReview} busy={reviewBusy} onSave={savePresence} />
          </section>

          <section className="detail-card">
            <div className="detail-card-heading"><div><span className="eyebrow">REGISTRO</span><h2>Notas e estimativa</h2></div></div>
            <form className="lead-notes-form" onSubmit={saveDetails}>
              <label className="field-label" htmlFor="lead-notes">Notas internas<textarea id="lead-notes" maxLength={5000} rows={4} value={notes} onChange={(event) => setNotes(event.currentTarget.value)} placeholder="Registre informações úteis para o próximo contato." /></label>
              <label className="field-label estimate-field" htmlFor="lead-estimate">{lead.acceptedProposalId ? "Valor confirmado pela proposta (R$)" : "Valor estimado do negócio (R$)"}<input id="lead-estimate" type="text" readOnly={Boolean(lead.acceptedProposalId)} inputMode="decimal" maxLength={12} value={estimate} onChange={(event) => setEstimate(event.currentTarget.value)} placeholder="Ainda não definido" /></label>
              <div className="settings-divider" />
              <p className="eyebrow entry-wide">RECORRÊNCIA</p>
              <label className="field-label" htmlFor="lead-mrr">MRR (R$)<input id="lead-mrr" type="text" inputMode="decimal" maxLength={12} value={mrr} onChange={(event) => setMrr(event.currentTarget.value)} placeholder="0,00" /></label>
              <label className="field-label" htmlFor="lead-renewal">Data de renovação<input id="lead-renewal" type="date" value={renewalDate} onChange={(event) => setRenewalDate(event.currentTarget.value)} /></label>
              <label className="field-label" htmlFor="lead-payment">Pagamento<select id="lead-payment" value={paymentStatus} onChange={(event) => setPaymentStatus(event.currentTarget.value as LeadDetail["paymentStatus"])}><option value="em_dia">Em dia</option><option value="atrasado">Atrasado</option><option value="cancelado">Cancelado</option></select></label>
              <div className="detail-form-actions"><span className="field-hint">O valor é uma estimativa e fica armazenado em centavos.</span><button className="button button-primary" type="submit" disabled={saving}>{saving ? "Salvando…" : "Salvar alterações"}</button></div>
            </form>
          </section>

          <MessageComposer leadId={lead.id} contactAllowed={lead.contactAllowed} />
          <Link className="button button-secondary" href={`/propostas?leadId=${encodeURIComponent(lead.id)}`}>Criar proposta para este lead</Link>
          <section className="detail-card">
            <div className="detail-card-heading"><div><span className="eyebrow">HISTÓRICO</span><h2>Atividades</h2></div></div>
            {detail.events.length ? <ol className="activity-list">{detail.events.map((event) => <li key={event.id}><span className="activity-dot" /><div><strong>{eventLabel(event.kind)}</strong><small>{formatDate(event.createdAt)}</small></div></li>)}</ol> : <p className="muted-copy">As próximas alterações e anotações aparecerão aqui.</p>}
          </section>
        </div>

        <aside className="lead-detail-side-column">
          <section className="detail-card contact-card">
            <div className="detail-card-heading"><div><span className="eyebrow">CONTATO</span><h2>Dados disponíveis</h2></div></div>
            {!lead.contactAllowed ? <div className="suppressed-notice" role="status"><ShieldAlert size={16} /><span>Não contatar{lead.suppressionReason ? ` · ${lead.suppressionReason}` : " · ações de contato desativadas"}</span></div> : null}
            {lead.phone ? <div className="contact-line"><Phone size={16} />{telephoneHref ? <a href={telephoneHref}>{lead.phone}</a> : <span>{lead.phone}</span>}<button type="button" className="copy-button" disabled={!lead.contactAllowed} onClick={() => void copyValue("telefone", lead.phone!)} aria-label="Copiar telefone">{copied === "telefone" ? <Check size={15} /> : <Copy size={15} />}</button></div> : null}
            {lead.whatsapp || (lead.phone && lead.reasons.includes("WhatsApp provável")) ? !lead.contactAllowed ? <button type="button" className="button button-secondary contact-action" disabled><ShieldAlert size={15} />Contato bloqueado</button> : whatsappHref ? <a className="button button-secondary contact-action" href="#lead-message"><ExternalLink size={15} />Preparar mensagem</a> : <span className="muted-copy">WhatsApp indisponível: telefone sem formato válido.</span> : null}
            {lead.email ? <div className="contact-line"><Mail size={16} />{emailHref ? <a href={emailHref}>{lead.email}</a> : <span>{lead.email}</span>}<button type="button" className="copy-button" disabled={!lead.contactAllowed} onClick={() => void copyValue("e-mail", lead.email!)} aria-label="Copiar e-mail">{copied === "e-mail" ? <Check size={15} /> : <Copy size={15} />}</button></div> : null}
            {lead.website ? <div className="contact-line"><Globe2 size={16} />{websiteHref ? <a href={websiteHref} target="_blank" rel="noopener noreferrer">{lead.website}</a> : <span>{lead.website}</span>}</div> : null}
            {lead.websiteConfirmedAt ? <div className="contact-line"><Globe2 size={16} /><span>Site confirmado por você em {new Date(lead.websiteConfirmedAt).toLocaleDateString("pt-BR")}{!lead.website && " · URL não informada"}</span></div> : null}
            {address ? <div className="contact-line contact-address"><MapPin size={16} /><span>{address}</span><button type="button" className="copy-button" disabled={!lead.contactAllowed} onClick={() => void copyValue("endereço", address)} aria-label="Copiar endereço">{copied === "endereço" ? <Check size={15} /> : <Copy size={15} />}</button></div> : null}
            {!lead.phone && !lead.whatsapp && !lead.email && !address ? <p className="muted-copy">Nenhum dado de contato foi informado na fonte.</p> : null}
            {!lead.phone && !lead.whatsapp && !lead.email && address && lead.contactAllowed ? <p className="muted-copy">Sem telefone ou e-mail: o caminho disponível é uma visita presencial. Você pode copiar o endereço acima.</p> : null}
            {lead.contactAllowed ? <button type="button" className="text-button suppression-action" onClick={() => void blockContact()} disabled={suppressionBusy}>{suppressionBusy ? "Salvando…" : "Adicionar à lista Não contatar"}</button> : null}
            {center ? <LeadMiniMap center={center} name={lead.name} tier={lead.tier ?? "Não analisado"} /> : <div className="mini-map-empty"><MapPin size={18} /><span>Sem coordenadas para exibir o mapa.</span></div>}
          </section>

          <section className="detail-card tasks-card">
            <div className="detail-card-heading"><div><span className="eyebrow">PRÓXIMOS PASSOS</span><h2>Tarefas</h2></div><Clock3 size={17} /></div>
            {detail.tasks.length ? <ul className="task-preview-list">{detail.tasks.map((task) => <li key={task.id}><strong>{task.title}</strong><small>{formatDate(task.dueAt)}</small></li>)}</ul> : <p className="muted-copy">Nenhuma tarefa vinculada a este lead.</p>}
          </section>
          <section className="detail-card danger-card"><h2>Exclusão definitiva</h2><p>Apaga o lead, o histórico e as tarefas vinculadas.</p><label className="toggle-row"><span><strong>Manter bloqueio de contato</strong><small>Preserva apenas telefone, nome e referência OSM na lista Não contatar.</small></span><input type="checkbox" checked={retainSuppression} onChange={(event) => setRetainSuppression(event.target.checked)} /></label><button className="button button-danger" type="button" onClick={() => void deleteLead()} disabled={saving}>Excluir definitivamente</button></section>
        </aside>
      </div>
    </div>
  );
}

function Score({ label, value, help }: { label: string; value: number | null; help: string }) {
  return <div className="diagnosis-score"><strong>{value ?? "—"}</strong><span>{label}</span><small>{help}</small></div>;
}

function LeadMiniMap({ center, name, tier }: { center: MapCenter; name: string; tier: string }) {
  const [mapCenter, setMapCenter] = useState(center);
  useEffect(() => setMapCenter(center), [center]);
  return <div className="lead-mini-map"><SearchMap center={mapCenter} radiusM={250} results={[{ osmRef: name, latitude: center.lat, longitude: center.lon, tier }]} selectedOsmRef={name} onCenterChange={setMapCenter} onSelectResult={() => setMapCenter(center)} /></div>;
}

function eventLabel(kind: string) {
  if (kind === "website_confirmation") return "Observação manual de presença online";
  if (kind === "score_policy_updated") return "Classificação atualizada — política L3";
  const labels: Record<string, string> = { nota_atualizada: "Notas atualizadas", valor_estimado_atualizado: "Valor estimado atualizado", mensagem_preparada: "Mensagem preparada", status_alterado: "Status alterado", contato_bloqueado: "Contato bloqueado", tarefa_criada: "Tarefa criada", tarefa_concluida: "Tarefa concluída", tarefa_cancelada: "Tarefa cancelada", tarefa_reaberta: "Tarefa reaberta", mrr_atualizado: "MRR atualizado", renovacao_atualizada: "Renovação atualizada", pagamento_atualizado: "Pagamento atualizado" };
  return labels[kind] ?? kind.replaceAll("_", " ");
}

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
}

function validEmail(value: string | null): value is string {
  return value !== null && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && !/[\r\n]/.test(value);
}

function safeWebsite(value: string | null) {
  if (!value || value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}


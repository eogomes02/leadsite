"use client";
import { RapidReview } from "./rapid-review";
import { isProbable, PROBABLE_WARNING } from "@/lib/scoring/probable";
import { useState } from "react";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import type { SearchResultsProps } from "./search-results";
import { SearchResultCard } from "./search-result-card";
import { PresenceHistory } from "./presence-history";
import { TriageCrmActions } from "./triage-crm-actions";
import { categoryLabels } from "./search-types";
import { filterTriage, orderTriage, triageSummary, informationCount, isPresenceReviewed, type TriageSort, type TriageFilter } from "@/lib/crm/triage";
import type { ScoredBusiness } from "./search-types";
export function TriageQueue(props: SearchResultsProps) {
  const [filter, setFilter] = useState<TriageFilter>("pending"), [sort, setSort] = useState<TriageSort>("contact"), [selected, setSelected] = useState<string | null>(null);
  const [skipped,setSkipped]=useState<string[]>([]),[lastRef,setLastRef]=useState<string|null>(null),[undoError,setUndoError]=useState<string|null>(null);
  const [undoBusy,setUndoBusy]=useState(false);
  const rows = orderTriage(filterTriage(props.items, filter).filter(i=>(props.filters.showPublic || !i.probablePublicBody) && !skipped.includes(i.osmRef) && (!props.filters.probable || isProbable(i))), sort), stats = triageSummary(props.items, props.saved);
  const active = props.items.find(item => item.osmRef === selected) ?? rows[0], position = rows.findIndex(item => item.osmRef === active?.osmRef), busy = Boolean(undoBusy || props.confirming?.length || props.saving.length);
  function undo(){if(!lastRef||!props.onUndo||busy)return;const item=props.items.find(i=>i.osmRef===lastRef);if(!item)return;setUndoBusy(true);void props.onUndo(item).then(()=>{setSelected(lastRef);setLastRef(null);setUndoError(null);}).catch(e=>setUndoError(e.message)).finally(()=>setUndoBusy(false));}
  function next() { const item = rows[position < 0 ? 0 : position + 1]; if (item) setSelected(item.osmRef); }
  return <section className="triage" aria-label="Fila de verificação">
    <p className="triage-scope">Prováveis primeiro, depois a ordenação escolhida. {PROBABLE_WARNING}.</p>
    <header className="triage-heading"><div><span className="eyebrow">TRIAGEM COMERCIAL</span><h2>Um negócio por vez</h2><p>Conferir não salva no CRM. Google abre no navegador; nenhuma pesquisa é confirmação automática.</p></div><strong>{stats.reviewed}/{stats.loaded} verificados</strong></header>
    <dl className="triage-metrics" aria-label="Indicadores da triagem">{[["No raio", props.summary?.totalMatches ?? "Não garantido"], ["Carregados", stats.loaded], ["Prováveis", stats.probable], ["Verificados", stats.reviewed], ["Pendentes", stats.pending], ["Quentes verificados", stats.hot], ["Mornos", stats.warm], ["Frios", stats.cold], ["Não analisados", stats.unanalyzed], ["Verificar", stats.conflict], ["No CRM", props.savedStatus && props.savedStatus !== "ready" ? "Não conferido" : stats.saved]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <p className="triage-scope">Exceto “No raio”, indicadores consideram os {stats.loaded} carregados, independentemente do filtro da fila. Verificado significa observação manual datada, não diagnóstico técnico. Registros OSM podem representar o mesmo estabelecimento.</p>
    <div className="triage-controls"><label>Exibir na fila<select value={filter} disabled={busy} onChange={e => { setFilter(e.target.value as TriageFilter); setSelected(null); }}><option value="probable">Prováveis</option><option value="pending">Presença ainda não verificada</option><option value="unanalyzed">Não analisados</option><option value="reviewed">Presença verificada</option><option value="conflict">Exigem conferência</option><option value="all">Todos os carregados</option></select></label><label>Ordenar fila<select value={sort} disabled={busy} onChange={e => setSort(e.target.value as TriageSort)}><option value="contact">Facilidade de contato e demanda</option><option value="potential">Potencial comercial estimado</option><option value="distance">Menor distância</option><option value="information">Mais informações disponíveis</option></select></label></div>
    <p className="triage-scope">Potencial usa a oportunidade calculada no L3; notas provisórias não comprovam necessidade de site. Informações disponíveis contam contato, e-mail, website, redes, endereço completo e horários, sem garantir validade.</p>
    {lastRef && props.onUndo && <button type="button" className="button button-secondary" disabled={busy} onClick={undo}>Desfazer última verificação</button>}
    {undoError&&<p role="alert" className="form-error">{undoError}</p>}
    {skipped.length>0 && <button type="button" className="button button-secondary" onClick={()=>setSkipped([])}>Reincluir {skipped.length} pulados</button>}
    <div className="triage-layout"><nav className="triage-list" aria-label="Registros da fila"><p>{rows.length} registros neste filtro</p>{rows.length ? rows.map(item => <button type="button" key={item.osmRef} aria-pressed={active?.osmRef === item.osmRef} disabled={busy} onClick={() => setSelected(item.osmRef)}><strong>{item.name}</strong><span>{categoryLabels[item.category]} · {Math.round(item.distanceM)} m · {informationCount(item)}/6 campos</span><small>{isPresenceReviewed(item) ? "Verificação registrada" : "Pendente"} · {props.saved[item.osmRef] ? "No CRM" : props.savedStatus && props.savedStatus !== "ready" ? "CRM não conferido" : "Temporário OSM"}{item.possibleDuplicates?.length ? " · Possível duplicidade" : ""}</small></button>) : <p role="status">Nenhum registro neste filtro. As verificações confirmadas permanecem salvas.</p>}</nav>
      <div className="triage-detail">{active ? <>
        <div className="triage-navigation"><span>{position >= 0 ? `Registro ${position+1} de ${rows.length} neste filtro` : "Registro atualizado; fora do filtro atual"}</span><button type="button" className="button button-secondary" disabled={busy || !rows.length || position === rows.length-1} onClick={next}>Próximo negócio →</button></div>
        <p className="triage-record-state">{props.saved[active.osmRef] ? "Lead já salvo no CRM" : props.savedStatus && props.savedStatus !== "ready" ? "Situação no CRM ainda não conferida" : "Registro temporário OSM — ainda não é um lead no CRM"} · {active.osmRef}</p>
        <BusinessFields item={active} />
        {props.onConfirm && props.onAnalyze && <RapidReview key={`rapid-${active.osmRef}`} item={active} busy={busy} onConfirm={async value=>{await props.onConfirm!(active,value);setLastRef(active.osmRef);}} onAnalyze={()=>props.onAnalyze!(active)} onDone={()=>{setLastRef(active.osmRef);const following=rows[position<0?0:position+1];setSelected(following?.osmRef ?? active.osmRef);}} onUndo={lastRef?undo:undefined} onSkip={()=>{setSkipped(v=>[...v,active.osmRef]);const following=rows[position<0?0:position+1];setSelected(following?.osmRef ?? active.osmRef);}} />}

        <SearchResultCard key={active.osmRef} item={active} saved={props.saved[active.osmRef]} saving={props.saving.includes(active.osmRef)} selected={false} onSave={()=>props.onSave([active])} confirming={props.confirming?.includes(active.osmRef) ?? false} onConfirm={props.onConfirm ? async value=>{ setSelected(active.osmRef); await props.onConfirm!(active,value); } : undefined} />
        <PresenceHistory key={`history-${active.osmRef}`} osmRef={active.osmRef} revision={active.presenceReview?.reviewedAt} />
        {props.saved[active.osmRef] ? <TriageCrmActions key={active.osmRef} leadId={props.saved[active.osmRef]!.id} /> : <p className="triage-scope">Salve individualmente no CRM para adicionar observações comerciais e criar acompanhamento.</p>}
      </> : <p role="status">Fila vazia. Altere o filtro para revisar os registros já verificados.</p>}</div>
    </div>
  </section>;
}
function BusinessFields({ item }: { item: ScoredBusiness }) {
  const phone = item.phone || item.whatsapp, formatted = phone ? parsePhoneNumberFromString(phone, "BR")?.formatNational() ?? phone : "Não informado";
  return <dl className="triage-fields"><div><dt>Localização informada</dt><dd>{[item.street, item.houseNumber, item.suburb, item.city].filter(Boolean).join(", ") || "Não informada"}</dd></div><div><dt>Telefone informado</dt><dd>{formatted}</dd></div>{[["Website no catálogo", item.website], ["Website no CRM", item.crmWebsite], ["URL preservada no histórico", item.knownWebsite], ["Facebook informado", item.facebook], ["Instagram informado", item.instagram]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ? <ExternalLink value={value} /> : "Não informado"}</dd></div>)}{item.presenceReview?.url && <div><dt>Website registrado na verificação</dt><dd><ExternalLink value={item.presenceReview.url} /></dd></div>}</dl>;
}
function ExternalLink({ value }: { value: string }) {
  let href: string | null = null;
  try { const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`); if (["http:","https:"].includes(url.protocol) && !url.username && !url.password) href=url.href; } catch { /* Invalid source URLs remain visible as text. */ }
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{value} ↗</a> : <span>{value}</span>;
}


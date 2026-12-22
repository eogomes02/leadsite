"use client";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useState, useRef } from "react";
import { requestMutation } from "@/lib/client/api";
import { GoogleUsageSummary, type GoogleStatus } from "./google-settings-panel";
import type { GooglePlaceSummary } from "@/lib/providers/google/parser";
import { googleMapsLink } from "@/lib/client/google-maps-link";
import { ManualLeadDialog } from "./lead-entry-dialog";
import { Search } from "lucide-react";

export function GoogleSearchPanel() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<GooglePlaceSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [counterReady,setCounterReady] = useState(false), [manual,setManual] = useState(false), [searched,setSearched] = useState(false);
  const active=useRef<AbortController|null>(null), mounted=useRef(true);
  async function refreshStatus(signal = AbortSignal.timeout(5000)) {
    const response = await fetch("/api/google/settings", { cache: "no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]) });
    if (!response.ok) throw new Error("Não foi possível ler os limites do Google.");
    const next=await response.json() as GoogleStatus;
    if(mounted.current){setStatus(next);setCounterReady(true);}
  }
  useEffect(() => {
    mounted.current=true;const initial=new AbortController();
    const leave=()=>{initial.abort();active.current?.abort();if(mounted.current){setItems([]);setSearched(false);}};window.addEventListener("pagehide",leave);
    void refreshStatus(initial.signal).catch(()=>{if(mounted.current&&!initial.signal.aborted){setCounterReady(false);setError("Não foi possível ler os limites do Google.");}});
    return()=>{mounted.current=false;leave();window.removeEventListener("pagehide",leave);};
  }, []);
  async function submit(event: React.FormEvent) {
    event.preventDefault();if(active.current || !canSearch)return;
    const controller=new AbortController();active.current=controller;const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
    setBusy(true); setError(""); setNotice(""); setItems([]);setSearched(false);
    const requestedQuery = query.trim();
    try {
      const confirmationResponse = await requestMutation("/api/google/confirm", "POST", { query: requestedQuery },{signal});
      const confirmation = await confirmationResponse.json() as { token: string; message: string; error?: { message: string } };
      if (!confirmationResponse.ok) throw new Error(confirmation.error?.message ?? "Não foi possível preparar a confirmação.");
      signal.throwIfAborted();
      if (!window.confirm(confirmation.message)) { setNotice("Busca cancelada. Nenhuma requisição foi enviada ao Google."); return; }
      const response = await requestMutation("/api/google/search", "POST", { query: requestedQuery, confirmationToken: confirmation.token },{signal});
      const data = await response.json() as { items: GooglePlaceSummary[]; error?: { message: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "A consulta Google não pôde ser concluída.");
      signal.throwIfAborted();if(!Array.isArray(data.items))throw new Error("A resposta da consulta não pôde ser validada.");setSearched(true);
      setItems(data.items); setNotice(data.items.length ? `${data.items.length} ${data.items.length === 1 ? "resultado temporário" : "resultados temporários"} do Google. Não há paginação nem armazenamento no CRM.` : "O Google respondeu sem resultados para esta consulta.");
    } catch (error) { if(mounted.current&&!controller.signal.aborted)setError(signal.aborted ? "A consulta excedeu o prazo. Tentativas iniciadas continuam contabilizadas." : error instanceof Error ? error.message : "A consulta falhou."); }
    finally {
      if(mounted.current){try { await refreshStatus(); } catch { setCounterReady(false);setError((current) => current || "Não foi possível atualizar o contador. Atualize antes de buscar novamente."); }setBusy(false);}
      if(active.current===controller)active.current=null;
    }
  }
  const canSearch = Boolean(counterReady && status?.settings.enabled && status.keyConfigured && status.usage.monthRemaining > 0 && status.usage.dayRemaining > 0);
  return <section className="google-search-panel"><div className="settings-card"><div className="google-brand"><Image className="google-logo-light" src="/google/google-maps-light.svg" width={98} height={18} alt="Google Maps" unoptimized /><Image className="google-logo-dark" src="/google/google-maps-dark.svg" width={98} height={18} alt="Google Maps" unoptimized /></div>
    <h2>Consulta Google Places</h2><p className="muted-copy">Pode gerar custo na sua conta Google. Você é responsável pela cobrança e pelo uso conforme os termos. Cada busca confirmada envia uma única requisição, com até 20 resultados. As informações aparecem só nesta consulta, fora do mapa OSM, sem cópia para o CRM ou exportação.</p>
    {status && counterReady ? <GoogleUsageSummary usage={status.usage} /> : <p role="status">Contador indisponível ou carregando. Atualize o contador para habilitar a busca.</p>}
    <button className="button button-secondary" type="button" disabled={busy} onClick={() => void refreshStatus().catch(() => {setCounterReady(false);setError("Não foi possível atualizar o contador local.");})}>Atualizar contador local</button>
    {!status?.settings.enabled || !status.keyConfigured ? <p className="muted-copy"><Link href="/ajustes">Configure e ative sua chave em Ajustes</Link> para habilitar esta consulta.</p> : counterReady && !canSearch && <p className="form-error" role="status">O teto local diário ou mensal foi atingido. Nenhuma nova requisição será enviada.</p>}
    {busy && <button className="button button-secondary" type="button" onClick={()=>{active.current?.abort();setNotice("Consulta cancelada. Tentativas iniciadas continuam contabilizadas.");}}>Cancelar consulta Google</button>}
    <form onSubmit={(event) => void submit(event)}><label className="field-label">Consulta no Google<input required minLength={2} maxLength={160} value={query} disabled={busy} onChange={(event) => setQuery(event.currentTarget.value)} /></label><p className="field-hint">Informe o tipo de negócio e a localização, por exemplo: restaurantes em Copacabana, Rio de Janeiro.</p><button className="button button-primary" type="submit" disabled={busy || !canSearch}>{busy ? "Consultando…" : "Buscar no Google"}</button></form>
    {status?.settings.termsUrl && <p className="google-policy-links"><a href={status.settings.termsUrl} target="_blank" rel="noopener noreferrer">Termos do aplicativo</a> · <a href={status.settings.privacyUrl} target="_blank" rel="noopener noreferrer">Privacidade do aplicativo</a> · <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noopener noreferrer">Termos Google Maps</a> · <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Privacidade Google</a></p>}
    {error && <p className="form-error" role="alert">{error}</p>}{notice && <p className="muted-copy" role="status">{notice}</p>}
  </div>
  {items.length > 0 && <div className="google-results" aria-label="Resultados Google Maps"><p className="muted-copy google-results-heading" translate="no">Google Maps · consulta temporária. Nenhum conteúdo desta lista é transferido ao cadastro manual.</p>{items.map((item) => <article className="detail-card google-place-result" key={item.id}><h3>{item.name}</h3><a className="text-button" href={googleMapsLink(item)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Abrir no Google Maps</a><button className="button button-secondary" type="button" onClick={()=>setManual(true)}>Adicionar lead manualmente</button>{item.attributions.map((attribution, index) => <small key={index}>{attribution.uri ? <a href={attribution.uri} target="_blank" rel="noopener noreferrer">{attribution.name}</a> : attribution.name}</small>)}</article>)}</div>}
  {searched&&!items.length&&<div className="empty-state-card"><div className="empty-icon"><Search size={22} /></div><h3>Nenhum resultado nesta consulta</h3><p>Revise a localização ou os termos. Uma nova consulta exige confirmação de custo.</p></div>}
  {manual && <ManualLeadDialog independent onClose={()=>setManual(false)} onSaved={()=>{setManual(false);setNotice("Lead salvo com os dados informados manualmente. Nenhum conteúdo do Google foi transferido.");}} />}
  </section>;
}


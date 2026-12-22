"use client";
import type { PresenceReview, PresenceReviewInput } from "@/lib/scoring/presence-review";
import { localSearchSessionSchema, LOCAL_SEARCH_SESSION_KEY, type LocalSearchSession } from "@/lib/client/local-search-session";
import { useLoadedAnalysis } from "./use-loaded-analysis";
import { classifyWebsiteSource } from "@/lib/analysis/website-classification";
import { GoogleSearchPanel } from "./google-search-panel";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { SearchControls } from "./search-controls";
import { SearchResults, type SavedLead, type SearchFilters } from "./search-results";
import type { MapCenter } from "./search-map";
import { categoryLabels } from "./search-types";
import type { CategoryId, GeoResult } from "./search-types";
import type { ScoredBusiness } from "./search-types";
import { requestMutation } from "@/lib/client/api";
import { useOsmSearch } from "./use-osm-search";
import { SearchProgressPanel } from "./search-progress-panel";
import { ManualLeadDialog } from "./lead-entry-dialog";
import { LocalCatalogPanel } from "./local-catalog-panel";
import { useLocalCatalog } from "./use-local-catalog";
import type { CatalogManifest, Region } from "@/lib/osm-local/model";
import { searchSourceSchema, sourceDescription, type SearchSummary } from "@/lib/providers/osm/search-provenance";
import type { LeadScore } from "@/lib/scoring/score-lead";

type SearchResponse =
  | { step: "select_location"; locations: GeoResult[] }
  | { step: "results"; center: MapCenter; items: ScoredBusiness[]; savedAt?: number | null; summary?: SearchSummary; provenance?: unknown; requestId?: string; catalog?: CatalogManifest };

const defaultFilters: SearchFilters = { noWebsite: false, hot: false, whatsapp: false, hideContacted: false };

export function SearchPage() {
  const [resume, setResume] = useState<LocalSearchSession | null>(null);
  useEffect(() => { try { const raw = sessionStorage.getItem(LOCAL_SEARCH_SESSION_KEY); const parsed = localSearchSessionSchema.safeParse(raw ? JSON.parse(raw) : null); if (parsed.success) setResume(parsed.data); } catch { /* No browser session to restore; confirmed reviews remain in SQLite. */ } }, []);
  const [provider, setProvider] = useState<"osm" | "osm-local" | "google">("osm");
  const [region, setRegion] = useState<Region>("sudeste"), local = useLocalCatalog(region);
  const touchedSource = useRef(false), context = useRef(0), presenceRequests = useRef(new Set<AbortController>());
  const [confirming, setConfirming] = useState<string[]>([]), [provenance, setProvenance] = useState<string | null>(null);
  useEffect(() => { if (!touchedSource.current && local.data?.catalog) { touchedSource.current = true; setProvider("osm-local"); } }, [local.data]);
  useEffect(() => { const requests = presenceRequests.current; return () => { for (const c of requests) c.abort(); }; }, []);
  const [locationText, setLocationText] = useState("Copacabana, Rio de Janeiro");
  const [categories, setCategories] = useState<CategoryId[]>(["restaurante"]);
  const [radiusM, setRadiusM] = useState(3000);
  const [resultRadius, setResultRadius] = useState(3000);
  const [center, setCenter] = useState<MapCenter | null>(null);
  const [suggestions, setSuggestions] = useState<GeoResult[]>([]);
  const [results, setResults] = useState<ScoredBusiness[]>([]);
  const analysis=useLoadedAnalysis(toBusinessPayload,(ref,score)=>setResults(rows=>rows.map(item=>item.osmRef===ref?{...item,...score}:item)));
  const [selectedOsmRef, setSelectedOsmRef] = useState<string | null>(null);
  const [savedStatus, setSavedStatus] = useState<"loading" | "ready" | "error">("ready");
  const [saved, setSaved] = useState<Record<string, SavedLead>>({});
  const [saving, setSaving] = useState<string[]>([]);
  const [filters, setFilters] = useState(defaultFilters);
  const query = useOsmSearch();
  const { busy, error, setError, cacheDate } = query;
  const [summary, setSummary] = useState<SearchSummary | null>(null);
  const [manual, setManual] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState<{ locationText?: string; lat?: number; lon?: number; categories: CategoryId[]; radiusM: number; limit: number; provider: "overpass" | "osm-local"; region: Region } | null>(null);

  function changeSource(next: typeof provider, nextRegion = region) { analysis.reset(); touchedSource.current = true; context.current++; query.cancel(); setProvider(next); setRegion(nextRegion); setResults([]); setSuggestions([]); setMessage(null); setError(null); setProvenance(null); setSummary(null); setLastRequest(null); }

  async function search(payload: { locationText?: string; lat?: number; lon?: number }, cacheOnly = false, retry = false, limitOverride?: number, restore?: LocalSearchSession) {
    analysis.reset();
    setMessage(null);
    setResults([]); setProvenance(null); setSummary(null); setSaved({}); setSavedStatus("loading");
    touchedSource.current = true;
    const base = restore ?? (retry && lastRequest ? lastRequest : { ...payload, categories, radiusM, limit: 150, provider: provider === "osm-local" ? "osm-local" as const : "overpass" as const, region });
    const request = { ...base, limit: limitOverride ?? base.limit };
    if (restore) { setProvider("osm-local"); setRegion(restore.region); setLocationText(`${restore.lat}, ${restore.lon}`); }
    setLastRequest(request);
    const response = await query.run({
      ...request,
      cacheOnly,
      refresh: retry && !cacheOnly,
    });
    if (!response) return;
    const data = response as SearchResponse;
    if (data.step === "select_location") {
      setSuggestions(data.locations);
      setResults([]);
      setCenter(null);
      setMessage(data.locations.length ? "Escolha a localização correta para buscar negócios próximos." : "Nenhuma localização foi encontrada. Informe coordenadas ou marque o centro no mapa.");
      return;
    }
    setSuggestions([]);
    setRadiusM(request.radiusM); setResultRadius(request.radiusM);
    setCategories(request.categories);
    setResults(data.items);
    setSelectedOsmRef(null);
    setCenter(data.center);
    const origin = searchSourceSchema.safeParse(data.provenance);
    setProvenance(origin.success ? sourceDescription(origin.data) + ` Raio da consulta: ${(request.radiusM / 1000).toLocaleString("pt-BR")} km. Categorias: ${request.categories.map((c) => categoryLabels[c]).join(", ")}. Ausência de site no OSM não comprova ausência online.` : "Origem não identificada nesta resposta. Não interpretar como catálogo local.");
    setSummary(data.summary ?? null);
    if (origin.success && origin.data.kind === "osm-local") {
      const session = localSearchSessionSchema.safeParse({ provider: "osm-local", region: request.region, ...data.center, radiusM: request.radiusM, categories: request.categories, limit: request.limit });
      if (session.success) { setResume(session.data); try { sessionStorage.setItem(LOCAL_SEARCH_SESSION_KEY, JSON.stringify(session.data)); } catch { setMessage("Contexto da busca não pôde ser guardado nesta aba; verificações confirmadas permanecem no banco."); } }
    }

    setMessage(data.items.length ? "Resultados organizados para verificação e prospecção." : "A fonte respondeu, mas não há negócios nessa área para os filtros escolhidos.");
    if (data.savedAt) setMessage(`Resultado salvo de ${new Date(data.savedAt).toLocaleString("pt-BR")}. Os dados podem ter mudado desde então.`);
    void refreshSaved(data.items, query.signal());
  }

  async function confirmWebsite(item: ScoredBusiness, value: PresenceReviewInput) {
    const c = new AbortController(), version = context.current; presenceRequests.current.add(c); setConfirming((v) => [...v, item.osmRef]);
    try {
      const response = await requestMutation("/api/osm-local/presence", "POST", { business: toBusinessPayload(item), ...value }, { signal: AbortSignal.any([c.signal, AbortSignal.timeout(8000)]) });
      const data = await response.json() as { confirmedAt: number | null; presenceReview: PresenceReview; crmWebsite?: string | null; knownWebsite?: string | null; score: LeadScore; error?: { message?: string } };
      if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível guardar a confirmação.");
      if (!c.signal.aborted && version === context.current) setResults((rows) => rows.map((r) => r.osmRef === item.osmRef ? { ...r, ...data.score, websiteConfirmedAt: data.confirmedAt, presenceReview: data.presenceReview, crmWebsite: data.crmWebsite ?? null,knownWebsite:data.knownWebsite ?? null } : r).sort((a, b) => b.opportunity - a.opportunity || a.distanceM - b.distanceM));
    } catch (e) { if (!c.signal.aborted && version === context.current) setError(e instanceof Error ? e.message : "Não foi possível confirmar o site."); throw e; }
    finally { presenceRequests.current.delete(c); setConfirming((v) => v.filter((ref) => ref !== item.osmRef)); }
  }

  async function undoPresence(item:ScoredBusiness) {
    analysis.cancel();
    const response=await requestMutation("/api/osm-local/presence","POST",{business:toBusinessPayload(item),undo:true,expectedReviewedAt:item.presenceReview?.reviewedAt},{signal:AbortSignal.timeout(8000)});
    const body=await response.json();if(!response.ok)throw new Error(body.error?.message ?? "Não foi possível desfazer.");
    setResults(rows=>rows.map(row=>row.osmRef===item.osmRef?{...row,...body.score,presenceReview:body.presenceReview,websiteConfirmedAt:body.confirmedAt,crmWebsite:body.crmWebsite,knownWebsite:body.knownWebsite}:row));
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!locationText.trim()) {
      setError("Informe um bairro, endereço ou coordenadas.");
      return;
    }
    setCenter(null);
    setSuggestions([]);
    void search({ locationText: locationText.trim() });
  }

  function chooseLocation(location: GeoResult) {
    setLocationText(location.label);
    setCenter({ lat: location.latitude, lon: location.longitude });
    void search({ lat: location.latitude, lon: location.longitude });
  }

  function chooseMapCenter(newCenter: MapCenter) {
    setCenter(newCenter);
    setSuggestions([]);
    setLocationText(`${newCenter.lat}, ${newCenter.lon}`);
    setMessage("Centro marcado no mapa. Pressione Buscar para consultar esta área.");
    setError(null);
  }

  function toggleFilter(name: keyof SearchFilters) {
    setFilters((current) => ({ ...current, [name]: !current[name] }));
  }

  async function saveResults(items: ScoredBusiness[]) {
    const pending = items.filter((item) => !saved[item.osmRef]);
    if (!pending.length) return;
    setSaving((current) => [...new Set([...current, ...pending.map((item) => item.osmRef)])]);
    setError(null);
    try {
      const response = await requestMutation("/api/leads", "POST", { items: pending.map(toBusinessPayload) });
      const data = await response.json() as { items?: { id: string; osmRef: string; created: boolean; status?: string }[]; error?: { message?: string } };
      if (!response.ok || !data.items) throw new Error(apiMessage(data, "Não foi possível salvar os leads."));
      setSaved((current) => ({
        ...current,
        ...Object.fromEntries(data.items!.map((item) => [item.osmRef, { id: item.id, status: item.status ?? current[item.osmRef]?.status ?? "novo" }])),
      }));
      const createdCount = data.items.filter((item) => item.created).length;
      setMessage(createdCount ? `${createdCount} ${createdCount === 1 ? "lead salvo" : "leads salvos"} no CRM.` : "Esses leads já estavam salvos no CRM.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível salvar os leads.");
    } finally {
      setSaving((current) => current.filter((osmRef) => !pending.some((item) => item.osmRef === osmRef)));
    }
  }

  async function refreshSaved(items: ScoredBusiness[], signal?: AbortSignal) {
    if (!items.length) { setSaved({}); setSavedStatus("ready"); return; }
    setSavedStatus("loading");
    try {
      const refs = items.map((item) => item.osmRef).join(",");
      const response = await fetch(`/api/leads?osmRefs=${encodeURIComponent(refs)}`, { cache: "no-store", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000) });
      if (signal?.aborted) return;
      if (!response.ok) {
        setSavedStatus("error"); setMessage("Os resultados chegaram, mas não foi possível verificar quais já estão salvos no CRM.");
        return;
      }
      const data = await response.json() as { items: { id: string; osmRef: string; status: string }[] };
      if (signal?.aborted) return;
      setSavedStatus("ready");
      // This snapshot can predate saves already acknowledged while the lookup was loading.
      setSaved(current => ({ ...Object.fromEntries(data.items.map(item => [item.osmRef, { id: item.id, status: item.status }])), ...current }));
    } catch {
      if (!signal?.aborted) { setSavedStatus("error"); setMessage("Os resultados chegaram, mas não foi possível verificar quais já estão salvos no CRM."); }
    }
  }

  const eligibleSites=results.filter(item=>classifyWebsiteSource(item.website)==="site" && (filters.showPublic || !item.probablePublicBody));
  return (
    <div className="section-page search-page">
      <div className="page-title-row">
        <div><span className="eyebrow">PROSPECÇÃO LOCAL</span><h1>Buscar negócios</h1><p className="page-subtitle">{provider === "google" ? "Consulte o Google com custo confirmado e resultados temporários." : "Encontre empresas próximas e organize as melhores oportunidades no CRM."}</p></div>
      </div>
      <label className="field-label provider-picker">Fonte da consulta<select disabled={confirming.length > 0 || saving.length > 0} value={provider} onChange={(event) => changeSource(event.currentTarget.value as typeof provider)}><option value="osm-local">OSM local — catálogo no computador</option><option value="osm">OpenStreetMap online — Overpass (secundário)</option><option value="google">Google Places — opcional, pode gerar custo</option></select></label>
      {provider === "google" ? <GoogleSearchPanel /> : <>{provider === "osm-local" && <LocalCatalogPanel region={region} onRegion={(next) => changeSource("osm-local", next)} status={local} onOverpass={() => changeSource("osm")} />}<SearchControls
        locationText={locationText}
        onLocationTextChange={setLocationText}
        categories={categories}
        onCategoriesChange={setCategories}
        radiusM={radiusM}
        onRadiusChange={setRadiusM}
        suggestions={suggestions}
        onChooseLocation={chooseLocation}
        busy={busy || confirming.length > 0 || saving.length > 0}
        error={error}
        message={message}
        onSubmit={submitSearch}
      />
      <SearchProgressPanel progress={query.progress} busy={busy} seconds={query.seconds} cancel={query.cancel} />
      {error && lastRequest && <div className="lead-entry-actions" aria-label="Recuperar busca">
        <button className="button button-secondary" disabled={busy || confirming.length > 0} type="button" onClick={() => void search({}, false, true)}>Tentar de novo</button>
        {cacheDate !== null && <button className="button button-secondary" disabled={busy || confirming.length > 0} type="button" onClick={() => void search({}, true, true)}>Usar resultado salvo de {new Date(cacheDate).toLocaleString("pt-BR")}</button>}
        <button className="button button-secondary" type="button" onClick={() => setManual(true)}>Adicionar lead manualmente</button>
      </div>}
      {manual && <ManualLeadDialog onClose={() => setManual(false)} onSaved={() => { setManual(false); setMessage("Lead cadastrado manualmente no CRM."); }} />}
      {resume && !results.length && !busy && <div className="triage-resume"><p>Verificações confirmadas ficam no SQLite, mesmo sem salvar o negócio no CRM. Retome a última área local desta aba para relê-las.</p><button type="button" className="button button-secondary" disabled={confirming.length > 0} onClick={() => void search({}, false, false, undefined, resume)}>Retomar última busca local</button></div>}
      {results.length>0 && <section className="loaded-analysis-panel" aria-label="Análise dos carregados"><button type="button" className="button button-secondary" disabled={!eligibleSites.length || analysis.progress?.running || confirming.length>0} onClick={()=>void analysis.start(eligibleSites)}>Analisar sites dos carregados</button><p>{eligibleSites.length} websites próprios informados no OSM, conforme filtro de órgãos públicos. Até quatro análises simultâneas; nenhum negócio será salvo automaticamente no CRM.</p>
      {analysis.progress&&<div role="status"><progress max={Math.max(1,analysis.progress.total)} value={analysis.progress.done}/><p>{analysis.progress.done} de {analysis.progress.total} concluídas; {analysis.progress.failed} falhas. {analysis.progress.running?"Analisando…":"Finalizado ou cancelado; resultados confirmados preservados."}</p>{analysis.progress.running&&<button type="button" className="button button-secondary" onClick={analysis.cancel}>Cancelar análises</button>}</div>}</section>}
      <SearchResults
        items={results}
        center={center}
        onCenterChange={chooseMapCenter}
        radiusM={results.length ? resultRadius : radiusM}
        selectedOsmRef={selectedOsmRef}
        onSelectResult={setSelectedOsmRef}
        saved={saved}
        savedStatus={savedStatus}
        saving={saving}
        filters={filters}
        onToggleFilter={toggleFilter}
        onSave={(items) => void saveResults(items)}
        onAnalyze={analysis.single}
        onUndo={undoPresence}
        confirming={confirming}
        onConfirm={(item, value) => confirmWebsite(item, value)}
        onLoadMore={() => void search({}, false, true, 300)}
        provenance={provenance}
        summary={summary}
      />
      </>}
    </div>
  );
}

function toBusinessPayload(item: ScoredBusiness) {
  return {
    source: item.source, osmRef: item.osmRef, name: item.name, category: item.category,
    latitude: item.latitude, longitude: item.longitude, distanceM: item.distanceM,
    street: item.street, houseNumber: item.houseNumber, suburb: item.suburb, city: item.city,
    postcode: item.postcode, phone: item.phone, whatsapp: item.whatsapp, email: item.email,
    website: item.website, facebook: item.facebook, instagram: item.instagram, openingHours: item.openingHours,
  };
}

function apiMessage(data: { error?: { message?: string } }, fallback: string) {
  return typeof data.error?.message === "string" ? data.error.message : fallback;
}


"use client";

import { useEffect, useState } from "react";
import { TriageQueue } from "./triage-queue";
import { MapPin, Sparkles } from "lucide-react";
import { SearchMap } from "./search-map";
import type { MapCenter } from "./search-map";
import type { ScoredBusiness } from "./search-types";
import type { SearchSummary } from "@/lib/providers/osm/search-provenance";
import { SearchResultCard } from "./search-result-card";
import type { PresenceReviewInput } from "@/lib/scoring/presence-review";
import { isProbable, orderProbablesFirst, PROBABLE_WARNING } from "@/lib/scoring/probable";

export type SearchFilters = { noWebsite: boolean; hot: boolean; whatsapp: boolean; hideContacted: boolean; showPublic?:boolean; probable?:boolean };
export type SavedLead = { id: string; status: string };

export type SearchResultsProps = {
  items: ScoredBusiness[];
  center: MapCenter | null;
  onCenterChange: (center: MapCenter) => void;
  radiusM: number;
  selectedOsmRef: string | null;
  onSelectResult: (osmRef: string) => void;
  saved: Record<string, SavedLead>;
  saving: string[];
  savedStatus?: "loading" | "ready" | "error";
  filters: SearchFilters;
  onToggleFilter: (name: keyof SearchFilters) => void;
  onSave: (items: ScoredBusiness[]) => void;
  confirming?: string[];
  onConfirm?: (item: ScoredBusiness, value: PresenceReviewInput) => Promise<void>;
  onAnalyze?: ((item:ScoredBusiness)=>Promise<void>) | undefined;
  onUndo?: ((item:ScoredBusiness)=>Promise<void>) | undefined;
  onLoadMore?: (() => void) | undefined;
  provenance?: string | null;
  summary?: SearchSummary | null;
};

export function SearchResults(props: SearchResultsProps) {
  const [mode, setMode] = useState("map");
  useEffect(() => { try { if (sessionStorage.getItem("leadsite-search-view") === "triage") setMode("triage"); } catch { /* Browser preferences are optional. Evidence remains in SQLite. */ } }, []);
  function changeMode(value: string) { setMode(value); try { sessionStorage.setItem("leadsite-search-view", value); } catch { /* Optional view preference. */ } }

  const visible = orderProbablesFirst(props.items).filter((item) => {
    if (props.filters.probable && !isProbable(item)) return false;
    if (!props.filters.showPublic && item.probablePublicBody) return false;
    if (props.filters.noWebsite && (item.website || item.websiteConfirmedAt)) return false;
    if (props.filters.hot && item.tier !== "Quente") return false;
    if (props.filters.whatsapp && !item.whatsapp && !item.reasons.includes("WhatsApp provável")) return false;
    const saved = props.saved[item.osmRef];
    if (props.filters.hideContacted && saved && saved.status !== "novo") return false;
    return true;
  });
  const probableCount = props.items.filter(isProbable).length;
  const pendingPresence = props.items.filter((item) => item.presenceReview ? item.presenceReview.state === "unverified" : !item.websiteConfirmedAt).length;
  const flagged = props.items.filter((item) => Boolean(item.possibleDuplicates?.length)).length;
  const hotToSave = props.items.filter((item) => item.tier === "Quente" && (props.filters.showPublic || !item.probablePublicBody) && !props.saved[item.osmRef]);

  return (
    <section className="search-results-section" aria-label="Resultados da busca">
      {props.items.length > 0 && <div className="probable-summary"><p><strong>{probableCount} {probableCount === 1 ? "provável" : "prováveis"}</strong> nos {props.items.length} carregados · {props.items.filter(i=>i.tier === "Quente").length} quentes verificados · {props.items.filter(i=>i.tier === "Não analisado").length} não analisados · {props.items.filter(i=>i.tier === "Verificar").length} verificar.</p><p>{PROBABLE_WARNING}. Provável é prioridade de verificação e continua incluído em Não analisados; não é uma confirmação de ausência de site.</p><FilterButton active={Boolean(props.filters.probable)} onClick={()=>props.onToggleFilter("probable")}>Prováveis</FilterButton></div>}
      <div className="results-toolbar">
        <div className="results-count">
          <strong>{visible.length} {visible.length === 1 ? "registro OSM" : "registros OSM"}</strong>
          <span>{props.items.length ? `de ${props.items.length} carregados` : props.provenance ? "Consulta concluída na fonte indicada abaixo" : "A lista aparece aqui após a busca"}</span>
        </div>
        <button className="button button-primary save-hot-button" type="button" disabled={!hotToSave.length} onClick={() => props.onSave(hotToSave)}>
          <Sparkles aria-hidden="true" size={16} />Salvar {hotToSave.length} quentes carregados
        </button>
      </div>
      {props.provenance && <div className="search-provenance" aria-label="Origem dos resultados"><p>{props.provenance}</p>
        {props.summary && <p>{props.summary.totalMatches !== null ? `${props.summary.totalMatches} registros OSM no raio e categorias consultados. ${props.summary.returned} carregados${props.summary.limited ? ` (limite de ${props.summary.limit}; os mais próximos)` : ""}.` : `${props.summary.returned} resultados recebidos do Overpass; o total de negócios da área não é garantido pela fonte.`} Qualificação, possíveis duplicidades e ações em lote consideram apenas os resultados carregados. A contagem é de objetos OSM: pontos e áreas podem representar o mesmo estabelecimento.</p>}
        <p>Presença online: {pendingPresence} de {props.items.length} carregados sem verificação manual registrada. {flagged} carregados com sinalização de possível duplicidade.</p>
        {props.summary && props.summary.totalMatches !== null && props.summary.totalMatches > props.items.length && props.summary.limit < 300 && props.onLoadMore && <button className="button button-secondary" type="button" onClick={props.onLoadMore}>Carregar mais registros (até 300)</button>}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      </div>}

      {props.items.length > 0 && <div className="search-filter-bar"><FilterButton active={Boolean(props.filters.showPublic)} onClick={()=>props.onToggleFilter("showPublic")}>{`Exibir prováveis órgãos públicos (${props.items.filter(i=>i.probablePublicBody).length})`}</FilterButton></div>}
      {props.items.length > 0 && <div className="triage-view-switch" aria-label="Modo dos resultados"><button type="button" className={`filter-chip${mode === "map" ? " active" : ""}`} disabled={Boolean(props.confirming?.length || props.saving.length)} aria-pressed={mode === "map"} onClick={()=>changeMode("map")}>Mapa e lista</button><button type="button" className={`filter-chip${mode === "triage" ? " active" : ""}`} disabled={Boolean(props.confirming?.length || props.saving.length)} aria-pressed={mode === "triage"} onClick={()=>changeMode("triage")}>Fila de verificação</button></div>}
      {mode === "triage" && props.items.length > 0 ? <TriageQueue {...props} /> : <>
      <div className="search-filter-bar" aria-label="Filtros dos resultados">
        <FilterButton active={props.filters.noWebsite} onClick={() => props.onToggleFilter("noWebsite")}>Sem website informado</FilterButton>
        <FilterButton active={props.filters.hot} onClick={() => props.onToggleFilter("hot")}>Só quentes</FilterButton>
        <FilterButton active={props.filters.whatsapp} onClick={() => props.onToggleFilter("whatsapp")}>Com WhatsApp</FilterButton>
        <FilterButton active={props.filters.hideContacted} onClick={() => props.onToggleFilter("hideContacted")}>Ocultar contatados</FilterButton>
      </div>

      <div className="search-results-layout">
        <SearchMap
          className="search-map-panel"
          center={props.center}
          radiusM={props.radiusM}
          results={visible}
          selectedOsmRef={props.selectedOsmRef}
          onCenterChange={props.onCenterChange}
          onSelectResult={props.onSelectResult}
        />
        <div className="search-result-list" aria-label="Negócios encontrados">
          {visible.length ? visible.map((item) => (
            <SearchResultCard
              key={item.osmRef}
              item={item}
              saved={props.saved[item.osmRef]}
              saving={props.saving.includes(item.osmRef)}
              selected={props.selectedOsmRef === item.osmRef}
              onSelect={() => props.onSelectResult(item.osmRef)}
              onSave={() => props.onSave([item])}
              confirming={props.confirming?.includes(item.osmRef) ?? false}
              onConfirm={props.onConfirm ? (confirmed) => props.onConfirm!(item, confirmed) : undefined}
            />
          )) : (
            <div className="results-empty" role="status">
              <div className="empty-icon"><MapPin aria-hidden="true" size={22} /></div>
              <h2>{props.items.length ? "Nenhum resultado com esses filtros" : props.provenance ? "Nenhum negócio encontrado nesta consulta" : "Escolha uma região para começar"}</h2>
              <p>{props.items.length ? "Ajuste os filtros para ver mais negócios." : props.provenance ? "Revise o raio e as categorias ou consulte outra área." : "Digite um bairro ou clique no mapa para marcar o centro."}</p>
            </div>
          )}
        </div>
      </div>
      </>}
      <div className="map-legend" aria-label="Legenda do mapa">
        <span><i className="tier-dot hot" />Quente</span>
        <span><i className="tier-dot warm" />Morno</span>
        <span><i className="tier-dot cool" />Frio</span><span><i className="tier-dot unknown" />Não analisado / Verificar</span>
        <a className="map-attribution-hint" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Dados e mapa © OpenStreetMap contributors</a>
      </div>
    </section>
  );
}

function FilterButton({ active, children, onClick }: { active: boolean; children: string; onClick: () => void }) {
  return <button className={`filter-chip${active ? " active" : ""}`} type="button" aria-pressed={active} onClick={onClick}>{children}</button>;
}


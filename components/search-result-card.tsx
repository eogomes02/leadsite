"use client";
import Link from "next/link";
import { ArrowUpRight, BadgeCheck, MapPin, Plus } from "lucide-react";
import type { ScoredBusiness } from "./search-types";
import { categoryLabels } from "./search-types";
import type { SavedLead } from "./search-results";
import { PresenceReviewEditor } from "./presence-review-editor";
import { LeadEvidence } from "./lead-evidence";
import type { PresenceReviewInput } from "@/lib/scoring/presence-review";
import { isProbable } from "@/lib/scoring/probable";
import { ProbableBadge } from "./probable-badge";
export function SearchResultCard({ item, saved, saving, selected, onSelect, onSave, confirming, onConfirm }: {
  item: ScoredBusiness; saved?: SavedLead | undefined; saving: boolean; selected: boolean; onSelect?: (() => void) | undefined; onSave: () => void; confirming: boolean; onConfirm?: ((value: PresenceReviewInput) => Promise<void>) | undefined;
}) {
  const tierClass = item.tier === "Quente" ? "hot" : item.tier === "Morno" ? "warm" : item.tier === "Frio" ? "cool" : "unknown";
  const reasons = item.reasons.slice(0, 2);
  const heading = <>
        <span className={`result-tier-icon ${tierClass}`} aria-hidden="true"><MapPin size={16} /></span>
        <span className="result-name-block">
          <strong>{item.name}</strong>
          <small>{categoryLabels[item.category]} · {distanceLabel(item.distanceM)}</small>
        </span>
        <span className={`tier-label ${tierClass}`}>{item.tier}</span>
  </>;
  return (
    <article data-osm-ref={item.osmRef} className={`search-result-card${selected ? " selected" : ""}`}>
      {onSelect ? <button className="result-card-main" type="button" onClick={onSelect} aria-label={`Ver ${item.name} no mapa`}>{heading}</button> : <div className="result-card-main">{heading}</div>}
      {isProbable(item) && <ProbableBadge />}
      <div className="result-card-details">
        <span>{[item.suburb, item.city].filter(Boolean).join(" · ") || "Endereço não informado"}</span>
        <div className="score-row" aria-label="Pontuação de oportunidade">
          <span><b>{item.opportunity}</b><small>Oportunidade</small></span>
          <span><b>{item.need}</b><small>Necessidade</small></span>
          <span><b>{item.reach}</b><small>Contato</small></span>
        </div>
      </div>
      {item.probablePublicBody && <p className="reason-tags"><span>Provável órgão público</span></p>}
      {reasons.length ? <p className="reason-tags">{reasons.map((reason) => <span key={reason}>{reason}</span>)}</p> : null}
      {item.estimated && <small className="qualification-estimate">Estimativa; confira as evidências antes de abordar.</small>}
      <LeadEvidence evidence={item.evidence} reasons={item.reasons} />
      {item.knownWebsite && <small className="qualification-estimate">Há uma URL preservada no histórico; confira eventuais conflitos antes de qualificar.</small>}
      {Boolean(item.possibleDuplicates?.length) && <details className="duplicate-warning"><summary>Possível duplicidade ({item.possibleDuplicates!.length})</summary><p>Sinalização entre registros carregados; não confirma identidade e não exclui nem mescla dados.</p><ul>{item.possibleDuplicates!.map((pair) => <li key={pair.osmRef}><a href={"https://www.openstreetmap.org/" + pair.osmRef.split("/").map(encodeURIComponent).join("/")} target="_blank" rel="noopener noreferrer">{pair.osmRef}</a> · {Math.round(pair.distanceM)} m. {pair.reasons.join("; ")}.</li>)}</ul></details>}
      {onConfirm && <PresenceReviewEditor name={item.name} city={item.city} suburb={item.suburb} review={item.presenceReview} busy={confirming} onSave={onConfirm} />}
      <div className="result-card-actions">
        {saved ? (
          <Link className="saved-lead-link" href={`/leads/${encodeURIComponent(saved.id)}`}>
            <BadgeCheck aria-hidden="true" size={15} />Salvo · {saved.status}
            <ArrowUpRight aria-hidden="true" size={14} />
          </Link>
        ) : (
          <button className="button button-secondary result-save-button" type="button" disabled={saving} onClick={onSave}>
            <Plus aria-hidden="true" size={15} />{saving ? "Salvando…" : "Salvar no CRM"}
          </button>
        )}
      </div>
    </article>
  );
}

function distanceLabel(distanceM: number) {
  return distanceM < 1000 ? `${Math.round(distanceM)} m` : `${(distanceM / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
}


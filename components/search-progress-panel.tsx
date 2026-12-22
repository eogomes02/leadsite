"use client";
import type { SearchProgress } from "@/lib/providers/osm/search-progress";
export function SearchProgressPanel({ progress, busy, seconds, cancel }: { progress: SearchProgress; busy: boolean; seconds: number; cancel: () => void }) {
  if (!busy && !progress.endpoints.length) return null;
  const label = progress.phase === "geocoding" ? "Localizando endereço…" : progress.current ? `${progress.phase === "backoff" ? "Aguardando nova tentativa no" : "Tentando"} servidor ${progress.current} de ${progress.total}…` : "Preparando a busca…";
  return <section className="search-progress-panel" aria-label="Progresso da busca"><div className="search-progress-heading"><div><p role="status">{busy ? label : "Resultado por servidor"}</p><small>{seconds} s decorridos · prazo total de 60 s</small></div>{busy && <button className="button button-secondary" type="button" onClick={cancel}>Cancelar</button>}</div>
    {progress.endpoints.length > 0 && <ul>{progress.endpoints.map((row) => <li key={row.endpoint}><strong>Servidor {row.index} · {new URL(row.endpoint).hostname}</strong><span>{row.detail}{row.elapsedMs > 0 ? ` · ${(row.elapsedMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s` : ""}</span></li>)}</ul>}
  </section>;
}


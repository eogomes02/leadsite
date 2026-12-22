"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import type { SourcesStatus, SourceState } from "@/lib/providers/osm/source-status";

const sourceNames = { nominatim: "Nominatim", overpass: "Overpass" } as const;
const stateLabels: Record<SourceState, string> = { waiting: "Aguardando busca", ok: "Disponível", slow: "Lento", offline: "Sem resposta" };

export function SourceStatusPanel() {
  const [status, setStatus] = useState<SourcesStatus | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => { void refresh(); }, []);

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/system/sources", { cache: "no-store" });
      if (!response.ok) throw new Error("Não foi possível ler o status das fontes.");
      setStatus(await response.json() as SourcesStatus);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Não foi possível ler o status das fontes.");
    } finally { setBusy(false); }
  }

  return (
    <section className="settings-card source-status-card">
      <div className="settings-card-heading">
        <div><h2>Status das fontes</h2><p>Resultado da última busca neste aplicativo; abrir esta tela não consulta a internet.</p></div>
        <button className="icon-button source-refresh" type="button" onClick={() => void refresh()} disabled={busy} aria-label="Atualizar status das fontes">
          {busy ? <LoaderCircle className="spin" size={17} /> : <RefreshCw size={16} />}
        </button>
      </div>
      <div className="source-status-list" aria-live="polite">
        {status ? (Object.entries(sourceNames) as [keyof SourcesStatus, string][]).map(([key, name]) => {
          const source = status[key];
          return (
            <div className="source-status-row" key={key}>
              <div className="source-status-copy"><strong>{name}</strong>
                <span>{source.endpoint ? `${source.endpoint}${source.latencyMs === null ? "" : ` · ${source.latencyMs} ms`}` : source.detail ?? "Nenhuma consulta foi feita nesta sessão."}</span>
                {source.detail && source.endpoint && <small>{source.detail}</small>}
                {source.endpoints?.map((attempt) => <div className="source-endpoint-result" key={attempt.endpoint}>
                  <strong>{attempt.endpoint}</strong>
                  <small>{attempt.success ? "OK" : attempt.status !== null ? `HTTP ${attempt.status}` : attempt.errorType} · {new Date(attempt.checkedAt).toLocaleString("pt-BR")} · {attempt.latencyMs} ms · {attempt.responseBytes === null ? "sem resposta HTTP" : `${attempt.responseBytes} bytes`}</small>
                  {!attempt.success && <small>{attempt.detail} {attempt.retryAt > Date.now() ? `Nova tentativa após ${new Date(attempt.retryAt).toLocaleTimeString("pt-BR")}.` : ""}</small>}
                </div>)}
              </div>
              <span className={`source-state ${source.state}`}>{stateLabels[source.state]}</span>
            </div>
          );
        }) : !busy && <p className="field-hint">O status estará disponível após a primeira busca.</p>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  );
}


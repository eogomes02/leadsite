export type SourceId = "nominatim" | "overpass";
export type SourceState = "waiting" | "ok" | "slow" | "offline";
export type SourceStatus = { state: SourceState; checkedAt: number | null; latencyMs: number | null; endpoint: string | null; detail: string | null; endpoints?: import("./endpoint-health").EndpointResult[] };
export type SourcesStatus = Record<SourceId, SourceStatus>;

const initialStatus = (): SourceStatus => ({ state: "waiting", checkedAt: null, latencyMs: null, endpoint: null, detail: null });
const statuses: SourcesStatus = { nominatim: initialStatus(), overpass: initialStatus() };

export function getSourcesStatus(): SourcesStatus {
  return { nominatim: { ...statuses.nominatim }, overpass: { ...statuses.overpass } };
}

export function markSourceSuccess(source: SourceId, latencyMs: number, endpoint: string, degraded = false, now = Date.now()): void {
  const slow = degraded || latencyMs > 2500;
  statuses[source] = {
    state: slow ? "slow" : "ok",
    checkedAt: now,
    latencyMs: Math.max(0, Math.round(latencyMs)),
    endpoint: safeEndpoint(endpoint),
    detail: slow ? (degraded ? "Foi necessário usar uma rota alternativa." : "A resposta demorou mais que 2,5 segundos.") : null,
  };
}

export function markSourceFailure(source: SourceId, detail: string, endpoint: string | null, latencyMs: number | null, slow = false, now = Date.now()): void {
  statuses[source] = {
    state: slow ? "slow" : "offline",
    checkedAt: now,
    latencyMs: latencyMs === null ? null : Math.max(0, Math.round(latencyMs)),
    endpoint: endpoint ? safeEndpoint(endpoint) : null,
    detail: detail.slice(0, 160),
  };
}

function safeEndpoint(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "Fonte configurada";
  }
}


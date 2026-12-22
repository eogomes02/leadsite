import { getSourcesStatus } from "@/lib/providers/osm/source-status";
import { withGuard } from "@/lib/security/with-guard";
import { endpointHistory } from "@/lib/providers/osm/endpoint-health";
import { configuredOverpassEndpoints } from "@/lib/providers/osm/provider";

export const GET = withGuard(async () => {
  const status = getSourcesStatus();
  const history = await endpointHistory();
  status.overpass.endpoints = configuredOverpassEndpoints().flatMap((endpoint) => {
    const last = history.filter((item) => item.endpoint === endpoint).at(-1);
    return last ? [{ ...last, endpoint: new URL(endpoint).origin }] : [];
  });
  const latest = status.overpass.endpoints.slice().sort((a, b) => b.checkedAt - a.checkedAt)[0];
  if (latest && status.overpass.checkedAt === null) {
    Object.assign(status.overpass, { state: latest.success ? "ok" : "offline", checkedAt: latest.checkedAt, latencyMs: latest.latencyMs, endpoint: latest.endpoint, detail: latest.detail });
  }
  return Response.json(status, { headers: { "Cache-Control": "no-store" } });
});


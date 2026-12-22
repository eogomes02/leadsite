import { lookup } from "node:dns/promises";
import { hostname } from "node:os";
import { inspect } from "node:util";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { buildOverpassQuery } from "../lib/providers/osm/categories";
import { configuredOverpassEndpoints } from "../lib/providers/osm/provider";
import { overpassRequest, attemptOverpass } from "../lib/providers/osm/overpass-request";
import { endpointHistory, recordEndpointResult, retryDelay } from "../lib/providers/osm/endpoint-health";
import { getAppSettings } from "../lib/db/settings-store";
import { closeDatabase } from "../lib/db";
import { z } from "zod";
import { SafeFetchError } from "../lib/security/safe-fetch";

async function main() {
  for (const name of [".env", ".env.local"]) {
    const path = resolve(process.cwd(), name);
    if (existsSync(path)) process.loadEnvFile(path);
  }
  const args = new Map(process.argv.slice(2).map((arg) => {
    const index = arg.indexOf("=");
    return [arg.slice(0, index), arg.slice(index + 1)];
  }));
  const contact = args.get("--contact") ?? (await getAppSettings()).settings.nominatimContact;
  if (!z.email().safeParse(contact).success) throw new Error("Configure o contato em Ajustes ou informe --contact=email.");
  const query = args.get("--query") ?? buildOverpassQuery({ lat: -22.9711, lon: -43.1822, radiusM: 500, categories: ["restaurante"] });
  const endpoints = args.has("--endpoint") ? [args.get("--endpoint")!] : configuredOverpassEndpoints();
  process.stdout.write(`${JSON.stringify({ machine: hostname(), platform: process.platform, node: process.version, client: "undici via safeFetch (mesmo transporte do app)", request: overpassRequest(query, contact) }, null, 2)}\n`);
  let failures = 0;
  for (const endpoint of endpoints) {
    const started = performance.now();
    let status: number | null = null;
    let bytes: number | null = null;
    try {
      try {
        const dns = await lookup(new URL(endpoint).hostname, { all: true, order: "verbatim" });
        process.stdout.write(`${endpoint} DNS: ${JSON.stringify(dns)}\n`);
      } catch (error) { process.stderr.write(`${endpoint} DNS: ${inspect(error)}\n`); }
      const history = await endpointHistory();
      const last = history.filter((item) => item.endpoint === endpoint).at(-1);
      if (last && last.retryAt > Date.now()) {
        process.stdout.write(`${JSON.stringify({ endpoint, skipped: true, retryAt: last.retryAt, status: last.status, errorType: last.errorType, lastElapsedMs: last.latencyMs, responseBytes: last.responseBytes })}\n`);
        continue;
      }
      const attempt = await attemptOverpass(endpoint, query, contact);
      attempt.diagnostic.retryAt = attempt.diagnostic.success ? 0 : Date.now() + retryDelay(history, endpoint, attempt.diagnostic.status);
      await recordEndpointResult(attempt.diagnostic);
      if (attempt.error) throw attempt.error;
      const response = attempt.response!;
      status = response.status;
      bytes = response.body.byteLength;
      if (status < 200 || status >= 300) throw new Error(`HTTP ${status}: ${Buffer.from(response.body).toString("utf8").slice(0, 1000)}`);
      const payload = JSON.parse(Buffer.from(response.body).toString("utf8")) as { elements?: unknown[]; remark?: string };
      process.stdout.write(`${JSON.stringify({ endpoint, status, errorType: null, elapsedMs: Math.round(performance.now() - started), responseBytes: bytes, elements: payload.elements?.length, remark: payload.remark })}\n`);
    } catch (error) {
      failures += 1;
      process.stderr.write(`${JSON.stringify({ endpoint, status, errorType: error instanceof SafeFetchError ? error.code : error instanceof Error ? error.name : typeof error, elapsedMs: Math.round(performance.now() - started), responseBytes: bytes })}\n${inspect(error, { depth: 10, colors: false })}\n`);
    }
  }
  if (failures === endpoints.length) process.exitCode = 1;
}

main().catch((error: unknown) => { process.stderr.write(`${inspect(error)}\n`); process.exitCode = 1; }).finally(() => closeDatabase());


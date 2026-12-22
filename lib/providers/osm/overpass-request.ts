import { safeFetch, type SafeFetchOptions } from "@/lib/security/safe-fetch";
import { SafeFetchError } from "@/lib/security/safe-fetch";
import type { EndpointResult } from "./endpoint-health";

export function overpassRequest(query: string, contactEmail: string) {
  return {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": `LeadSite/0.1.0 (${contactEmail})`,
    },
    body: new URLSearchParams({ data: query }).toString(),
  };
}

export function requestOverpass(endpoint: string, query: string, contactEmail: string, options: SafeFetchOptions = {}) {
  return safeFetch(endpoint, overpassRequest(query, contactEmail), { ...options, profile: "overpass" });
}

export async function attemptOverpass(endpoint: string, query: string, contactEmail: string, options: SafeFetchOptions = {}) {
  const started = performance.now();
  const diagnostic: EndpointResult = { endpoint, checkedAt: Date.now(), status: null, errorType: null, detail: "", latencyMs: 0, responseBytes: null, retryAt: 0, success: false };
  try {
    const response = await requestOverpass(endpoint, query, contactEmail, options);
    diagnostic.status = response.status;
    diagnostic.responseBytes = response.body.byteLength;
    diagnostic.success = response.status >= 200 && response.status < 300;
    diagnostic.detail = response.status === 406 ? "pedido recusado: verifique a identificação" : response.status === 429 ? "limite de uso: aguarde" : `HTTP ${response.status}`;
    diagnostic.errorType = diagnostic.success ? null : "http_error";
    diagnostic.latencyMs = Math.round(performance.now() - started);
    return { response, diagnostic, error: null };
  } catch (error) {
    diagnostic.errorType = error instanceof SafeFetchError ? error.code : "network_error";
    diagnostic.detail = error instanceof Error ? error.message : String(error);
    let cause: unknown = error;
    const codes: string[] = [];
    for (let depth = 0; depth < 6 && cause && typeof cause === "object"; depth += 1) {
      const record = cause as { code?: unknown; cause?: unknown };
      if (typeof record.code === "string") codes.push(record.code);
      cause = record.cause;
    }
    if (codes.length) diagnostic.detail += ` (${codes.join(" → ")})`;
    diagnostic.latencyMs = Math.round(performance.now() - started);
    return { response: null, diagnostic, error };
  }
}


import { lookup as dnsLookup } from "node:dns/promises";
import type { LookupAddress, LookupOptions } from "node:dns";
import type { LookupFunction } from "node:net";
import { Agent, Headers as UndiciHeaders, fetch as undiciFetch } from "undici";
import type { RequestInit as UndiciRequestInit } from "undici";
import ipaddr from "ipaddr.js";

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TIMEOUT_MS = 8_000;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export type SafeFetchCode = "unsafe_url" | "unsafe_address" | "timeout" | "body_too_large" | "redirect_limit" | "network_error" | "dns_error" | "connection_refused" | "tls_error" | "aborted";
export class SafeFetchError extends Error {
  constructor(readonly code: SafeFetchCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SafeFetchError";
  }
}

export type SafeFetchResponse = { status: number; headers: Pick<Headers, "get">; body: Uint8Array; url: string; headersReceivedMs: number };
export type SafeFetchResolver = (hostname: string) => Promise<LookupAddress[]>;
export type SafeFetchImplementation = (input: URL, init: UndiciRequestInit) => Promise<Response>;
export type SafeFetchOptions = {
  maxRedirects?: number;
  profile?: "overpass" | "llm";
  localProvider?: "ollama" | "openai-compat";
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  skipErrorBodies?: boolean;
  fetchImpl?: SafeFetchImplementation;
  resolveImpl?: SafeFetchResolver;
};

export async function safeFetch(input: string | URL, init: UndiciRequestInit = {}, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  let url = normalizeUrlSyntax(input, true, options.localProvider);
  const timeoutCap = options.profile === "llm" ? 120_000 : options.profile === "overpass" ? 30_000 : MAX_TIMEOUT_MS;
  const bytesCap = options.profile === "overpass" ? 16 * 1024 * 1024 : MAX_RESPONSE_BYTES;
  const timeoutMs = Math.min(options.timeoutMs ?? timeoutCap, timeoutCap);
  const maxBytes = Math.min(options.maxBytes ?? bytesCap, bytesCap);
  const maxRedirects = Math.max(0, Math.min(options.maxRedirects ?? MAX_REDIRECTS, MAX_REDIRECTS));
  const deadline = new AbortController();
  const startedAt = performance.now();
  const timer = setTimeout(() => deadline.abort(new SafeFetchError("timeout", "A consulta excedeu o tempo permitido.")), timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  let method = init.method ?? "GET";
  const { body: initialBody, ...requestOptions } = init;
  let body = initialBody;
  const headers = new UndiciHeaders(init.headers);
  if (!headers.has("user-agent")) headers.set("User-Agent", "LeadSite/0.1.0 (aplicativo local)");

  try {
    for (let redirects = 0; ; redirects += 1) {
      signal.throwIfAborted();
      const fixtureAllowed = isTestFixtureHost(url.hostname);
      const useInjectedFetch = fixtureAllowed && options.fetchImpl !== undefined;
      const local = options.localProvider && isLocalProviderUrl(url, options.localProvider);
      if (!fixtureAllowed && !local) assertPublicHostname(url.hostname);
      const resolved = useInjectedFetch && options.resolveImpl === undefined
        ? null
        : local ? [{ address: "127.0.0.1", family: 4 }] : await raceWithSignal(resolvePublicAddresses(url.hostname, fixtureAllowed ? options.resolveImpl : undefined), signal);
      const dispatcher = resolved && !useInjectedFetch ? new Agent({ connect: { lookup: createPinnedLookup(resolved[0]!) } }) : undefined;
      try {
        let response: Response;
        try {
          const request: UndiciRequestInit = {
            ...requestOptions,
            method,
            headers,
            ...(body === undefined ? {} : { body }),
            signal,
            redirect: "manual",
            ...(dispatcher ? { dispatcher } : {}),
          };
          const fetcher = useInjectedFetch
            ? options.fetchImpl!
            : (target: URL, requestInit: UndiciRequestInit) => undiciFetch(target, requestInit) as unknown as Promise<Response>;
          response = await raceWithSignal(fetcher(url, request), signal);
        } catch (error) {
          if (error instanceof SafeFetchError) throw error;
          if (signal.aborted) throw abortError(signal);
          throw transportError(error);
        }
        const headersReceivedMs = performance.now() - startedAt;

        if (redirectStatuses.has(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!location) throw new SafeFetchError("network_error", "A fonte retornou um redirecionamento inválido.");
          if (redirects >= maxRedirects) throw new SafeFetchError("redirect_limit", "A fonte excedeu o limite de redirecionamentos.");
          url = normalizeUrlSyntax(new URL(location, url), true, options.localProvider);
          if ((response.status === 301 || response.status === 302 || response.status === 303) && method === "POST") {
            method = "GET";
            body = undefined;
          }
          continue;
        }

        if (options.skipErrorBodies && (response.status < 200 || response.status >= 300)) {
          await response.body?.cancel().catch(() => undefined);
          return { status: response.status, headers: response.headers, body: new Uint8Array(), url: url.href, headersReceivedMs };
        }

        const bytes = await readBoundedBody(response, maxBytes, signal);
        return { status: response.status, headers: response.headers, body: bytes, url: url.href, headersReceivedMs };
      } finally {
        await dispatcher?.close().catch(() => undefined);
      }
    }
  } catch (error) {
    if (error instanceof SafeFetchError) throw error;
    if (signal.aborted) throw abortError(signal);
    throw transportError(error);
  } finally {
    clearTimeout(timer);
  }
}

export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  try {
    return ipaddr.parse(address).range() === "unicast";
  } catch {
    return false;
  }
}

export function normalizeSafeUrl(input: string | URL): URL {
  const url = normalizeUrlSyntax(input, false);
  assertPublicHostname(url.hostname);
  return url;
}

export function isLocalProviderUrl(url: URL, provider: "ollama" | "openai-compat") {
  return url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password && (provider === "ollama" ? url.port === "11434" && ["/api/chat", "/api/tags"].includes(url.pathname) : ["1234", "8000", "8080"].includes(url.port) && ["/v1/chat/completions", "/v1/models"].includes(url.pathname));
}
function normalizeUrlSyntax(input: string | URL, allowFixturePort: boolean, localProvider?: "ollama" | "openai-compat"): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new SafeFetchError("unsafe_url", "A URL não é válida."); }
  const host = unbracket(url.hostname);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password
    || (url.port !== "" && url.port !== "80" && url.port !== "443" && !(allowFixturePort && isTestFixtureHost(host)) && !(localProvider && isLocalProviderUrl(url, localProvider))) || !host || host.endsWith(".")) {
    throw new SafeFetchError("unsafe_url", "A URL não é permitida.");
  }
  url.hash = "";
  return url;
}

function assertPublicHostname(hostname: string): void {
  const host = unbracket(hostname).toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || (ipaddr.isValid(host) && !isPublicAddress(host))) {
    throw new SafeFetchError("unsafe_address", "O destino da URL não é público.");
  }
}

async function resolvePublicAddresses(hostname: string, resolver?: SafeFetchResolver): Promise<LookupAddress[]> {
  const host = unbracket(hostname);
  const addresses = ipaddr.isValid(host)
    ? [{ address: host, family: ipaddr.parse(host).kind() === "ipv4" ? 4 : 6 }]
    : await (resolver ? resolver(host) : dnsLookup(host, { all: true, order: "verbatim" }));
  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new SafeFetchError("unsafe_address", "O nome do destino resolveu para um endereço não público.");
  }
  return addresses;
}

export function createPinnedLookup(address: LookupAddress): LookupFunction {
  return (_hostname: string, options: LookupOptions, callback) => {
    if (typeof options === "object" && options.all) callback(null, [address]);
    else callback(null, address.address, address.family);
  };
}

async function readBoundedBody(response: Response, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new SafeFetchError("body_too_large", `A resposta da fonte excedeu ${maxBytes} bytes.`);
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await raceWithSignal(reader.read(), signal);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SafeFetchError("body_too_large", `A resposta da fonte excedeu ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function isTestFixtureHost(hostname: string): boolean {
  if (process.env.NODE_ENV !== "test") return false;
  const allowlist = process.env.LEADSITE_TEST_FETCH_ALLOWLIST?.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean) ?? [];
  return allowlist.includes(unbracket(hostname).toLowerCase());
}

function unbracket(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function abortError(signal: AbortSignal): SafeFetchError {
  if (signal.reason instanceof SafeFetchError) return signal.reason;
  return new SafeFetchError("aborted", "A consulta foi cancelada.");
}

function transportError(error: unknown): SafeFetchError {
  const codes = errorCodes(error);
  const options = { cause: error };
  if (codes.some((code) => ["ENOTFOUND", "EAI_AGAIN", "ENODATA", "EAI_FAIL", "ESERVFAIL", "EBADNAME"].includes(code))) {
    return new SafeFetchError("dns_error", "Não foi possível localizar o endereço do site.", options);
  }
  if (codes.includes("ECONNREFUSED")) return new SafeFetchError("connection_refused", "A conexão com o site foi recusada.", options);
  if (codes.some((code) => code.startsWith("CERT_") || code.startsWith("ERR_TLS_CERT") || code.startsWith("UNABLE_TO_")
    || code.startsWith("SELF_SIGNED_CERT") || (code.startsWith("ERR_SSL_") && code.includes("CERT")))) {
    return new SafeFetchError("tls_error", "O certificado de segurança do site é inválido.", options);
  }
  return new SafeFetchError("network_error", "Não foi possível consultar a fonte externa.", options);
}

function errorCodes(error: unknown): string[] {
  const codes: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth += 1) {
    const record = current as { code?: unknown; cause?: unknown };
    if (typeof record.code === "string") codes.push(record.code.toUpperCase());
    current = record.cause;
  }
  return codes;
}

function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => { cleanup(); reject(abortError(signal)); };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}


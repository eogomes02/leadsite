import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { SafeFetchError, normalizeSafeUrl, safeFetch, type SafeFetchImplementation, type SafeFetchResolver } from "@/lib/security/safe-fetch";
import { classifyWebsiteSource, isSocialWebsite } from "./website-classification";
import type { WebsiteAnalysis, WebsiteSignals } from "./types";

const MAX_ANALYSIS_MS = 8_000;
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const SLOW_HTML_BYTES = 1_500 * 1024;

export type WebsiteAnalyzerInput = {
  website: string | null | undefined;
  socials?: Record<string, unknown>;
};

export type WebsiteAnalyzerOptions = {
  signal?: AbortSignal;
  now?: () => number;
  delay?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  fetchImpl?: SafeFetchImplementation;
  resolveImpl?: SafeFetchResolver;
};

export { isSocialWebsite };

export async function analyzeWebsite(input: WebsiteAnalyzerInput, options: WebsiteAnalyzerOptions = {}): Promise<WebsiteAnalysis> {
  const analyzedAt = options.now ?? Date.now;
  const websiteType = classifyWebsiteSource(input.website, input.socials);
  if (websiteType === "none") return result(analyzedAt(), "none", "not_applicable", null, "Nenhum site ou rede social informado.");
  if (websiteType === "social") return result(analyzedAt(), "social", "social", null, "A presença digital usa redes sociais.");

  const startedAt = performance.now();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new SafeFetchError("timeout", "A análise excedeu o tempo permitido.")), MAX_ANALYSIS_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
  let release: (() => void) | undefined;

  try {
    const normalized = normalizeWebsiteUrl(input.website ?? "");
    release = await concurrency.acquire(signal);
    signal.throwIfAborted();

    const first = await fetchWebsite(normalized, options, signal, remainingMs(startedAt));
    let response = first;
    if (first.status >= 500 && first.status <= 599) {
      await (options.delay ?? abortableDelay)(5_000, signal);
      signal.throwIfAborted();
      const second = await fetchWebsite(normalized, options, signal, remainingMs(startedAt));
      response = second;
      if (second.status >= 500 && second.status <= 599) {
        return result(analyzedAt(), "site", "broken", null, "O site retornou erros de servidor em duas tentativas.");
      }
    }

    if (response.status < 200 || response.status >= 300) {
      return inconclusive(analyzedAt(), "Não foi possível verificar; confira manualmente.");
    }
    if (!/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type")?.trim() ?? "")) {
      return inconclusive(analyzedAt(), "Não foi possível verificar; confira manualmente.");
    }

    const signals = extractSignals(response.body, response.url, response.headers, response.headersReceivedMs, analyzedAt());
    return result(analyzedAt(), "site", "reachable", signals, "Site acessível.");
  } catch (error) {
    if (isBrokenTransport(error)) return result(analyzedAt(), "site", "broken", null, "O site não pôde ser alcançado.");
    return inconclusive(analyzedAt(), "Não foi possível verificar; confira manualmente.");
  } finally {
    clearTimeout(timer);
    release?.();
  }
}

async function fetchWebsite(url: URL, options: WebsiteAnalyzerOptions, signal: AbortSignal, timeoutMs: number) {
  if (timeoutMs <= 0) throw new SafeFetchError("timeout", "A análise excedeu o tempo permitido.");
  return safeFetch(url, {
    headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "LeadSite/0.1.0 (aplicativo local)" },
    signal,
  }, {
    timeoutMs,
    maxBytes: MAX_HTML_BYTES,
    skipErrorBodies: true,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.resolveImpl ? { resolveImpl: options.resolveImpl } : {}),
  });
}

function normalizeWebsiteUrl(website: string): URL {
  const value = website.trim();
  if (!value || value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) throw new SafeFetchError("unsafe_url", "A URL não é válida.");
  const url = normalizeSafeUrl(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : "https://" + value);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url;
}

function extractSignals(body: Uint8Array, finalUrl: string, headers: Pick<Headers, "get">, headersReceivedMs: number, analyzedAt: number): WebsiteSignals {
  const $ = cheerio.loadBuffer(Buffer.from(body));
  const viewport = $("meta[name]").toArray().some((element) =>
    ($(element).attr("name") ?? "").trim().toLowerCase() === "viewport"
    && /\bwidth\s*=\s*device-width\b/i.test($(element).attr("content") ?? ""),
  );
  const title = $("title").first().text().replace(/\s+/g, " ").trim();
  const titleIsUseful = title.length >= 4 && !/^(home|inicio|início|index|untitled|document)$/i.test(title);
  const description = $("meta[name]").toArray().some((element) =>
    ($(element).attr("name") ?? "").trim().toLowerCase() === "description"
    && Boolean($(element).attr("content")?.trim()),
  );
  const outdated = $("font, center, marquee, embed").length > 0
    || $("object[type]").toArray().some((element) => /shockwave-flash/i.test($(element).attr("type") ?? ""))
    || hasLegacyNestedTable($, viewport)
    || hasOldCopyright($("body").text(), new Date(analyzedAt).getFullYear())
    || hasOldJQuery($)
    || /php\/5(?:\.|\b)/i.test(headers.get("x-powered-by") ?? "");
  const signals: WebsiteSignals = {
    https: new URL(finalUrl).protocol === "https:",
    viewport,
    slow: headersReceivedMs > 2_500 || body.byteLength > SLOW_HTML_BYTES || $("script").length > 25,
    outdated,
    weakMeta: !titleIsUseful || !description,
    noContactCta: !hasContactCta($),
  };
  return signals;
}

function hasLegacyNestedTable($: CheerioAPI, viewport: boolean): boolean {
  if ($("table table").length === 0) return false;
  const responsiveStyle = $("style").toArray().some((element) => /@media\b/i.test($(element).text()))
    || $("link[media]").toArray().some((element) => /(?:max|min)-width/i.test($(element).attr("media") ?? ""));
  return !viewport && !responsiveStyle;
}

function hasOldCopyright(text: string, currentYear: number): boolean {
  const years = [...text.matchAll(/(?:copyright|©|&copy;)\s*(?:(\d{4})\s*[-–—]\s*)?(\d{4})/gi)];
  return years.some((match) => Number(match[2]) <= currentYear - 4);
}

function hasOldJQuery($: CheerioAPI): boolean {
  for (const element of $("script[src]").toArray()) {
    const source = $(element).attr("src") ?? "";
    const version = /jquery(?:[-./])[^0-9]{0,24}(\d+)\.(\d+)(?:\.(\d+))?/i.exec(source);
    if (version && isOldJQueryVersion(Number(version[1]), Number(version[2]))) return true;
  }
  for (const element of $("script:not([src])").toArray()) {
    const version = /jQuery\s+(?:JavaScript\s+)?v?(\d+)\.(\d+)(?:\.(\d+))?/i.exec($(element).text());
    if (version && isOldJQueryVersion(Number(version[1]), Number(version[2]))) return true;
  }
  return false;
}

function isOldJQueryVersion(major: number, minor: number): boolean {
  return major < 1 || (major === 1 && minor < 12);
}

function hasContactCta($: CheerioAPI): boolean {
  const hasContactLink = $("a[href]").toArray().some((element) => {
    const href = ($(element).attr("href") ?? "").trim();
    return /^tel:/i.test(href) || /^https?:\/\/(?:[\w-]+\.)?(?:wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)(?:\/|$)/i.test(href);
  });
  if (hasContactLink) return true;
  return $("form").toArray().some((element) => {
    if (isHidden($, element)) return false;
    return $(element).find("input, textarea, select, button").toArray().some((control) =>
      ($(control).attr("type") ?? "").toLowerCase() !== "hidden" && !isHidden($, control),
    );
  });
}

function isHidden($: CheerioAPI, element: Element): boolean {
  let current: Element | undefined = element;
  while (current) {
    const node = $(current);
    const style = (node.attr("style") ?? "").toLowerCase();
    if (node.attr("hidden") !== undefined || node.attr("aria-hidden")?.toLowerCase() === "true"
      || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/.test(style)) return true;
    current = node.parent().get(0) as Element | undefined;
  }
  return false;
}

function isBrokenTransport(error: unknown): boolean {
  return error instanceof SafeFetchError
    && (error.code === "dns_error" || error.code === "connection_refused" || error.code === "tls_error");
}

function inconclusive(analyzedAt: number, message: string): WebsiteAnalysis {
  return result(analyzedAt, "site", "inconclusive", null, message);
}

function result(analyzedAt: number, websiteType: WebsiteAnalysis["websiteType"], status: WebsiteAnalysis["status"], signals: WebsiteSignals | null, message: string): WebsiteAnalysis {
  return { analyzedAt, websiteType, status, signals, message };
}

function remainingMs(startedAt: number): number {
  return Math.floor(MAX_ANALYSIS_MS - (performance.now() - startedAt));
}

function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

class Semaphore {
  private available: number;
  private readonly waiters: { resolve: (release: () => void) => void; reject: (error: unknown) => void; signal: AbortSignal; onAbort: () => void }[] = [];

  constructor(limit: number) {
    this.available = limit;
  }

  acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    if (this.available > 0) {
      this.available -= 1;
      return Promise.resolve(this.createRelease());
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, onAbort: () => undefined };
      waiter.onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(signal.reason);
      };
      signal.addEventListener("abort", waiter.onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      let next = this.waiters.shift();
      while (next?.signal.aborted) next = this.waiters.shift();
      if (next) {
        next.signal.removeEventListener("abort", next.onAbort);
        next.resolve(this.createRelease());
      } else {
        this.available += 1;
      }
    };
  }
}

const concurrency = new Semaphore(4);


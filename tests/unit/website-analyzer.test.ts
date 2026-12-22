import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeWebsite, isSocialWebsite } from "../../lib/analysis/website-analyzer";

const fixtureHost = "site.fixture.test";
const modernHtml = "<!doctype html><html><head><title>Clínica Central</title>" +
  "<meta name=\"description\" content=\"Atendimento local\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
  "</head><body><a href=\"tel:+551133331212\">Ligue</a></body></html>";

function response(body: string, status = 200, contentType = "text/html; charset=utf-8", extraHeaders: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": contentType, ...extraHeaders } });
}

function allowFixture() {
  vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", fixtureHost);
}

afterEach(() => vi.unstubAllEnvs());

describe("website source classification", () => {
  it.each([
    "https://facebook.com/empresa", "https://m.facebook.com/empresa", "https://instagram.com/empresa",
    "https://linktr.ee/empresa", "https://linktree/empresa", "https://linktree.com/empresa", "https://wa.me/5511999999999",
    "https://api.whatsapp.com/send", "https://tiktok.com/@empresa", "https://youtube.com/@empresa",
    "https://x.com/empresa", "https://twitter.com/empresa", "https://beacons.ai/empresa",
    "https://google.com/maps/place/loja", "https://maps.google.com/maps?q=loja", "https://goo.gl/maps/abc",
    "https://ifood.com.br/loja/1", "https://linkedin.com/company/empresa",
  ])("recognizes social URL %s", (website) => expect(isSocialWebsite(website)).toBe(true));

  it("classifies empty URL plus social data as social, and ordinary domains as sites", async () => {
    allowFixture();
    const fetchImpl = vi.fn(async (url: URL) => response(modernHtml + "<!-- " + url.pathname + " -->"));
    const social = await analyzeWebsite({ website: null, socials: { instagram: "https://instagram.com/empresa" } }, { fetchImpl });
    const site = await analyzeWebsite({ website: "site.fixture.test/pagina?utm_source=local#top" }, { fetchImpl });
    expect(social).toMatchObject({ websiteType: "social", status: "social", signals: null });
    expect(site.websiteType).toBe("site");
    expect(fetchImpl.mock.calls[0]?.[0].href).toBe("https://site.fixture.test/");
  });
});

describe("website analysis", () => {
  it("extracts accessibility and contact signals from HTML without executing it", async () => {
    allowFixture();
    const fetchImpl = vi.fn(async () => response(modernHtml + "<script>window.untrusted = true</script>"));
    const result = await analyzeWebsite({ website: "https://site.fixture.test/" }, { fetchImpl, now: () => 1_800_000_000_000 });
    expect(result).toMatchObject({ websiteType: "site", status: "reachable", analyzedAt: 1_800_000_000_000 });
    expect(result.signals).toEqual({ https: true, viewport: true, slow: false, outdated: false, weakMeta: false, noContactCta: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 406, 429, 404, 999])("does not call HTTP %i broken", async (status) => {
    allowFixture();
    const result = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl: async () => response("blocked", status) });
    expect(result).toMatchObject({ status: "inconclusive", signals: null });
    expect(result.message).toContain("Não foi possível verificar");
  });

  it("treats non-HTML responses as inconclusive", async () => {
    allowFixture();
    const result = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl: async () => response("{}", 200, "application/json") });
    expect(result.status).toBe("inconclusive");
  });

  it("follows safe redirects and refuses redirects to private destinations", async () => {
    allowFixture();
    let requests = 0;
    const redirected = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
      fetchImpl: async (url) => ++requests === 1
        ? new Response(null, { status: 302, headers: { location: "/home" } })
        : response(modernHtml + "<!-- " + url.pathname + " -->"),
    });
    expect(redirected.status).toBe("reachable");
    expect(requests).toBe(2);

    const blockedFetch = vi.fn(async () => new Response(null, { status: 301, headers: { location: "http://127.0.0.1/admin" } }));
    const blocked = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl: blockedFetch });
    expect(blocked.status).toBe("inconclusive");
    expect(blockedFetch).toHaveBeenCalledTimes(1);
  });

  it("classifies DNS, refusal, invalid TLS, and persistent 5xx as broken", async () => {
    allowFixture();
    for (const code of ["ENOTFOUND", "ECONNREFUSED", "CERT_HAS_EXPIRED"]) {
      const result = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
        fetchImpl: async () => { throw Object.assign(new Error("network failure"), { cause: { code } }); },
        delay: async () => undefined,
      });
      expect(result.status).toBe("broken");
    }

    const delay = vi.fn(async () => undefined);
    let attempts = 0;
    const persistent = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
      fetchImpl: async () => response("gateway", ++attempts === 1 ? 502 : 503), delay,
    });
    expect(persistent.status).toBe("broken");
    expect(attempts).toBe(2);
    expect(delay).toHaveBeenCalledWith(5000, expect.any(AbortSignal));
  });

  it("retries 5xx once and accepts recovery, but keeps generic network errors inconclusive", async () => {
    allowFixture();
    let attempts = 0;
    const recovered = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
      fetchImpl: async () => ++attempts === 1 ? response("busy", 503) : response(modernHtml),
      delay: async () => undefined,
    });
    expect(recovered.status).toBe("reachable");
    expect(attempts).toBe(2);

    const inconclusive = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
      fetchImpl: async () => { throw new Error("connection reset"); },
    });
    expect(inconclusive.status).toBe("inconclusive");
  });

  it("detects outdated markup, weak metadata, absent CTA, and slow pages", async () => {
    allowFixture();
    const oldMarkup = "<html><body><font>Old</font><center><marquee>Notice</marquee></center>" +
      "<table><tr><td><table><tr><td>Layout</td></tr></table></td></tr></table>" +
      "<embed src=\"movie.swf\"><script src=\"/jquery-1.8.2.min.js\"></script><p>Copyright 2020</p></body></html>";
    const oldResult = await analyzeWebsite({ website: "http://" + fixtureHost + "/" }, { fetchImpl: async () => response(oldMarkup) });
    expect(oldResult.signals).toMatchObject({ https: false, viewport: false, outdated: true, weakMeta: true, noContactCta: true });

    const scripts = Array.from({ length: 26 }, () => "<script></script>").join("");
    const slowResult = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl: async () => response(modernHtml + scripts) });
    expect(slowResult.signals?.slow).toBe(true);

    const largeHtml = modernHtml + " ".repeat(1_536_001);
    const largeResult = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl: async () => response(largeHtml) });
    expect(largeResult.signals?.slow).toBe(true);

    const php5 = await analyzeWebsite({ website: "https://" + fixtureHost + "/" }, {
      fetchImpl: async () => response(modernHtml, 200, "text/html", { "x-powered-by": "PHP/5.6" }),
    });
    expect(php5.signals?.outdated).toBe(true);
  });

  it("does not fetch private destinations and limits concurrent analyses to four", async () => {
    const blockedFetch = vi.fn(async () => response(modernHtml));
    const privateResult = await analyzeWebsite({ website: "http://127.0.0.1/admin" }, { fetchImpl: blockedFetch });
    expect(privateResult.status).toBe("inconclusive");
    expect(blockedFetch).not.toHaveBeenCalled();

    allowFixture();
    let active = 0;
    let maximum = 0;
    const fetchImpl = async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return response(modernHtml);
    };
    await Promise.all(Array.from({ length: 7 }, () => analyzeWebsite({ website: "https://" + fixtureHost + "/" }, { fetchImpl })));
    expect(maximum).toBe(4);
  });
});


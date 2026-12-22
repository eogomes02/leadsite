import { describe, expect, it } from "vitest";
import { load } from "cheerio";
import { createSiteSpec } from "../../lib/site-engineer/spec";
import { renderSite } from "../../lib/site-engineer/render";
import { checkStaticQuality } from "../../lib/site-engineer/quality-static";
const input = { name: "Café Aurora", city: "Rio", niche: "gastronomy", whatsapp: "+5521999999999", phone: "+552121234567", address: "Rua do Teste, 25", services: [{ name: "café da manhã" }] };
describe("mobile site corrections", () => {
  it("uses honest CTA targets, readable phone numbers and a single address", async () => {
    const spec = createSiteSpec(input), bundle = await renderSite(spec), $ = load(bundle.files["index.html"]!.toString());
    expect($(".hero .action").text()).toBe("Falar no WhatsApp");
    expect($(".hero .action").attr("href")).toBe("https://wa.me/5521999999999");
    expect($("a[href='tel:+552121234567']").text().replace(/\u00a0/g, " ").replace(/\u2011/g, "-")).toBe("(21) 2123-4567");
    expect($("body").text().split(input.address)).toHaveLength(2);
    expect($(".items h3").text()).toBe("Café da manhã");
    expect($(".items").hasClass("items-compact")).toBe(true);
    expect($(".contact-dock").length).toBe(1);
    expect($("#localizacao a").attr("href")).toContain("https://www.google.com/maps/dir/?api=1");
    expect((await checkStaticQuality(spec, bundle)).filter((item) => item.status === "failed")).toEqual([]);
  });
  it("only offers a menu when an actual menu URL is supplied", async () => {
    const bundle = await renderSite(createSiteSpec({ ...input, menuUrl: "https://example.com/cardapio" }));
    const $ = load(bundle.files["index.html"]!.toString());
    expect($(".hero .action").text()).toBe("Consultar o cardápio");
    expect($(".hero .action").attr("href")).toBe("https://example.com/cardapio");
  });
});


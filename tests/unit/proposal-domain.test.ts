import { describe, expect, it } from "vitest";
import { calculateTotals, proposalValidity, starterCatalog, suggestedSetupCents } from "../../lib/proposals/pricing";
import { createPixPayload, crc16, normalizePixKey, tlv, validPixKey } from "../../lib/proposals/pix";
import { defaultMessageTemplates, messageBody, messageTemplatesSchema, optOut, renderMessage } from "../../lib/proposals/messages";

function parseTlv(value: string) {
  const fields = new Map<string, string>();
  let offset = 0;
  while (offset < value.length) {
    const id = value.slice(offset, offset + 2);
    const length = Number(value.slice(offset + 2, offset + 4));
    const content = value.slice(offset + 4, offset + 4 + length);
    expect(content.length).toBe(length);
    fields.set(id, content);
    offset += 4 + length;
  }
  expect(offset).toBe(value.length);
  return fields;
}

describe("proposal pricing", () => {
  it("rounds each discount half up before summing setup, annual and monthly amounts", () => {
    const result = calculateTotals([
      { name: "Setup", billing: "setup", unitCents: 101, quantity: 3, discountBps: 5000 },
      { name: "Anual", billing: "annual", unitCents: 1000, quantity: 1, discountBps: 0 },
      { name: "Mensal", billing: "monthly", unitCents: 14990, quantity: 1, discountBps: 1000 },
    ]);
    expect(result.items[0]).toMatchObject({ grossCents: 303, discountCents: 152, totalCents: 151 });
    expect(result.totalSetupCents).toBe(1151);
    expect(result.monthlyCents).toBe(13491);
    expect(calculateTotals([{ name: "Empate", billing: "setup", unitCents: 1, quantity: 1, discountBps: 5000 }]).totalSetupCents).toBe(0);
  });
  it("rejects invalid prices and quantities and calculates validity across calendar boundaries", () => {
    expect(() => calculateTotals([{ ...starterCatalog[0]!, unitCents: 1.2 }])).toThrow();
    expect(() => calculateTotals([{ ...starterCatalog[0]!, quantity: 0 }])).toThrow();
    expect(() => calculateTotals([])).toThrow();
    expect(proposalValidity(new Date("2026-12-28T12:00:00-03:00").getTime())).toBe("2027-01-04");
    expect(() => proposalValidity(Date.now(), 0)).toThrow();
    expect(suggestedSetupCents(starterCatalog, "saude", null)).toBe(320000);
    expect(suggestedSetupCents(starterCatalog, "restaurante", null)).toBe(160000);
  });
});

describe("static Pix BR Code", () => {
  it("matches the mandatory CRC check vector and a complete published BR Code example", () => {
    expect(crc16("123456789")).toBe("29B1");
    const example = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304";
    expect(crc16(example)).toBe("1D3D");
  });
  it("validates every nested TLV, amount, ASCII truncation, sizes and trailing checksum", () => {
    const payload = createPixPayload({ type: "email", key: "pagamento@example.com", receiver: "Agência São João da Silva Comércio", city: "São José dos Campos", amountCents: 123456 });
    const fields = parseTlv(payload);
    expect(fields.get("00")).toBe("01");
    expect(fields.get("52")).toBe("0000"); expect(fields.get("53")).toBe("986"); expect(fields.get("58")).toBe("BR");
    expect(fields.get("54")).toBe("1234.56");
    expect(fields.get("59")).toBe("AGENCIA SAO JOAO DA SILVA");
    expect(fields.get("59")!.length).toBe(25);
    expect(fields.get("60")).toBe("SAO JOSE DOS CA");
    expect(parseTlv(fields.get("26")!).get("00")).toBe("br.gov.bcb.pix");
    expect(parseTlv(fields.get("26")!).get("01")).toBe("pagamento@example.com");
    expect(parseTlv(fields.get("62")!).get("05")).toBe("***");
    expect(fields.get("63")).toBe(crc16(payload.slice(0, -4)));
    expect(payload.slice(-8, -4)).toBe("6304");
    const zero = createPixPayload({ type: "phone", key: "+5521912345678", receiver: "Agencia", city: "Rio", amountCents: 0 });
    expect(parseTlv(zero).has("54")).toBe(false);
  });
  it.each([["cpf", "52998224725"], ["cnpj", "11222333000181"], ["email", "pix@example.com"], ["phone", "+5521912345678"], ["random", "123e4567-e12b-12d1-a456-426655440000"]] as const)("validates %s keys", (type, value) => {
    expect(validPixKey(type, value)).toBe(true);
    expect(validPixKey(type, "invalid")).toBe(false);
  });
  it("rejects repeated document digits, invalid TLVs and missing receiver data", () => {
    expect(validPixKey("cnpj", "00000000E08G12")).toBe(true);
    expect(validPixKey("cnpj", "00000000E08G13")).toBe(false);
    expect(normalizePixKey("email", " PIX@EXAMPLE.COM ")).toBe("pix@example.com");
    expect(normalizePixKey("cnpj", "00000000e08g12")).toBe("00000000E08G12");
    expect(validPixKey("cpf", "11111111111")).toBe(false);
    expect(validPixKey("cnpj", "11222333000182")).toBe(false);
    expect(() => tlv("01", "x".repeat(100))).toThrow();
    expect(() => createPixPayload({ type: "email", key: "pix@example.com", receiver: "", city: "Rio", amountCents: 1 })).toThrow();
  });
});

describe("honest message templates", () => {
  const values = { nome_negocio: "Negócio de teste", nome_agencia: "Agência de teste", cidade: "Rio", motivos: "Site sem HTTPS; texto difícil de ler" };
  it("omits the preview claim without a published demo and always includes opt-out", () => {
    const text = messageBody(defaultMessageTemplates.no_site.short, values, null);
    expect(text).not.toContain("prévia"); expect(text).not.toContain("{link_demo}"); expect(text).toContain(optOut);
    expect(messageBody(defaultMessageTemplates.no_site.short, values, "https://demo.example.com")).toContain("https://demo.example.com");
    expect(renderMessage(defaultMessageTemplates.site_issues.email, values, null)).toContain(values.motivos);
  });
  it("rejects unknown or unbalanced variables", () => {
    expect(messageTemplatesSchema.safeParse({ ...defaultMessageTemplates, no_site: { ...defaultMessageTemplates.no_site, short: "Oi {senha}" } }).success).toBe(false);
    expect(messageTemplatesSchema.safeParse({ ...defaultMessageTemplates, no_site: { ...defaultMessageTemplates.no_site, short: "Oi {nome_negocio" } }).success).toBe(false);
  });
});


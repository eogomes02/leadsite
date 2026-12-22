import { describe, expect, it } from "vitest";
import { parseCsv, serializeCsv, safeCsvValue } from "../../lib/crm/csv";

describe("CRM CSV utilities", () => {
  it("rejects empty/missing headers, excess columns and excess rows at the public limits", () => {
    const bytes = (value: string) => new TextEncoder().encode(value);
    for (const value of ["", "nome;;cidade\nLoja;;Rio"]) expect(() => parseCsv(bytes(value))).toThrow(/cabeçalhos/);
    expect(() => parseCsv(bytes(Array.from({ length: 101 }, (_, i) => `c${i}`).join(";")))).toThrow(/100 colunas/);
    expect(parseCsv(bytes("nome\n" + "Loja\n".repeat(5000))).rows).toHaveLength(5000);
    expect(() => parseCsv(bytes("nome\n" + "Loja\n".repeat(5001)))).toThrow(/5.000/);
  });
  it("honors escaped quotes and delimiters inside headers, CR endings and invalid post-quote data", () => {
    const bytes = (value: string) => new TextEncoder().encode(value);
    expect(parseCsv(bytes('"nom;e","ci,dade"\r"Loja ""A""","Rio"\r'))).toMatchObject({ headers: ["nom;e", "ci,dade"], rows: [['Loja "A"', "Rio"]], delimiter: "," });
    expect(() => parseCsv(bytes('nome\n"Loja"x'))).toThrow(/depois do fechamento/);
    expect(() => parseCsv(bytes('nome\nLo"ja'))).toThrow(/fora de um campo/);
    expect(parseCsv(bytes('nome\n"Loja"  \r\n\r\n')).rows).toEqual([["Loja"]]);
  });
  it("roundtrips quotes and empty values without creating spreadsheet formulas", () => {
    const encoded = new TextEncoder().encode(serializeCsv([["a", "b", "c"], ['Loja "A"', null, undefined], ["=1+1", 42, "texto"]]));
    expect(parseCsv(encoded).rows).toEqual([['Loja "A"', "", ""], ["'=1+1", "42", "texto"]]);
  });
  it("detects semicolon UTF-8 with BOM and parses quoted separators and line breaks", () => {
    const data = new TextEncoder().encode("\uFEFFnome;observacao\r\n\"Café Central\";\"linha 1; linha 2\npróxima linha\"\r\n");
    const result = parseCsv(data);
    expect(result).toMatchObject({ encoding: "utf-8", delimiter: ";", headers: ["nome", "observacao"] });
    expect(result.rows).toEqual([["Café Central", "linha 1; linha 2\npróxima linha"]]);
  });

  it("falls back to Windows-1252 and detects comma delimiters", () => {
    const bytes = Uint8Array.from([110, 97, 109, 101, 44, 99, 105, 116, 121, 10, 67, 97, 102, 233, 44, 82, 105, 111]);
    expect(parseCsv(bytes)).toMatchObject({ encoding: "windows-1252", delimiter: ",", rows: [["Café", "Rio"]] });
  });

  it("prefixes formula triggers and outputs Excel-friendly UTF-8 semicolon CSV", () => {
    expect(["=1+1", "+cmd", "-2", "@SUM(A1)", "\ttexto", "\rtexto"].map(safeCsvValue))
      .toEqual(["'=1+1", "'+cmd", "'-2", "'@SUM(A1)", "'\ttexto", "'\rtexto"]);
    expect(serializeCsv([["nome", "telefone"], ["Restaurante; Central", "5521912345678"]]))
      .toBe("\uFEFFnome;telefone\r\n\"Restaurante; Central\";5521912345678\r\n");
  });

  it("rejects malformed quoted data and files above the size limit", () => {
    expect(() => parseCsv(new TextEncoder().encode("nome;telefone\n\"sem fechamento;123"))).toThrow();
    expect(() => parseCsv(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow(/5 MB/);
  });
});


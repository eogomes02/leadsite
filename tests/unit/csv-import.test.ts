import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createCsvImportHandler } from "../../lib/crm/csv-import-handler";

let database: AppDatabase | undefined;
afterEach(() => { database?.native.close(); database = undefined; });

function csvRequest(csv: string, mode: "preview" | "import", mapping?: Record<string, string>) {
  const form = new FormData();
  form.set("file", new File([csv], "negocios.csv", { type: "text/csv" }));
  form.set("mode", mode);
  if (mapping) form.set("mapping", JSON.stringify(mapping));
  return new Request("http://127.0.0.1:3210/api/leads/import", { method: "POST", body: form });
}

describe("CSV lead import", () => {
  it("previews columns, imports normalized rows, deduplicates phones and reports invalid rows", async () => {
    database = await openDatabase(":memory:", process.cwd());
    const handler = createCsvImportHandler({ getDatabase: async () => database!, now: () => 1_800_000_000_000, createId: (() => { let n = 0; return () => `csv-${++n}`; })(), consumeLimit: () => true });
    const content = [
      "nome;categoria;telefone;rua;bairro;cidade",
      "Restaurante Alfa;restaurante;21912345678;Rua A;Copacabana;Rio de Janeiro",
      "Restaurante Beta;restaurante;21912345678;Rua A;Copacabana;Rio de Janeiro",
      "Telefone Inválido;restaurante;123;Rua B;Copacabana;Rio de Janeiro",
    ].join("\r\n");

    const previewResponse = await handler(csvRequest(content, "preview"));
    const preview = await previewResponse.json() as { headers: string[]; rows: string[][]; suggestedMapping: Record<string, string> };
    const importResponse = await handler(csvRequest(content, "import", preview.suggestedMapping));
    const result = await importResponse.json() as { imported: number; duplicates: number; invalid: { line: number; reason: string }[] };
    const leads = database!.native.prepare("SELECT name, phone_e164, source, need FROM leads").all();

    expect(previewResponse.status).toBe(200);
    expect(preview.headers).toEqual(["nome", "categoria", "telefone", "rua", "bairro", "cidade"]);
    expect(result).toMatchObject({ imported: 1, duplicates: 1 });
    expect(result.invalid).toHaveLength(1);
    expect(result.invalid[0]?.reason).toContain("telefone não é válido");
    expect(leads).toEqual([{ name: "Restaurante Alfa", phone_e164: "+5521912345678", source: "csv", need: expect.any(Number) }]);
    expect(database!.native.prepare("SELECT kind FROM lead_events WHERE lead_id = (SELECT id FROM leads LIMIT 1)").all()).toEqual([{ kind: "csv_importado" }]);
  });

  it("rejects an import mapping without a valid name column", async () => {
    database = await openDatabase(":memory:", process.cwd());
    const handler = createCsvImportHandler({ getDatabase: async () => database!, consumeLimit: () => true });
    const response = await handler(csvRequest("nome;telefone\r\nLoja;21912345678", "import", { name: "coluna inexistente" }));
    expect(response.status).toBe(400);
  });
});


import { randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/db";
import { parseCsv } from "@/lib/crm/csv";
import { insertSuppression, type SuppressionType } from "@/lib/crm/suppression";
import { ApiError, errorResponse } from "@/lib/security/api";
import { withGuard } from "@/lib/security/with-guard";

export const POST = withGuard(async (request) => {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "csv_file_required", "Selecione um arquivo CSV.");
    const parsed = parseCsv(new Uint8Array(await file.arrayBuffer()));
    const normalizedHeaders = parsed.headers.map(normalizeHeader);
    const typeIndex = normalizedHeaders.findIndex((header) => ["tipo", "type"].includes(header));
    const valueIndex = normalizedHeaders.findIndex((header) => ["valor", "value", "telefone", "nome"].includes(header));
    const reasonIndex = normalizedHeaders.findIndex((header) => ["motivo", "reason"].includes(header));
    if (typeIndex < 0 || valueIndex < 0) throw new ApiError(400, "csv_headers_required", "O CSV precisa de colunas tipo e valor.");
    const database = await getDatabase();
    const invalid: { line: number; reason: string }[] = [];
    let imported = 0;
    let duplicates = 0;
    database.native.transaction(() => {
      for (const [index, row] of parsed.rows.entries()) {
        const line = index + 2;
        try {
          const type = row[typeIndex]?.trim() as SuppressionType;
          const value = row[valueIndex]?.trim().replace(/^'/, "") ?? "";
          const reason = reasonIndex < 0 ? "" : (row[reasonIndex] ?? "").trim();
          if (!["telefone", "nome", "osm_ref"].includes(type)) throw new Error("O tipo deve ser telefone, nome ou osm_ref.");
          const before = database.native.prepare("SELECT 1 FROM suppression WHERE type = ? AND value_normalized = ?").get(type, normalizeSuppressionValue(type, value));
          insertSuppression(database, type, value, reason, Date.now(), randomUUID);
          if (before) duplicates += 1; else imported += 1;
        } catch (error) { invalid.push({ line, reason: error instanceof Error ? error.message : "Linha inválida." }); }
      }
    })();
    return Response.json({ imported, duplicates, invalid }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
      : error instanceof Error && /CSV|aspas|cabeçalho|linhas|colunas/.test(error.message) ? errorResponse(400, "invalid_csv", error.message)
      : errorResponse(500, "internal_error", "Não foi possível importar a lista Não contatar.");
  }
});

function normalizeHeader(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "").trim(); }
function normalizeSuppressionValue(type: SuppressionType, value: string) { return type === "telefone" ? value.replace(/\D/g, "") : type === "osm_ref" ? value.trim().toLowerCase() : value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " "); }


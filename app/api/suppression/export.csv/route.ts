import { getDatabase } from "@/lib/db";
import { serializeCsv } from "@/lib/crm/csv";
import { withGuard } from "@/lib/security/with-guard";

export const GET = withGuard(async () => {
  try {
    const database = await getDatabase();
    const rows = database.native.prepare("SELECT type, value_normalized, reason, created_at FROM suppression ORDER BY type, value_normalized").all() as { type: string; value_normalized: string; reason: string; created_at: number }[];
    return new Response(serializeCsv([["tipo", "valor", "motivo", "criado_em"], ...rows.map((row) => [row.type, row.value_normalized, row.reason, row.created_at])]), {
      headers: { "Cache-Control": "no-store", "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=leadsite-nao-contatar.csv" },
    });
  } catch { return Response.json({ error: { code: "internal_error", message: "Não foi possível exportar a lista." } }, { status: 500 }); }
});


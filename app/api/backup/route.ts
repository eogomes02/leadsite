import { getBackups, handleBackupRequest } from "@/lib/crm/backup-handler";
import { errorResponse } from "@/lib/security/api";
import { withGuard } from "@/lib/security/with-guard";

export const GET = withGuard(async () => {
  try { return Response.json({ items: await getBackups() }, { headers: { "Cache-Control": "no-store" } }); }
  catch { return errorResponse(500, "backup_list_failed", "Não foi possível carregar os backups locais."); }
});
export const POST = withGuard(handleBackupRequest);


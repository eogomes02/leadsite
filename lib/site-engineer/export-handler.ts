import { z } from "zod";
import { getDatabase } from "../db";
import { parseJsonBody, ApiError } from "../security/api";
import { exportBriefing, exportSite, versionFiles } from "./export";
import { readVersionFile } from "./storage";
import { studioError } from "./studio-handlers";
const input = z.object({ action: z.enum(["zip", "briefing", "code"]), siteId: z.uuid(), versionId: z.uuid(), servicesConfirmed: z.boolean().default(false), file: z.string().max(150).optional() }).strict();
export async function exportHandler(request: Request) {
  try {
    const data = await parseJsonBody(request, input), db = await getDatabase();
    if (data.action === "zip") return new Response(await exportSite(db, data.siteId, data.versionId, data.servicesConfirmed), { headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="site.zip"', "Cache-Control": "no-store" } });
    const { spec, paths } = await versionFiles(db, data.siteId, data.versionId);
    if (data.action === "briefing") return new Response(exportBriefing(spec, paths), { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": 'attachment; filename="briefing.txt"', "Cache-Control": "no-store" } });
    const allowed = paths.filter((path) => /\.(html|css|js|txt|xml|svg)$/.test(path)), file = data.file ?? "index.html";
    if (!allowed.includes(file)) throw new ApiError(400, "invalid_code_file", "Escolha um arquivo de texto desta versão.");
    const bytes = await readVersionFile(db, data.versionId, file); if (!bytes) throw new ApiError(404, "missing_code_file", "Arquivo não encontrado.");
    return Response.json({ files: allowed, file, content: bytes.toString("utf8") }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return studioError(error); }
}


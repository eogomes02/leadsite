import { z } from "zod";
import { withGuard } from "@/lib/security/with-guard";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { regionSchema } from "@/lib/osm-local/model";
import { cancelCatalogJob, catalogStatus, startCatalogJob } from "@/lib/osm-local/jobs";
import { consumeRateLimit } from "@/lib/security/rate-limit";
const schema = z.object({ region: regionSchema, action: z.enum(["install", "resume", "restart", "cancel"]) }).strict();
export const GET = withGuard(async (request) => {
  const query = z.object({ region: regionSchema }).strict().safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return errorResponse(400, "invalid_region", "Escolha uma região válida.");
  return Response.json(await catalogStatus(query.data.region), { headers: { "Cache-Control": "no-store" } });
});
export const POST = withGuard(async (request) => {
  try {
    const input = await parseJsonBody(request, schema);
    if (input.action !== "cancel" && !consumeRateLimit("local-catalog-start", { limit: 10, windowMs: 60000 }).allowed) throw new ApiError(429, "rate_limited", "Aguarde antes de iniciar outra instalação.");
    const job = input.action === "cancel" ? await cancelCatalogJob(input.region) : await startCatalogJob(input.region, input.action);
    return Response.json({ job }, { status: 202, headers: { "Cache-Control": "no-store" } });
  } catch (e) { return e instanceof ApiError ? errorResponse(e.status, e.code, e.message) : errorResponse(500, "catalog_job_failed", "Não foi possível preparar o catálogo local. Confira o espaço e a instalação do aplicativo."); }
});


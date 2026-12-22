import { z } from "zod";
import { ApiError, errorResponse, parseJsonBody } from "../security/api";
import { sessionFromCookie } from "../security/guards";
import { siteInputSchema } from "./spec";
import { startSiteJob, readSiteJob, cancelSiteJob } from "./jobs";

export async function siteJobHandler(request: Request) {
  try {
    const session = sessionFromCookie(request.headers.get("cookie")) ?? "";
    if (request.method === "POST") return Response.json(startSiteJob(await parseJsonBody(request, siteInputSchema), session), { status: 202, headers: { "Cache-Control": "no-store" } });
    const id = z.uuid().parse(new URL(request.url).searchParams.get("id"));
    return Response.json(request.method === "DELETE" ? cancelSiteJob(id, session) : readSiteJob(id, session), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
    if (error instanceof z.ZodError) return errorResponse(400, "invalid_site_input", "Confira os dados do negócio e informe pelo menos um canal de contato válido.");
    return errorResponse(500, "site_generation_error", "Não foi possível preparar a geração.");
  }
}


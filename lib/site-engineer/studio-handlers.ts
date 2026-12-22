import { z } from "zod";
import { getDatabase } from "../db";
import { ApiError, errorResponse, parseJsonBody } from "../security/api";
import { sessionFromCookie } from "../security/guards";
import { studioAction, studioActionSchema } from "./studio-actions";
import { listStudioSites, readStudioSite } from "./studio-store";
import { configuredProvider, availableModels } from "./llm";
import { llmSettingsSchema, readLLMSettings, saveLLMSettings } from "./llm-settings";

export function studioError(error: unknown) {
  if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
  if (error instanceof z.ZodError) return errorResponse(400, "invalid_studio_input", error.issues[0]?.message ?? "Confira os campos enviados.");
  return errorResponse(400, "studio_error", error instanceof Error ? error.message.slice(0, 350) : "Não foi possível concluir o pedido.");
}
export async function studioHandler(request: Request) {
  try {
    const db = await getDatabase();
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams, id = params.get("siteId");
      const project = id ? readStudioSite(db, z.uuid().parse(id), params.has("versionId") ? z.uuid().parse(params.get("versionId")) : undefined) : null;
      return Response.json({ projects: listStudioSites(db), project }, { headers: { "Cache-Control": "no-store" } });
    }
    return Response.json(studioAction(db, await parseJsonBody(request, studioActionSchema), sessionFromCookie(request.headers.get("cookie")) ?? ""), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return studioError(error); }
}
const llmAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), config: llmSettingsSchema, key: z.string().max(5000).optional(), clear: z.boolean().default(false) }).strict(),
  z.object({ action: z.literal("test") }).strict(), z.object({ action: z.literal("models") }).strict(),
]);
export async function llmHandler(request: Request) {
  try {
    const db = await getDatabase();
    if (request.method === "GET") return Response.json(readLLMSettings(db), { headers: { "Cache-Control": "no-store" } });
    const input = await parseJsonBody(request, llmAction);
    const result = input.action === "save" ? await saveLLMSettings(db, input.config, input.key, input.clear) : input.action === "models" ? { models: await availableModels(db, request.signal) } : await configuredProvider(db).test(request.signal);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return studioError(error); }
}


import { z } from "zod";
import { getDatabase } from "../db";
import { ApiError } from "../security/api";
import { addStudioAsset } from "./studio-store";
import { studioError } from "./studio-handlers";
const metadata = z.object({ siteId: z.uuid(), kind: z.enum(["photo", "logo", "font"]), label: z.string().trim().min(1).max(200), role: z.enum(["heading", "body"]), license: z.enum(["true", "false"]) }).strict();
export async function assetsHandler(request: Request) {
  try {
    if (!request.body) throw new ApiError(400, "file_required", "Escolha um arquivo.");
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let length = 0;
    try { while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 12 * 1024 * 1024) { await reader.cancel(); throw new ApiError(413, "asset_too_large", "Envie um arquivo de até 10 MiB."); } chunks.push(value); } } finally { reader.releaseLock(); }
    const form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    const input = metadata.parse({ siteId: form.get("siteId"), kind: form.get("kind"), label: form.get("label"), role: form.get("role"), license: form.get("license") });
    const file = form.get("file"); if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024) throw new ApiError(400, "invalid_asset", "Envie imagem válida de até 10 MiB ou fonte WOFF2 de até 60 KiB.");
    const asset = await addStudioAsset(await getDatabase(), input.siteId, input.kind, Buffer.from(await file.arrayBuffer()), input.label, input.role, input.license === "true");
    return Response.json(asset, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return studioError(error); }
}


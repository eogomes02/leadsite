import { z } from "zod";
import { getSalesConfig, salesConfigSchema, saveSalesConfig } from "@/lib/proposals/config";
import { withGuard } from "@/lib/security/with-guard";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";

export const GET = withGuard(async () => Response.json(await getSalesConfig(), { headers: { "Cache-Control": "no-store" } }));
export const PUT = withGuard(async (request) => {
  try {
    const input = await parseJsonBody(request, z.object({ config: salesConfigSchema, pixKey: z.string().max(100).optional(), clearPix: z.boolean().default(false) }).strict());
    return Response.json(await saveSalesConfig(input.config, input.pixKey, input.clearPix), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(400, "invalid_sales_settings", error instanceof Error ? error.message : "Confira as configurações de vendas.");
  }
});


import { errorResponse, parseJsonBody } from "@/lib/security/api";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { withGuard } from "@/lib/security/with-guard";
import { getChromiumStatus, installChromium } from "@/lib/quality/chromium";
import { z } from "zod";

export const GET = withGuard(async () => Response.json({ status: await getChromiumStatus() }, { headers: { "Cache-Control": "no-store" } }));

export const POST = withGuard(async (request) => {
  const input = await parseJsonBody(request, z.object({ install: z.literal(true) }).strict());
  if (!input.install) return errorResponse(400, "invalid_input", "Solicitação inválida.");
  const limit = consumeRateLimit("chromium-install", { limit: 1, windowMs: 60_000 });
  if (!limit.allowed) return errorResponse(429, "rate_limited", "Aguarde um minuto antes de tentar novamente.");
  return Response.json({ status: await installChromium() }, { status: 202 });
});


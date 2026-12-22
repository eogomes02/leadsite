import { getPinHash, savePinHash, deletePinHash } from "@/lib/db/settings-store";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { getPinLock, hashPin, recordPinAttempt, verifyPin } from "@/lib/security/pin";
import { withGuard } from "@/lib/security/with-guard";
import { z } from "zod";
import { readAppSecret } from "@/lib/security/secret-file";
import { sessionFromCookie } from "@/lib/security/guards";
import { clearPinSessionCookie, pinSessionCookie, pinSessionUnlocked } from "@/lib/security/pin-session";

export const GET = withGuard(async (request) => { const hash = await getPinHash(); return Response.json({ pinEnabled: Boolean(hash), unlocked: !hash || pinSessionUnlocked(request.headers.get("cookie"), hash, await readAppSecret()) }, { headers: { "Cache-Control": "no-store" } }); });

const pinValue = z.string().regex(/^\d{4,8}$/, "O PIN deve ter de 4 a 8 números.");
const pinRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enable"), pin: pinValue, confirmation: pinValue }).strict(),
  z.object({ action: z.literal("verify"), pin: pinValue }).strict(),
  z.object({ action: z.literal("disable"), pin: pinValue }).strict(),
]);

export const POST = withGuard(async (request) => {
  try {
    const input = await parseJsonBody(request, pinRequestSchema);
    const lock = getPinLock("pin");
    if (lock.locked) return errorResponse(429, "pin_locked", `Tente novamente em ${Math.ceil(lock.retryAfterMs / 1000)} segundos.`);
    const limit = consumeRateLimit("pin", { limit: 12, windowMs: 60_000 });
    if (!limit.allowed) return errorResponse(429, "rate_limited", "Muitas tentativas. Aguarde um minuto e tente novamente.");

    if (input.action === "enable") {
      if (await getPinHash()) return errorResponse(409, "pin_already_enabled", "Desative o PIN atual antes de configurar outro.");
      if (input.pin !== input.confirmation) return errorResponse(400, "pin_mismatch", "Os PINs não são iguais.");
      const hash = await hashPin(input.pin);
      if (!await savePinHash(hash)) return errorResponse(409, "pin_already_enabled", "O PIN já foi configurado em outra solicitação.");
      recordPinAttempt("pin", true);
      return Response.json({ pinEnabled: true }, { headers: { "Set-Cookie": pinSessionCookie(sessionFromCookie(request.headers.get("cookie"))!, hash, await readAppSecret()), "Cache-Control": "no-store" } });
    }

    const stored = await getPinHash();
    if (!stored) return errorResponse(409, "pin_not_configured", "O bloqueio por PIN ainda não está configurado.");
    const valid = await verifyPin(input.pin, stored);
    recordPinAttempt("pin", valid);
    if (!valid) return errorResponse(401, "invalid_pin", "PIN incorreto.");

    if (input.action === "disable") {
      await deletePinHash();
      return Response.json({ pinEnabled: false }, { headers: { "Set-Cookie": clearPinSessionCookie, "Cache-Control": "no-store" } });
    }
    return Response.json({ verified: true }, { headers: { "Set-Cookie": pinSessionCookie(sessionFromCookie(request.headers.get("cookie"))!, stored, await readAppSecret()), "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
    throw error;
  }
});


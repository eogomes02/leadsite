import { evaluateRequestSecurity, sessionFromCookie } from "./guards";
import { errorResponse } from "./api";
import { readAppSecret } from "./secret-file";
import { getPinHash } from "../db/settings-store";
import { pinSessionUnlocked, previewCapabilityAuthorized } from "./pin-session";

type GuardedHandler<T extends unknown[]> = (request: Request, ...args: T) => Promise<Response>;

export function withGuard<T extends unknown[]>(handler: GuardedHandler<T>): GuardedHandler<T> {
  return async (request: Request, ...args: T) => {
    try {
      const secret = await readAppSecret();
      const check = evaluateRequestSecurity({
        method: request.method,
        url: request.url,
        host: request.headers.get("host"),
        origin: request.headers.get("origin"),
        fetchSite: request.headers.get("sec-fetch-site"),
        sessionId: sessionFromCookie(request.headers.get("cookie")),
        csrfToken: request.headers.get("x-leadsite-csrf"),
      }, secret);
      if (!check.ok) return errorResponse(403, check.code, "A solicitação não passou pela validação de segurança.");
      const path = new URL(request.url).pathname;
      if (path !== "/api/pin" && path !== "/api/csrf") {
        const hash = await getPinHash();
        if (hash && !pinSessionUnlocked(request.headers.get("cookie"), hash, secret) && !previewCapabilityAuthorized(request, hash, secret)) return errorResponse(423, "pin_required", "Desbloqueie o LeadSite com seu PIN.");
      }
      const contentLength = Number(request.headers.get("content-length") ?? "0");
      const isCsvUpload = new URL(request.url).pathname.startsWith("/api/leads/import") || new URL(request.url).pathname.startsWith("/api/suppression/import");
      const isStudioUpload = new URL(request.url).pathname === "/api/studio/assets";
      if (contentLength > (isStudioUpload ? 12 * 1024 * 1024 : isCsvUpload ? 6 * 1024 * 1024 : 1_000_000)) return errorResponse(413, "body_too_large", "A solicitação excede o limite permitido.");
      return await handler(request, ...args);
    } catch {
      return errorResponse(500, "internal_error", "Não foi possível concluir a solicitação.");
    }
  };
}


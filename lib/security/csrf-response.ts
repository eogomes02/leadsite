import { randomBytes } from "node:crypto";
import { createCsrfToken } from "./guards";

export function createCsrfResponse(request: Request, existingSession: string | null, secret: Uint8Array) {
  const sessionId = existingSession && /^[A-Za-z0-9_-]{20,128}$/.test(existingSession)
    ? existingSession
    : randomBytes(32).toString("base64url");
  const response = Response.json({ token: createCsrfToken(sessionId, secret) }, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  response.headers.append("Set-Cookie", `leadsite-session=${sessionId}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${secure}`);
  return response;
}


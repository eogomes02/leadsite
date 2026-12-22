import type { NextRequest } from "next/server";
import { evaluateRequestSecurity, sessionFromCookie } from "@/lib/security/guards";
import { readAppSecret } from "@/lib/security/secret-file";

export async function proxy(request: NextRequest) {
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
  if (!check.ok) return Response.json({ error: { code: check.code, message: "A solicitação não passou pela validação de segurança." } }, { status: 403 });
}

export const config = { matcher: ["/:path*"] };


import { withGuard } from "@/lib/security/with-guard";
import { readAppSecret } from "@/lib/security/secret-file";
import { sessionFromCookie } from "@/lib/security/guards";
import { createCsrfResponse } from "@/lib/security/csrf-response";

export const GET = withGuard(async (request) => {
  const secret = await readAppSecret();
  return createCsrfResponse(request, sessionFromCookie(request.headers.get("cookie")), secret);
});


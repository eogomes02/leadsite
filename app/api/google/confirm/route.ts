import { createGoogleHandlers } from "@/lib/providers/google/handlers";
import { withGuard } from "@/lib/security/with-guard";
export const POST = withGuard(createGoogleHandlers().confirm);


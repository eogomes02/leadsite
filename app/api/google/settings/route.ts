import { createGoogleHandlers } from "@/lib/providers/google/handlers";
import { withGuard } from "@/lib/security/with-guard";
const handlers = createGoogleHandlers();
export const GET = withGuard(handlers.settings);
export const PUT = withGuard(handlers.updateSettings);


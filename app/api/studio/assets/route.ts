import { withGuard } from "@/lib/security/with-guard";
import { assetsHandler } from "@/lib/site-engineer/assets-handler";
export const POST = withGuard(assetsHandler);


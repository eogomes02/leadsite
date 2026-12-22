import { withGuard } from "@/lib/security/with-guard";
import { exportHandler } from "@/lib/site-engineer/export-handler";
export const POST = withGuard(exportHandler);


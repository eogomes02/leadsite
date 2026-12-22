import { createSuppressionHandlers } from "@/lib/crm/suppression";
import { withGuard } from "@/lib/security/with-guard";

const handlers = createSuppressionHandlers();
export const GET = withGuard(handlers.GET);
export const POST = withGuard(handlers.POST);


import { createLeadCollectionHandlers } from "@/lib/crm/leads-handler";
import { withGuard } from "@/lib/security/with-guard";

const handlers = createLeadCollectionHandlers();

export const GET = withGuard(handlers.GET);
export const POST = withGuard(handlers.POST);


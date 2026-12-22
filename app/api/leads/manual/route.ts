import { createManualLeadHandler } from "@/lib/crm/manual-lead-handler";
import { withGuard } from "@/lib/security/with-guard";

export const POST = withGuard(createManualLeadHandler());


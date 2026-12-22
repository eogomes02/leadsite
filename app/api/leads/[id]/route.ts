import { createLeadDetailGetHandler } from "@/lib/crm/lead-detail-handler";
import { createLeadUpdateHandler } from "@/lib/crm/lead-update-handler";
import { withGuard } from "@/lib/security/with-guard";
import { createLeadDeleteHandler } from "@/lib/crm/lead-delete-handler";
import { createLeadEventHandler } from "@/lib/crm/lead-event-handler";

export const GET = withGuard(createLeadDetailGetHandler());
export const PATCH = withGuard(createLeadUpdateHandler());
export const DELETE = withGuard(createLeadDeleteHandler());
export const POST = withGuard(createLeadEventHandler());


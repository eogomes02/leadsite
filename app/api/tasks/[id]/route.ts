import { createTaskHandlers } from "@/lib/crm/tasks-handler";
import { withGuard } from "@/lib/security/with-guard";

export const PATCH = withGuard(createTaskHandlers().PATCH);


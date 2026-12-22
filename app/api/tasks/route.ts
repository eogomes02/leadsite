import { createTaskHandlers } from "@/lib/crm/tasks-handler";
import { withGuard } from "@/lib/security/with-guard";

const handlers = createTaskHandlers();
export const GET = withGuard(handlers.GET);
export const POST = withGuard(handlers.POST);


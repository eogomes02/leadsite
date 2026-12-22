import { withGuard } from "@/lib/security/with-guard";
import { createPresenceHandler, createPresenceHistoryHandler } from "@/lib/crm/presence-handler";
export const POST = withGuard(createPresenceHandler());

export const GET = withGuard(createPresenceHistoryHandler());


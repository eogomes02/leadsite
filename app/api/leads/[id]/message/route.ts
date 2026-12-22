import { createMessageHandler } from "@/lib/proposals/message-handler";
import { withGuard } from "@/lib/security/with-guard";
export const GET = withGuard(createMessageHandler(false));
export const POST = withGuard(createMessageHandler(true));


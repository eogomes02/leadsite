import { createProposalsHandler } from "@/lib/proposals/proposal-handler";
import { withGuard } from "@/lib/security/with-guard";
const handlers = createProposalsHandler();
export const GET = withGuard(handlers.GET);
export const POST = withGuard(handlers.POST);


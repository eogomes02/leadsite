import { createProposalDetailHandler } from "@/lib/proposals/proposal-handler";
import { withGuard } from "@/lib/security/with-guard";
const handlers = createProposalDetailHandler();
export const GET = withGuard(handlers.GET);
export const PATCH = withGuard(handlers.PATCH);


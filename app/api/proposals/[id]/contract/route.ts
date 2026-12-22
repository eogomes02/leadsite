import { createContractHandler } from "@/lib/proposals/contract-handler";
import { withGuard } from "@/lib/security/with-guard";
export const POST = withGuard(createContractHandler());


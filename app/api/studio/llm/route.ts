import { withGuard } from "@/lib/security/with-guard";
import { llmHandler } from "@/lib/site-engineer/studio-handlers";
export const GET = withGuard(llmHandler);
export const POST = withGuard(llmHandler);


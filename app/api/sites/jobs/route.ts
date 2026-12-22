import { withGuard } from "@/lib/security/with-guard";
import { siteJobHandler } from "@/lib/site-engineer/handlers";
export const POST = withGuard(siteJobHandler);
export const GET = withGuard(siteJobHandler);
export const DELETE = withGuard(siteJobHandler);


import { withGuard } from "@/lib/security/with-guard";
import { studioHandler } from "@/lib/site-engineer/studio-handlers";
export const GET = withGuard(studioHandler);
export const POST = withGuard(studioHandler);


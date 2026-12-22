import { createAnalyzeLeadHandler } from "@/lib/analysis/analyze-lead-handler";
import { withGuard } from "@/lib/security/with-guard";

export const POST = withGuard(createAnalyzeLeadHandler());


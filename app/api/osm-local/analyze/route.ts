import { withGuard } from "@/lib/security/with-guard";
import { createLoadedAnalysisHandler } from "@/lib/analysis/loaded-analysis-handler";
export const POST=withGuard(createLoadedAnalysisHandler());


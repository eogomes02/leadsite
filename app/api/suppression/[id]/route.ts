import { createSuppressionHandlers } from "@/lib/crm/suppression";
import { withGuard } from "@/lib/security/with-guard";

export const DELETE = withGuard(createSuppressionHandlers().DELETE);


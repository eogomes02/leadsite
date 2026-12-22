import { createCsvImportHandler } from "@/lib/crm/csv-import-handler";
import { withGuard } from "@/lib/security/with-guard";

export const POST = withGuard(createCsvImportHandler());


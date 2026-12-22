import { getAppSettings } from "@/lib/db/settings-store";
import { createSearchHandler } from "@/lib/providers/osm/search-handler";
import { OsmProvider } from "@/lib/providers/osm/provider";
import { writeSearchLog } from "@/lib/providers/osm/search-log";
import { withGuard } from "@/lib/security/with-guard";
import { observeProbables } from "@/lib/crm/probable-verification";

export const POST = withGuard(createSearchHandler({
  observeProbables,
  createProvider: (onProgress, onSource) => new OsmProvider({ onProgress, onSource }),
  logSearch: writeSearchLog,
  getNominatimContact: async () => (await getAppSettings()).settings.nominatimContact,
}));


import { getAppSettings, saveAppSettings, appSettingsSchema } from "@/lib/db/settings-store";
import { parseJsonBody } from "@/lib/security/api";
import { withGuard } from "@/lib/security/with-guard";

export const GET = withGuard(async () => Response.json(await getAppSettings(), { headers: { "Cache-Control": "no-store" } }));

export const PUT = withGuard(async (request) => {
  const input = await parseJsonBody(request, appSettingsSchema);
  const settings = await saveAppSettings(input);
  return Response.json({ settings });
});


import { withGuard } from "@/lib/security/with-guard";
import { getDatabase } from "@/lib/db";
export const GET = withGuard(async () => Response.json({ leads: (await getDatabase()).native.prepare("SELECT id, name FROM leads WHERE source != 'google' ORDER BY name LIMIT 1000").all() }, { headers: { "Cache-Control": "no-store" } }));


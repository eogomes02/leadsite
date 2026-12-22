import { getDatabase } from "@/lib/db";
import { withGuard } from "@/lib/security/with-guard";
import { siteCsp } from "@/lib/site-engineer/security";
import { readVersionFile } from "@/lib/site-engineer/storage";
import { getPinHash } from "@/lib/db/settings-store";
import { readAppSecret } from "@/lib/security/secret-file";
import { createPreviewCapability } from "@/lib/security/pin-session";
type Context = { params: Promise<{ versionId: string; file: string[] }> };
export const GET = withGuard(async (_request: Request, context: Context) => {
  const { versionId, file } = await context.params;
  const hasCapability = /^access-\d{10,16}\.[A-Za-z0-9_-]{43}$/.test(file[0] ?? "");
  const path = (hasCapability ? file.slice(1) : file).join("/");
  const bytes = await readVersionFile(await getDatabase(), versionId, path);
  if (!bytes) return new Response("Arquivo não encontrado", { status: 404 });
  const hash = await getPinHash();
  if (hash && !hasCapability) return new Response(null, { status: 307, headers: { Location: `/preview/${versionId}/${createPreviewCapability(versionId, hash, await readAppSecret())}/${path}`, "Cache-Control": "no-store" } });
  const types: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "application/javascript", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png", webp: "image/webp", txt: "text/plain; charset=utf-8", xml: "application/xml" };
  const mapFile = await readVersionFile(await getDatabase(), versionId, "assets/map.js");
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": types[path.split(".").pop()!] ?? "application/octet-stream", "Content-Security-Policy": `${siteCsp(Boolean(mapFile))}; sandbox allow-scripts`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(path.endsWith(".woff2") ? { "Access-Control-Allow-Origin": "*" } : {}) } });
});


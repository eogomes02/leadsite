import { readFile, writeFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { queryCatalog } from "../lib/osm-local/query";
import { getDataDirectory } from "../lib/security/secret-file";
import { resolveWithin } from "../lib/security/path-guard";
import { scoreBusiness } from "../lib/crm/osm-presence";
import { presenceReviewSchema, type PresenceReview } from "../lib/scoring/presence-review";
import { possibleDuplicates } from "../lib/scoring/duplicates";
import { classifyWebsiteSource } from "../lib/analysis/website-classification";
import { parsePhoneNumberFromString } from "libphonenumber-js";
function normalizedBrazilianPhone(value: string | null) { try { const p = parsePhoneNumberFromString(value ?? "", "BR"); return p?.isValid() ? p.number : null; } catch { return null; } }
// Classification comparison only: no import, benchmark, browser, HTTP or external verification.
async function main() {
  const baseline = JSON.parse(await readFile("tests/fixtures/search-source-validation.json", "utf8"));
  const previous = baseline.results.find((r: { place: string }) => r.place === "Copacabana, Rio de Janeiro"); assert.ok(previous);
  const result = await queryCatalog("sudeste", { lat: previous.lat, lon: previous.lon, radiusM: previous.radiusM, categories: previous.categories, limit: 300 });
  assert.equal(result.catalog.database.sha256, baseline.catalog.database.sha256, "O snapshot mudou: não comparar com contagens históricas de outra base.");
  assert.equal(result.totalMatches, previous.allMatches.total); assert.equal(result.items.length, result.totalMatches, "Comparação exige o conjunto completo, não apenas um recorte limitado.");
  const reviews: Record<string, PresenceReview> = {}, file = await resolveWithin(getDataDirectory(), "leadsite.db");
  if (await stat(file).then(() => true, (e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; return false; })) {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const hasReviews = db.prepare("SELECT 1 FROM sqlite_master WHERE name='presence_reviews'").get();
      const keys = result.items.map((b) => b.osmRef), marks = keys.map(() => "?").join(",");
      if (hasReviews) for (const row of db.prepare(`SELECT subject_ref,state,reviewed_at AS reviewedAt,url,origin FROM presence_reviews WHERE subject_ref IN (${marks})`).all(...keys) as ({ subject_ref: string } & PresenceReview)[]) { const { subject_ref, ...review } = row; reviews[subject_ref] = presenceReviewSchema.parse(review); }
      else if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='osm_presence'").get()) for (const row of db.prepare(`SELECT osm_ref,confirmed_at FROM osm_presence WHERE osm_ref IN (${marks})`).all(...keys) as { osm_ref: string; confirmed_at: number }[]) reviews[row.osm_ref] = { state: "own_site", reviewedAt: row.confirmed_at, origin: "legacy", url: null };
    } finally { db.close(); }
  }
  function distribution(items: typeof result.items) {
    const scores = items.map((b) => scoreBusiness(b, reviews[b.osmRef]));
    const tiers = Object.fromEntries(["Quente", "Morno", "Frio", "Não analisado", "Verificar"].map((tier) => [tier, scores.filter((s) => s.tier === tier).length]));
    assert.equal(Object.values(tiers).reduce((a, b) => a + b, 0), items.length);
    return { total: items.length, tiers, withoutManualReview: items.filter((b) => !reviews[b.osmRef] || reviews[b.osmRef]!.state === "unverified").length, estimated: scores.filter((s) => s.estimated).length };
  }
  const flags = possibleDuplicates(result.items), byRef = new Map(result.items.map((b) => [b.osmRef, b]));
  const pairs = Object.entries(flags).flatMap(([left, values]) => values.filter((v) => left.localeCompare(v.osmRef) < 0).map((v) => ({ left, right: v.osmRef, distanceM: v.distanceM, indicators: v.reasons })));
  const knownPairs = previous.allMatches.possiblePairs.map((p: { left: string; right: string }) => {
    const a = byRef.get(p.left), b = byRef.get(p.right); assert.ok(a && b); const flag = flags[a.osmRef]?.find((v) => v.osmRef === b.osmRef); assert.ok(flag);
    const aPhone = normalizedBrazilianPhone(a.phone), bPhone = normalizedBrazilianPhone(b.phone);
    const addressComparable = Boolean(a.street && a.houseNumber && b.street && b.houseNumber);
    const websiteComparable = Boolean(a.website && b.website);
    return { left: a.osmRef, right: b.osmRef, distanceM: flag.distanceM, sameNameNormalized: true, samePhone: aPhone && bPhone ? aPhone === bPhone : null, sameCompleteAddress: addressComparable ? a.street === b.street && a.houseNumber === b.houseNumber : null, sameWebsiteField: websiteComparable ? a.website === b.website : null, indicators: flag.reasons, assessment: flag.reasons.includes("Mesmo telefone informado") ? "Indício reforçado por telefone informado igual; identidade ainda não confirmada" : "Nome e proximidade são indícios; dados incompletos não comprovam identidade", externalVerificationPerformed: false };
  });
  const report = { checkedAt: new Date().toISOString(), policyVersion: 2, scope: { source: "osm-local", region: "sudeste", buildId: result.catalog.buildId, databaseSha256: result.catalog.database.sha256, lat: previous.lat, lon: previous.lon, radiusM: previous.radiusM, categories: previous.categories, totalInRadius: result.totalMatches, normallyLoaded: previous.displayed.total }, before: previous.allMatches, after: distribution(result.items), loadedBefore: previous.displayed, loadedAfter: distribution(result.items.slice(0, 150)), sourceInformation: { neitherWebsiteNorSocialReported: result.items.filter((b) => classifyWebsiteSource(b.website, { instagram: b.instagram, facebook: b.facebook }) === "none").length, websiteMissing: result.items.filter((b) => !b.website).length, socialOnlyReported: result.items.filter((b) => classifyWebsiteSource(b.website, { instagram: b.instagram, facebook: b.facebook }) === "social").length, ownWebsiteReported: result.items.filter((b) => classifyWebsiteSource(b.website, { instagram: b.instagram, facebook: b.facebook }) === "site").length }, possibleDuplicatePairs: pairs, investigationOfSixPreviousPairs: knownPairs, externalVerificationsPerformed: 0, note: "Reuses the exact catalog previously validated; classification comparison only, no HTTP/import/benchmark. Before is the immutable v1 report; after uses policy v2 plus existing manual records read-only. No confirmations invented. No CRM or catalog writes; inferred duplicates are never merged." };
  await writeFile(await resolveWithin(process.cwd(), "tests/fixtures/lead-qualification-report.json"), JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify({ before: report.before.tiers, after: report.after, loadedAfter: report.loadedAfter, reported: report.sourceInformation, suspectedPairs: pairs.length, investigation: knownPairs }, null, 2) + "\n");
}
main().catch((error: unknown) => { process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n"); process.exitCode = 1; });


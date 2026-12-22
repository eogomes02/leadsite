import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
export const osmPresence = sqliteTable("osm_presence", { osmRef: text("osm_ref").primaryKey(), confirmedAt: integer("confirmed_at").notNull() });

export const googleUsage = sqliteTable("google_usage", {
  periodType: text("period_type").notNull(), periodKey: text("period_key").notNull(), requests: integer("requests").notNull().default(0),
}, (table) => [primaryKey({ columns: [table.periodType, table.periodKey] })]);
export const googleConfirmations = sqliteTable("google_confirmations", {
  tokenHash: text("token_hash").primaryKey(), sessionHash: text("session_hash").notNull(), queryHash: text("query_hash").notNull(), revision: text("revision").notNull(),
  monthKey: text("month_key").notNull(), dayKey: text("day_key").notNull(), monthUsed: integer("month_used").notNull(), dayUsed: integer("day_used").notNull(),
  expiresAt: integer("expires_at").notNull(), usedAt: integer("used_at"),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const secrets = sqliteTable("secrets", {
  key: text("key").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const geocodeCache = sqliteTable("geocode_cache", {
  queryHash: text("query_hash").primaryKey(),
  normalizedQuery: text("normalized_query").notNull(),
  resultJson: text("result_json").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const overpassCache = sqliteTable("overpass_cache", {
  queryHash: text("query_hash").primaryKey(),
  resultJson: text("result_json").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const leads = sqliteTable("leads", {
  id: text("id").primaryKey(),
  osmRef: text("osm_ref").unique(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  street: text("street"),
  houseNumber: text("house_number"),
  suburb: text("suburb"),
  city: text("city"),
  postcode: text("postcode"),
  latitude: real("latitude"),
  longitude: real("longitude"),
  phoneE164: text("phone_e164"),
  whatsappE164: text("whatsapp_e164"),
  email: text("email"),
  websiteRaw: text("website_raw"),
  socialJson: text("social_json").notNull().default("{}"),
  openingHours: text("opening_hours"),
  analysisJson: text("analysis_json"),
  need: integer("need"),
  reach: integer("reach"),
  opportunity: integer("opportunity"),
  tier: text("tier"),
  reasonsJson: text("reasons_json").notNull().default("[]"),
  scorePolicyVersion: integer("score_policy_version").notNull().default(2),
  status: text("status").notNull().default("novo"),
  dealValueCents: integer("deal_value_cents").notNull().default(0),
  closedAt: integer("closed_at"),
  mrrCents: integer("mrr_cents").notNull().default(0),
  renewalDate: text("renewal_date"),
  paymentStatus: text("payment_status").notNull().default("em_dia"),
  notes: text("notes").notNull().default(""),
  source: text("source").notNull().default("osm"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (table) => [index("leads_status_idx").on(table.status), index("leads_opportunity_idx").on(table.opportunity)]);

export const leadEvents = sqliteTable("lead_events", {
  id: text("id").primaryKey(),
  leadId: text("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  payloadJson: text("payload_json").notNull().default("{}"),
  createdAt: integer("created_at").notNull(),
}, (table) => [index("lead_events_lead_idx").on(table.leadId, table.createdAt)]);

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  leadId: text("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  dueAt: integer("due_at").notNull(),
  status: text("status").notNull().default("aberta"),
  dedupeKey: text("dedupe_key").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [uniqueIndex("tasks_dedupe_key_idx").on(table.dedupeKey)]);

export const suppression = sqliteTable("suppression", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  valueNormalized: text("value_normalized").notNull(),
  reason: text("reason").notNull().default(""),
  createdAt: integer("created_at").notNull(),
}, (table) => [uniqueIndex("suppression_type_value_idx").on(table.type, table.valueNormalized)]);

export const proposals = sqliteTable("proposals", {
  id: text("id").primaryKey(),
  leadId: text("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  itemsJson: text("items_json").notNull(),
  totalSetupCents: integer("total_setup_cents").notNull(),
  monthlyCents: integer("monthly_cents").notNull(),
  validUntil: text("valid_until").notNull(),
  status: text("status").notNull().default("rascunho"),
  version: integer("version").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const contracts = sqliteTable("contracts", {
  id: text("id").primaryKey(),
  leadId: text("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  proposalId: text("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
  renderedText: text("rendered_text").notNull(),
  status: text("status").notNull().default("rascunho"),
  createdAt: integer("created_at").notNull(),
});

export const sites = sqliteTable("sites", {
  id: text("id").primaryKey(),
  leadId: text("lead_id").references(() => leads.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  style: text("style").notNull(),
  finalUrl: text("final_url"),
  publishedUrl: text("published_url"),
  createdAt: integer("created_at").notNull(),
});

export const siteVersions = sqliteTable("site_versions", {
  id: text("id").primaryKey(),
  siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  parentVersionId: text("parent_version_id"),
  specJson: text("spec_json").notNull(),
  filePath: text("file_path").notNull(),
  qualityReportJson: text("quality_report_json").notNull(),
  createdAt: integer("created_at").notNull(),
}, (table) => [uniqueIndex("site_versions_site_version_idx").on(table.siteId, table.version)]);

export const siteMessages = sqliteTable("site_messages", {
  id: text("id").primaryKey(), siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }), requestId: text("request_id").notNull().unique(), prompt: text("prompt").notNull(), reply: text("reply").notNull().default(""), state: text("state").notNull().default("working"), versionId: text("version_id"), durationMs: integer("duration_ms").notNull().default(0), stagesJson: text("stages_json").notNull().default("[]"), createdAt: integer("created_at").notNull(),
});
export const siteAssets = sqliteTable("site_assets", {
  id: text("id").primaryKey(), siteId: text("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }), kind: text("kind").notNull(), metadataJson: text("metadata_json").notNull(), filePath: text("file_path").notNull(), createdAt: integer("created_at").notNull(),
});

export const presenceReviews = sqliteTable("presence_reviews", {
  subjectRef: text("subject_ref").primaryKey(), state: text("state").notNull(), reviewedAt: integer("reviewed_at").notNull(), url: text("url"), origin: text("origin").notNull(),
});
export const leadScoreHistory = sqliteTable("lead_score_history", {
  leadId: text("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }), policyVersion: integer("policy_version").notNull(), snapshotJson: text("snapshot_json").notNull(), capturedAt: integer("captured_at").notNull(),
}, (t) => [primaryKey({ columns: [t.leadId, t.policyVersion] })]);

export const presenceReviewEvents = sqliteTable("presence_review_events", {
  id: integer("id").primaryKey({ autoIncrement: true }), subjectRef: text("subject_ref").notNull(), reviewJson: text("review_json").notNull(), previousJson: text("previous_json"), createdAt: integer("created_at").notNull(),
  websiteConflict: integer("website_conflict"),
  websiteContext: text("website_context"),
});

export const osmSiteAnalyses = sqliteTable("osm_site_analyses", { osmRef: text("osm_ref").primaryKey(), website: text("website").notNull(), analysisJson: text("analysis_json").notNull(), analyzedAt: integer("analyzed_at").notNull() });
export const probableVerifications = sqliteTable("probable_verifications", { osmRef: text("osm_ref").primaryKey(), selectedAt: integer("selected_at").notNull(), ruleVersion: integer("rule_version").notNull() });


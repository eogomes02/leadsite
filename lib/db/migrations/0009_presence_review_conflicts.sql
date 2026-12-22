-- Keep the context of temporary reviews in their existing audit trail.
-- NULL means old context is unavailable; never infer a negative confirmation from it.
ALTER TABLE presence_review_events ADD COLUMN website_conflict INTEGER CHECK (website_conflict IN (0,1));
ALTER TABLE presence_review_events ADD COLUMN website_context TEXT;


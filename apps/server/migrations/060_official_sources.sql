-- 1.0.50: official public websites an assistant may search when its own sources do not answer (read through
-- officialSourcesOf(); null = off), and how many searches each assistant made each day (UTC), for its daily limit.
-- The count names the assistant without a foreign key: a preview of an assistant not saved yet counts too (under its
-- preview id); the tenant's rows go with the tenant. One row per assistant and day of use.
-- How many of them each conversation made is on its row (official_searches, null = none), counted when a search is
-- taken, so a cancelled or failed answer still counts; deleted with the conversation (retention, erasure).
-- Additive: older versions ignore all three (after a rollback the assistant no longer searches them).
-- No default and no index on the column: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE assistants ADD COLUMN IF NOT EXISTS official_sources jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS official_searches integer;
CREATE TABLE IF NOT EXISTS official_searches (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assistant_id text NOT NULL,
  day          date NOT NULL,
  searches     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, assistant_id, day)
);

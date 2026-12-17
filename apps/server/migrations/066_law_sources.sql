-- 1.0.54: national law texts an assistant may read at answer time (read through lawSourcesOf(); null = off), and
-- how many articles each assistant read each day (UTC), for its daily limit. As 060: the count names the assistant
-- without a foreign key (a preview counts under its own id); the tenant's rows go with the tenant.
-- How many each conversation read is on its row (law_reads, null = none), counted when taken, so a cancelled or failed
-- answer still counts; deleted with the conversation (retention, erasure).
-- Additive: older versions ignore all three (after a rollback the assistant no longer reads law texts).
-- No default and no index on the columns: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE assistants ADD COLUMN IF NOT EXISTS law_sources jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS law_reads integer;
CREATE TABLE IF NOT EXISTS law_reads (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assistant_id text NOT NULL,
  day          date NOT NULL,
  reads        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, assistant_id, day)
);

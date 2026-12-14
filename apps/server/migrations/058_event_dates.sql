-- 1.0.49: the day or days an event takes place, when its document says so (an API field, schema.org Event markup on a
-- page, or the push API), so a search can list and count the events of a period (knowledge/eventDates.ts). Calendar
-- days as YYYY-MM-DD; event_end is null for a one-day event. Additive: older versions ignore the columns; after a
-- rollback, search by period is gone and documents keep their text and other dates.
-- Adding a column without a default rewrites nothing; the lock waits at most 5 s (then nothing changes and the server
-- stops, to be started again). The partial index reads the documents table once (no chunks); on a very large one,
-- create it by hand first with CREATE INDEX CONCURRENTLY under this name.
SET LOCAL lock_timeout = '5s';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS event_start text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS event_end text;
CREATE INDEX IF NOT EXISTS documents_event_start ON documents (tenant_id, event_start) WHERE event_start IS NOT NULL;

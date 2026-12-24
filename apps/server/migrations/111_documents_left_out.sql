-- 1.0.59: documents of a source left out of the answers, for good (what is left out, and by whom: 113).
-- New: documents.left_out (why the document is out now: its own mark, or its folder's). Passages of a document left out
--   carry an empty access list, which no search returns: nothing in chunks changes here, and no search gets another condition.
-- Additive, and complete by itself: an older version runs on this schema and leaves the column empty.
-- The table is locked, for reads too, until this file ends: it is read through for the check and for the index, without
--   the texts, which are in chunks. No other table waits. Its lock is waited for at most 5 s, then nothing changes and the
--   server stops, to be started again.
-- On a very large documents table, add the column by hand first (the ALTER TABLE below, which reads the table once), then create the
--   index by hand first with CREATE INDEX CONCURRENTLY under this name: both are then left as they are.
SET LOCAL lock_timeout = '5s';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS left_out text CHECK (left_out IN ('page', 'folder'));
-- The documents left out of a source: few, and asked for by each sync and by the start of the server.
CREATE INDEX IF NOT EXISTS documents_left_out ON documents (source_id) WHERE left_out IS NOT NULL;

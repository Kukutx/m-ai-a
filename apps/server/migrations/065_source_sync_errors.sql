-- 1.0.52: why the last sync of a knowledge source failed, as a code with its figures (SourceSyncError), so the
-- console says it in the person's language with what to do; last_error keeps the server's own words. Null when the
-- last sync did not fail, or the server could not tell why. Cleared with last_error. last_error_code_for: a hash of
-- the last_error the code was made for: a version that writes last_error alone (1.0.51, during a rolling update or
-- after a rollback) leaves a code that no longer matches, and the code is not shown.
-- Additive: older versions ignore all three (the console then shows the server's words only, as before).
-- No default and no index: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS last_error_code text;
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS last_error_params jsonb;
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS last_error_code_for text;

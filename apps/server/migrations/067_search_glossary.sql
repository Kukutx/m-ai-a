-- 1.0.55: the organization's search glossary (groups of words and phrases that mean the same for the search, read
-- through readGlossary(); null = none). Additive: older versions ignore it (after a rollback the search uses no glossary).
-- No default and no index: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS search_glossary jsonb;

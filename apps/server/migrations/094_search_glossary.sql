-- 1.0.55: the organization's search glossary (groups of words and phrases that mean the same for the search, read
-- through readGlossary(); null = none) and its revision, which a save must name (409 when someone saved meanwhile).
-- Additive: older versions ignore both (after a rollback the search uses no glossary). Safe to run again: a database
-- that ran this change under an earlier file name has the columns already.
-- The glossary has no default and no index; the revision's constant default is stored once, not written to each row
-- (PostgreSQL 11 and later). The lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS search_glossary jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS search_glossary_revision integer NOT NULL DEFAULT 0;

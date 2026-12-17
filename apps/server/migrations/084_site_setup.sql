-- 1.0.55: a new organisation's site on day one. The organisation's own facts (read through organizationFacts(); null =
-- none), whether a source keeps a generated list of its pages (null = no), and each site's sections as last read, for
-- the proposals and the coverage check. Additive: older versions ignore all three; after a rollback the documents made
-- from the facts and the lists stay as documents, no longer made again, and a full read of a crawled source removes its list.
-- No default and no index on the columns: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS organization_facts jsonb;
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS list_document boolean;
CREATE TABLE IF NOT EXISTS site_maps (
  tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  origin    text NOT NULL,
  site      jsonb NOT NULL,
  read_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, origin)
);

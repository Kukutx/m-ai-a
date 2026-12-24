-- 1.0.59: pages and folders of a source left out of the answers, for good.
-- New: left_out_pages (the pages an editor left out, by the document's external id: a mark outlives its document, so a
--   page that goes and comes back stays out, and goes with its source); used_again_pages (what was put back on purpose
--   in a source, so that no later read takes it out again); knowledge_sources.left_out_folders (folders of a
--   website or sitemap source that syncs no longer read) and left_out_hosts (the sites they are of); documents.left_out
--   (why the document is out now: its own mark, or its folder's). Passages of a document left out carry an empty access list, which no search returns: nothing in
--   chunks changes here, and no search gets another condition.
-- Additive: an older version runs on this schema, but it does not know the marks: its syncs give a page left out its
--   access back when its text changes, or when the source's access is saved, and read the folders again. Starting this
--   version again takes them out again (repairLeftOut). Locks waited for at most 5 s, then nothing changes and the server
--   stops, to be started again.
-- On a very large documents table, add its column (the ALTER TABLE documents below, a moment's lock), then create the
--   index by hand first with CREATE INDEX CONCURRENTLY under this name: both are then left as they are.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS left_out_pages (
  source_id   text NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  tenant_id   text NOT NULL,
  title       text NOT NULL,
  url         text,
  -- Its address as pages are compared (pageAddress): the same however it is written.
  address     text,
  -- What the page says (pageFingerprint): the same text at a new address of the source is the same page, moved.
  fingerprint text,
  -- The address it was left out under, when it moved since.
  moved_from  text,
  -- Left out by itself when it was stored: the page at its address was left out already.
  by_address  boolean NOT NULL DEFAULT false,
  -- Whoever left it out may change every source: those that store the page later leave it out too. Handed on with the mark.
  everywhere  boolean NOT NULL DEFAULT false,
  -- When somebody left it out. A mark that follows another one keeps its day.
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  PRIMARY KEY (source_id, external_id)
);
CREATE INDEX IF NOT EXISTS left_out_pages_address ON left_out_pages (tenant_id, md5(lower(address)));
-- Pages somebody used again in a source: no read takes them out again for what was decided before that moment.
CREATE TABLE IF NOT EXISTS used_again_pages (
  source_id   text NOT NULL REFERENCES knowledge_sources(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  tenant_id   text NOT NULL,
  address     text,
  fingerprint text,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (source_id, external_id)
);
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS left_out_folders text[] NOT NULL DEFAULT '{}';
-- The sites the source read when a folder was left out: an address of the folder is known by them once its pages are gone.
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS left_out_hosts text[] NOT NULL DEFAULT '{}';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS left_out text CHECK (left_out IN ('page', 'folder'));
-- The documents left out of a source: few, and asked for by each sync and by the start of the server.
CREATE INDEX IF NOT EXISTS documents_left_out ON documents (source_id) WHERE left_out IS NOT NULL;

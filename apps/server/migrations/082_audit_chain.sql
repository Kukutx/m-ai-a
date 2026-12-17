-- 1.0.55: the audit log shows any change made to it (lib/auditChain.ts). Each organization's entries form a chain: an
-- entry carries its place (chain_seq), the hash of the entry before it (prev_hash) and its own (hash), over every value
-- it stores. audit_chains holds one row per organization: where its chain starts (the anchor, made with its first
-- entry since this version), its newest entry (head: entries are added under this row's lock) and how far retention
-- removed its oldest entries (purged_*, legacy_purged; retention records each removal in the chain too).
-- Entries written before are not changed: the anchor records how many there were, the newest one's id and a digest.
-- Additive: older versions ignore all of it (an entry an older version writes after a rollback stays outside the
-- chain, and the check names it). No default and nothing rewritten; the index holds new entries only.
SET LOCAL lock_timeout = '5s';
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS chain_seq bigint;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash text;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS hash text;
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_chain ON audit_log (tenant_id, chain_seq) WHERE chain_seq IS NOT NULL;
CREATE TABLE IF NOT EXISTS audit_chains (
  tenant_id      text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  started_at     timestamptz NOT NULL,
  legacy_count   bigint NOT NULL,
  legacy_last_id text,
  legacy_digest  text,
  legacy_purged  bigint NOT NULL DEFAULT 0,
  anchor_hash    text NOT NULL,
  head_seq       bigint NOT NULL,
  head_hash      text NOT NULL,
  purged_seq     bigint NOT NULL DEFAULT 0,
  purged_hash    text
);

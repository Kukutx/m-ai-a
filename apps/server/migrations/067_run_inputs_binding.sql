-- 1.0.55: a confirmation or a page tool's result applies to the call it was given for. The run records the question
-- (a row with no data yet) before it asks: the tool's name, a digest of the exact arguments shown, the tool's version
-- and when the question expires. The answer fills that row once, and the run takes it once (taken_at), for that call only.
-- Additive: rows written by older versions keep tool_name null and are never taken by this version; an older version
-- still reads its own rows by (run_id, call_id). The lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE run_inputs ALTER COLUMN data DROP NOT NULL;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS tool_name text;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS args_digest text;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS tool_version text;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS answered_at timestamptz;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS taken_at timestamptz;

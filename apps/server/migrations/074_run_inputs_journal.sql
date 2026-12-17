-- 1.0.55: run_inputs becomes the journal of every call that acts elsewhere (an action, an MCP tool, a page tool), asked
-- or not: one row per call, written before it is asked or sent (kind), marked when the call leaves (started_at, once), and
-- closed with its outcome (done, not_done or unknown). A call its run left open (stopped, or its server lost) is closed by
-- the run's end or the reaper: unknown when it had left, not_done when it had not; none is sent again. Additive: rows of
-- older versions keep these null. The lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS kind text;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS finished_at timestamptz;
ALTER TABLE run_inputs ADD COLUMN IF NOT EXISTS outcome text;

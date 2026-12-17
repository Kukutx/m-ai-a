-- Spike (not for merge): a run that asks the visitor parks instead of waiting in its slot. `parked` holds what the
-- continuation needs that is not stored elsewhere; `parked_at` is set while it waits (the reaper leaves it alone).
SET LOCAL lock_timeout = '5s';
ALTER TABLE runs ADD COLUMN IF NOT EXISTS parked jsonb;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS parked_at timestamptz;
CREATE INDEX IF NOT EXISTS runs_parked ON runs (parked_at) WHERE parked_at IS NOT NULL;

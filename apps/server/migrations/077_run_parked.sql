-- 1.0.55: a run that asks the visitor (to confirm an action, or for a page tool's result) parks: it keeps in `parked`
-- what it needs to go on and frees its place; `parked_at` is set while it waits. The answer, the question's expiry or a
-- stop continues it, also after a restart (runs/parking.ts). `parked` holds the model's conversation, personal data
-- like messages.content: it is cleared when the run goes on, and the trigger below clears it on any run that ends.
-- Additive: an older version never parks, and ends a run parked at its upgrade as interrupted (its reaper).
-- The lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE runs ADD COLUMN IF NOT EXISTS parked jsonb;
ALTER TABLE runs ADD COLUMN IF NOT EXISTS parked_at timestamptz;
CREATE INDEX IF NOT EXISTS runs_parked ON runs (parked_at) WHERE parked_at IS NOT NULL;

CREATE OR REPLACE FUNCTION runs_parked_cleared() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.parked := NULL;
  NEW.parked_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS runs_parked_cleared ON runs;
CREATE TRIGGER runs_parked_cleared BEFORE UPDATE ON runs FOR EACH ROW
  WHEN (NEW.finished_at IS NOT NULL AND (NEW.parked IS NOT NULL OR NEW.parked_at IS NOT NULL))
  EXECUTE FUNCTION runs_parked_cleared();

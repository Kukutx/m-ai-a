-- 1.0.55: a run that asks the visitor (to confirm an action, or for a page tool's result) parks: it keeps here what it
-- needs to go on and frees its place. The answer, the question's expiry or a stop continues it, also after a restart
-- (runs/parking.ts); the row is deleted when it does. `state` holds the model's conversation, personal data like
-- messages.content: the row goes with its run (cascade, so with the conversation and the organization), and the
-- trigger below deletes it when the run ends in any way. One row per run: `call_id` is the question it waits for
-- (its journal row in run_inputs). runs and messages stay as they are (see 058).
-- Additive: an older version never parks, and its reaper ends a run parked at the upgrade as interrupted.
-- The locks of runs (its foreign key, its trigger) are waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS run_parks (
  run_id    text PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  tenant_id text NOT NULL,
  call_id   text NOT NULL,
  state     jsonb NOT NULL,
  parked_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION run_parks_ended() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM run_parks WHERE run_id = NEW.id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS run_parks_ended ON runs;
CREATE TRIGGER run_parks_ended AFTER UPDATE OF finished_at ON runs FOR EACH ROW
  WHEN (NEW.finished_at IS NOT NULL AND OLD.finished_at IS NULL)
  EXECUTE FUNCTION run_parks_ended();

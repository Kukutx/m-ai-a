-- 1.0.56: requests that go to a group by themselves, by topic.
-- New: teams.topics (the subjects an administrator names on a group, none by default); team_settings.choice (who chooses a
--   request's group: 'visitor', as before and for every organization that exists, or 'auto'); handoff_proposals.team_id (the
--   group an offer of a person said the request would go to, taken with "yes"; null: the card asked, or none).
-- Changed: team_events takes one more kind, 'assigned' (the request went to team_id by itself; note: the topic that showed
--   it). The check is replaced by a wider one: every row already there holds.
-- Additive: an older version runs on this schema. After a rollback the visitor chooses again; topics and the setting stay
-- stored and hold once more after the next upgrade. The older version's console shows the 'assigned' lines of a request's
-- history as moves by «—». Locks waited for at most 5 s, then nothing changes and the server stops, to be started again.
SET LOCAL lock_timeout = '5s';
ALTER TABLE teams ADD COLUMN IF NOT EXISTS topics jsonb NOT NULL DEFAULT '[]';
ALTER TABLE team_settings ADD COLUMN IF NOT EXISTS choice text NOT NULL DEFAULT 'visitor' CHECK (choice IN ('visitor', 'auto'));
ALTER TABLE handoff_proposals ADD COLUMN IF NOT EXISTS team_id text;
ALTER TABLE team_events DROP CONSTRAINT IF EXISTS team_events_kind_check;
ALTER TABLE team_events ADD CONSTRAINT team_events_kind_check CHECK (kind IN ('proposed', 'chosen', 'assigned', 'transferred'));
-- The requests each group received in a period (the groups page): the organization's log by time.
CREATE INDEX IF NOT EXISTS team_events_sent ON team_events (tenant_id, created_at) WHERE kind IN ('chosen', 'assigned');

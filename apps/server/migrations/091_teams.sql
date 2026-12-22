-- 1.0.55: groups of people who answer requests (teams: "Offices" or "Groups" in the console), the group of a request,
-- and the log of the groups proposed, chosen and changed. With no group nothing changes: every request is in the general
-- queue, as before.
-- New: the tables teams, team_members, team_settings, team_events, and conversations.team_id (nullable, no default:
-- nothing is rewritten). messages and runs are left as they are.
-- Keys: every link is on (tenant_id, id), so a row can never point to another organization's row. The unique indexes
-- on console_users and conversations (tenant_id, id) have the names migration 073 gives them, and are built only if
-- missing. Building the one on conversations holds writes to conversations (not reads) while it is built, about a
-- second per 500k conversations; each lock is waited for at most 5 s, then nothing changes and the server stops, to be
-- started again.
-- On a large table, create the index by hand first with CREATE INDEX CONCURRENTLY under this name (each of the
-- two on conversations): IF NOT EXISTS then leaves it as it is.
-- Rollback: an older version runs on this schema and ignores it: requests are no longer given a group, the groups and
-- their log stay in their tables and are used again after upgrading once more.
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX IF NOT EXISTS console_users_tenant_key ON console_users (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_tenant_key ON conversations (tenant_id, id);

-- A group: its name, one sentence on what it handles (the assistant proposes a group from it), its hours (null: the
-- organization's operator hours) and the contacts shown when nobody of it can answer (null: the assistant's own).
CREATE TABLE IF NOT EXISTS teams (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  hours       jsonb,
  contacts    jsonb,
  position    integer NOT NULL DEFAULT 0,
  revision    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS teams_tenant_key ON teams (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS teams_name ON teams (tenant_id, lower(name));

-- Who belongs to a group (a person may be in several). Gone with the group or the person.
CREATE TABLE IF NOT EXISTS team_members (
  tenant_id text NOT NULL,
  team_id   text NOT NULL,
  user_id   text NOT NULL,
  PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (tenant_id, team_id) REFERENCES teams (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES console_users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS team_members_user ON team_members (tenant_id, user_id);

-- The word the console uses for groups: 'groups' (the default) or 'offices' (the public-services setup sets it).
CREATE TABLE IF NOT EXISTS team_settings (
  tenant_id  text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  label      text NOT NULL DEFAULT 'groups' CHECK (label IN ('groups', 'offices')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The request's group: null is the general queue. A group deleted puts its requests back there.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS team_id text;
-- When the latest request moved to another group while a person had it: the visitor is told once.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_transferred_at timestamptz;
CREATE OR REPLACE FUNCTION add_key_091(child regclass, key name, statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = child AND conname = key) THEN
    EXECUTE statement;
  END IF;
END $$;
SELECT add_key_091('conversations', 'conversations_team_id_tenant_fkey',
  'ALTER TABLE conversations ADD CONSTRAINT conversations_team_id_tenant_fkey FOREIGN KEY (tenant_id, team_id) REFERENCES teams (tenant_id, id) ON DELETE SET NULL (team_id) NOT VALID');
DROP FUNCTION add_key_091(regclass, name, text);
-- Every row has no group yet: validating reads the table without holding its writes.
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_team_id_tenant_fkey;
CREATE INDEX IF NOT EXISTS conversations_team ON conversations (tenant_id, team_id) WHERE team_id IS NOT NULL;

-- What happened to a request's group, for its history and to count how often the proposal was right: `proposed` (the
-- assistant's proposal on a card, `message_id`), `chosen` (the visitor's choice: team_id, null for the general queue,
-- with the proposal shown then), `transferred` (by a person of the team, from_team_id to team_id, with a note). Names
-- are copied as they were, so a group renamed or deleted later reads as it did. Gone with the conversation.
CREATE TABLE IF NOT EXISTS team_events (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL,
  conversation_id  text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('proposed', 'chosen', 'transferred')),
  team_id          text,
  team_name        text,
  from_team_id     text,
  from_team_name   text,
  proposed_team_id text,
  message_id       text,
  actor_id         text,
  actor_name       text,
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS team_events_conversation ON team_events (tenant_id, conversation_id, created_at);

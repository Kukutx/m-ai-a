-- 1.0.52: how many times an editable admin resource was saved, so an edit made from what someone read before another
-- save is refused (409 `changed`) instead of writing over it. Each save of what the resource's edit route writes adds 1,
-- under the row lock the save already takes. Assistants use their `version`, which every save already raises.
-- Additive: rows there now start at 0; older versions ignore the column. After a rollback their saves leave it as it
-- is, so a form opened before such a save and saved after the next update is not warned about it.
-- A constant default is stored once in the catalogue: nothing is rewritten or scanned, and no index is built. Each table
-- is locked for a moment; the wait for each lock stops after 5 s (then nothing changes and the server stops, to be
-- started again).
SET LOCAL lock_timeout = '5s';
ALTER TABLE knowledge_sources ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE verified_answers ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE actions ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE playbooks ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE saved_replies ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
-- Last: every visitor message reads its widget, so its lock is held for the shortest time, until the commit.
ALTER TABLE widgets ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;

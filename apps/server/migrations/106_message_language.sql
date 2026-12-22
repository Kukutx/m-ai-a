-- 1.0.55: the language an answer is written in (Message.lang), stored with it so that an answer shown again (another
-- page, the history) is read aloud and marked for screen readers in its own language. Null for quotes from the
-- sources, replies by a person and older answers. Additive: older versions ignore the column (after a rollback their
-- answers are stored without it and read in the chat's language).
SET LOCAL lock_timeout = '5s';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS lang text;

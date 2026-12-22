-- 1.0.55: a person who answers requests may say they are away (the Inbox's «Disponibile» switch). Away, they do not
-- count as online: visitors are told that nobody is available when nobody else is, as with their console closed; they
-- still see and answer requests. Null = available (everyone after this migration). On the person's row, so it follows
-- them to every device and goes with them.
-- No default and no index: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057). Rolling back:
-- an older version ignores the column, and away people count as online again while their console is open.
SET LOCAL lock_timeout = '5s';
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS away_since timestamptz;

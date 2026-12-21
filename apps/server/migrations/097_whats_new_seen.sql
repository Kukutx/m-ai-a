-- 1.0.55: the console's update notice. The last version whose notes for customers a person (or an admin key signed in
-- to the console) has read or closed, so the notice shows once per person and version, on any device. Null: none yet.
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS notes_seen_version text;
ALTER TABLE admin_keys ADD COLUMN IF NOT EXISTS notes_seen_version text;

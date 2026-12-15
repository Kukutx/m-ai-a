-- 1.0.50: the console's session in an HttpOnly cookie (CONSOLE_PREVIEW, ADR 0008). A session row now belongs to a person
-- or to an admin key (a key typed into the new console becomes a session: the browser keeps nothing), says how it is
-- carried (bearer in Authorization, or the cookie; fixed at creation) and has a public id the console names its tab's
-- session with (not a credential). Proofs: a request a cookie session confirmed again (a code, the password, the key),
-- bound to the session, the method, the path and a digest of the body, for two minutes and one use.
-- Rolling back: an older server reads and writes the table as before (bearer rows keep a person, the old method values
-- and carrier 'bearer'); cookie sessions carry their own token prefix, which it never looks up, and key sessions drop out
-- of its joins. People in the preview sign in again in the classic console.
-- The table is small (sessions last hours and are purged): the checks scan it once; the lock waits at most 5 s.
SET LOCAL lock_timeout = '5s';
ALTER TABLE console_sessions ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE console_sessions
  ADD COLUMN IF NOT EXISTS key_id    text REFERENCES admin_keys(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS carrier   text NOT NULL DEFAULT 'bearer',
  ADD COLUMN IF NOT EXISTS public_id text;
ALTER TABLE console_sessions DROP CONSTRAINT IF EXISTS console_sessions_method_check;
ALTER TABLE console_sessions ADD CONSTRAINT console_sessions_method_check CHECK (method IN ('sso', 'password', 'key'));
ALTER TABLE console_sessions DROP CONSTRAINT IF EXISTS console_sessions_carrier_check;
ALTER TABLE console_sessions ADD CONSTRAINT console_sessions_carrier_check CHECK (carrier IN ('bearer', 'cookie'));
-- Exactly one owner: a person or a key. A key's session is opened with the key and lives only in the cookie.
ALTER TABLE console_sessions DROP CONSTRAINT IF EXISTS console_sessions_owner_check;
ALTER TABLE console_sessions ADD CONSTRAINT console_sessions_owner_check CHECK (
  num_nonnulls(user_id, key_id) = 1 AND (key_id IS NULL) = (method <> 'key') AND (key_id IS NULL OR carrier = 'cookie'));
CREATE UNIQUE INDEX IF NOT EXISTS console_sessions_public_id ON console_sessions (public_id);
CREATE INDEX IF NOT EXISTS console_sessions_key ON console_sessions (key_id) WHERE key_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS console_session_proofs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash  bytea NOT NULL REFERENCES console_sessions(token_hash) ON DELETE CASCADE,  -- the session that confirmed
  method      text NOT NULL,                                                             -- POST, PUT, PATCH, DELETE
  path        text NOT NULL,                                                             -- as requested, with its query
  body_digest bytea NOT NULL,                                                            -- SHA-256 of the body's canonical JSON
  expires_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS console_session_proofs_session ON console_session_proofs (token_hash);

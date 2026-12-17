-- 1.0.55: an anonymous visitor's subject is a one-way tag of the id their browser keeps (auth/visitorSubject.ts), no
-- longer that id: the id reads the visitor's conversations again, the subject is what exports, webhooks, actions and the
-- console show. The subjects stored before as `anon:<id>` take the same form here:
--   'anon:' || the first 32 hex digits of sha256('m-ai-a anonymous subject:' || tenant_id || ':' || <id>).
-- Data only. Rows already in that form are left as they are, so it is safe to run again. The visitor's browser keeps the
-- id, so they find their conversations again after the upgrade; a server of the previous version on these rows no longer
-- finds the anonymous visitors' earlier conversations (the id cannot be read back from the tag).
-- One statement per table, not batches: the migration is one transaction, whose row locks last until it commits anyway.
SET LOCAL lock_timeout = '5s';

UPDATE conversations
   SET subject_id = 'anon:' || left(encode(sha256(convert_to('m-ai-a anonymous subject:' || tenant_id || ':' || substr(subject_id, 6), 'UTF8')), 'hex'), 32)
 WHERE subject_id LIKE 'anon:%' AND subject_id !~ '^anon:[0-9a-f]{32}$';

UPDATE memories
   SET subject_id = 'anon:' || left(encode(sha256(convert_to('m-ai-a anonymous subject:' || tenant_id || ':' || substr(subject_id, 6), 'UTF8')), 'hex'), 32)
 WHERE subject_id LIKE 'anon:%' AND subject_id !~ '^anon:[0-9a-f]{32}$';

SET LOCAL lock_timeout = DEFAULT;

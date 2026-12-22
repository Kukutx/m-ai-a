-- 1.0.55: what a verified answer was written for, so the console can say it was done: the assistant reply it corrects
-- («Correct this answer») and the question it answers (a knowledge gap's «Write the answer»). The question is kept as a
-- hash of its normalised, masked text (knowledge/answerLinks.ts), never as text: a visitor's words stay only where the
-- team saved them. A link goes with its answer; message_id has no key, so deleting a conversation never waits on it.
-- Additive: older versions ignore the table; a rollback loses only the links. The locks of the referenced tables are
-- waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS verified_answer_links (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  answer_id    text NOT NULL REFERENCES verified_answers(id) ON DELETE CASCADE,
  message_id   text,
  question_key text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verified_answer_links_message_idx ON verified_answer_links (tenant_id, message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS verified_answer_links_question_idx ON verified_answer_links (tenant_id, question_key) WHERE question_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS verified_answer_links_answer_idx ON verified_answer_links (answer_id);

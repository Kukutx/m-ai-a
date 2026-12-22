-- 1.0.56: a finished state never turns back into a waiting or running one (a cancelled quality test run started again,
-- a text already sent marked as not delivered, which could then be sent a second time). The server's own statements say
-- so in their WHERE; this checks it in the database, whatever query writes the row. Final states may still follow each
-- other where two workers race, as they do today: a run whose cancel was asked for that completes anyway, a message the
-- reaper marked failed whose answer arrives. Only updates that name the state are looked at, and rows already there are
-- not: one left in an odd state by an earlier version does not stop this migration and can still be put right.
-- Two answers, by what a server of 1.0.55 does with them (it runs on this schema during an update, and after going back):
--   channel_outbound: the update changes nothing and a warning goes to the database's log, as if its WHERE had not
--     matched. 1.0.55 marks a text failed by its id alone, also when another pass has sent it meanwhile. That is no
--     fault to report, and its sending pass catches no error there: it would stop, the texts that follow left to a
--     later one. 'sent' always wins: it is written over failed and cancelled, for a text the provider took.
--   Every other table: the update is refused with an error. The only such update of 1.0.55, a quality test run cancelled
--     as it starts, ends there with a line in the log: the run stays cancelled and no question is asked.
-- States left out: knowledge_sources (syncs again), tenants (resumes), support_grants (each change holds its row locked
-- and checks its state first).
-- Locks: SHARE ROW EXCLUSIVE on each table, one after the other: reads go on, writes wait until the commit; each lock is
-- waited for at most 5 s. In the order the server writes them as it answers and works, so such a transaction still
-- running finishes instead of crossing this. A deletion by cascade (an organization, a widget, an assistant) takes them in
-- another order: the two may cross, and the database ends one of them (40P01), rolled back whole; when it is this
-- migration, the next start applies it. No table is read or rewritten, no column added.
-- Safe to run twice: functions and triggers are replaced (dropped and created: OR REPLACE for a trigger needs
-- PostgreSQL 14; dropping one that is there makes reads wait too, one that is not there does not). Rollback: they stay, and an older version runs with them.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION refuse_state_going_back() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, COLUMN = TG_ARGV[0], CONSTRAINT = TG_NAME,
    MESSAGE = format('%s %s: %s %s is final and cannot become %s', TG_TABLE_NAME, to_jsonb(OLD) ->> 'id', TG_ARGV[0],
      to_jsonb(OLD) ->> TG_ARGV[0], to_jsonb(NEW) ->> TG_ARGV[0]);
END $$;

CREATE OR REPLACE FUNCTION keep_final_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE WARNING USING MESSAGE = format('%s %s: %s %s is final and stays, not changed to %s', TG_TABLE_NAME, to_jsonb(OLD) ->> 'id', TG_ARGV[0],
    to_jsonb(OLD) ->> TG_ARGV[0], to_jsonb(NEW) ->> TG_ARGV[0]);
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS messages_status_final ON messages;
CREATE TRIGGER messages_status_final BEFORE UPDATE OF status ON messages FOR EACH ROW
  WHEN (OLD.status IN ('complete', 'failed', 'cancelled') AND NEW.status NOT IN ('complete', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
DROP TRIGGER IF EXISTS runs_status_final ON runs;
CREATE TRIGGER runs_status_final BEFORE UPDATE OF status ON runs FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed', 'cancelled') AND NEW.status NOT IN ('completed', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
DROP TRIGGER IF EXISTS channel_inbound_state_final ON channel_inbound;
CREATE TRIGGER channel_inbound_state_final BEFORE UPDATE OF state ON channel_inbound FOR EACH ROW
  WHEN (OLD.state IN ('asked', 'posted', 'late', 'told', 'paused', 'dropped') AND NEW.state NOT IN ('asked', 'posted', 'late', 'told', 'paused', 'dropped'))
  EXECUTE FUNCTION refuse_state_going_back('state');
-- A text not delivered (failed) can be sent again by hand, so failed is not final here.
DROP TRIGGER IF EXISTS channel_outbound_state_final ON channel_outbound;
CREATE TRIGGER channel_outbound_state_final BEFORE UPDATE OF state ON channel_outbound FOR EACH ROW
  WHEN (OLD.state IN ('sent', 'cancelled') AND NEW.state NOT IN ('sent', 'cancelled'))
  EXECUTE FUNCTION keep_final_state('state');
DROP TRIGGER IF EXISTS eval_runs_status_final ON eval_runs;
CREATE TRIGGER eval_runs_status_final BEFORE UPDATE OF status ON eval_runs FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed', 'cancelled') AND NEW.status NOT IN ('completed', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
DROP TRIGGER IF EXISTS topic_reports_status_final ON topic_reports;
CREATE TRIGGER topic_reports_status_final BEFORE UPDATE OF status ON topic_reports FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed') AND NEW.status NOT IN ('completed', 'failed'))
  EXECUTE FUNCTION refuse_state_going_back('status');
DROP TRIGGER IF EXISTS jobs_status_final ON jobs;
CREATE TRIGGER jobs_status_final BEFORE UPDATE OF status ON jobs FOR EACH ROW
  WHEN (OLD.status IN ('succeeded', 'failed') AND NEW.status NOT IN ('succeeded', 'failed'))
  EXECUTE FUNCTION refuse_state_going_back('status');

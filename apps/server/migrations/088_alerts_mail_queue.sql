-- 1.0.55: nothing fails in silence. New tables only, empty: nothing existing changes. Their foreign keys lock tenants
-- and console users briefly (against writes, not reads); the lock is waited for at most 5 s (then nothing changes and
-- the server stops, to be started again). Rolling back leaves the tables unused: e-mails are sent once again, as
-- before, and no alert is raised.
SET LOCAL lock_timeout = '5s';

-- E-mails waiting to be sent or tried again (lib/mail.ts). `message` is the subject and text, encrypted with the
-- server's key (they may hold a set-password link); it is cleared when the e-mail is given up, and a sent e-mail's
-- row is deleted. Given-up rows keep the kind, the address and the reason for 30 days.
CREATE TABLE IF NOT EXISTS mail_outbox (
  id          text PRIMARY KEY,
  -- The organization it is for (null: the installation's own, or written by a caller that does not say).
  tenant_id   text REFERENCES tenants(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  recipient   text NOT NULL,
  message     text,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'failed', 'expired')),
  attempts    integer NOT NULL DEFAULT 0,
  next_at     timestamptz NOT NULL DEFAULT now(),
  -- Past this it is not sent: a link that has run out, a notice nobody needs any more.
  deliver_by  timestamptz NOT NULL,
  locked_at   timestamptz,
  last_error  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz
);
CREATE INDEX IF NOT EXISTS mail_outbox_due ON mail_outbox (next_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS mail_outbox_ended ON mail_outbox (ended_at) WHERE status IN ('failed', 'expired');

-- Alerts (alerts/): a condition that holds is raised, a person may mark it seen (no more reminders), and it is
-- resolved when the condition is gone. tenant_id null: the installation's own (the job queue, e-mail, the server
-- being down), for whoever runs the server.
CREATE TABLE IF NOT EXISTS alerts (
  id              text PRIMARY KEY,
  tenant_id       text REFERENCES tenants(id) ON DELETE CASCADE,
  code            text NOT NULL,
  -- What it is about within its code (a source's id; '' for the whole organization): one open alert per
  -- organization, code and subject.
  subject         text NOT NULL DEFAULT '',
  severity        text NOT NULL CHECK (severity IN ('warning', 'critical')),
  -- Figures and names for the message (never what visitors wrote), and what it points at in the console.
  params          jsonb NOT NULL DEFAULT '{}',
  target          jsonb,
  raised_at       timestamptz NOT NULL DEFAULT now(),
  -- The last check that found it still holding.
  held_at         timestamptz NOT NULL DEFAULT now(),
  seen_at         timestamptz,
  seen_by         text,
  resolved_at     timestamptz,
  -- The notices: the first (e-mail and the alert.opened webhook), reminders (after 6 h, 12 h, then every 24 h until
  -- seen or resolved), and one when it is resolved (alert.resolved).
  notified_at     timestamptz,
  reminders       integer NOT NULL DEFAULT 0,
  next_reminder_at timestamptz,
  resolved_notified_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS alerts_one_open ON alerts (coalesce(tenant_id, ''), code, subject) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS alerts_by_tenant ON alerts (tenant_id, raised_at DESC);

-- Per organization: alert e-mails (on unless turned off; they go only where the server can send e-mail) and the
-- weekly summary by e-mail (off unless turned on). No row: the defaults.
CREATE TABLE IF NOT EXISTS alert_settings (
  tenant_id       text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  email           boolean NOT NULL DEFAULT true,
  weekly_summary  boolean NOT NULL DEFAULT false,
  weekly_sent_at  timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Per person (owners and admins get them): their own choice. No row: both on.
CREATE TABLE IF NOT EXISTS alert_person_settings (
  user_id         text PRIMARY KEY REFERENCES console_users(id) ON DELETE CASCADE,
  alerts          boolean NOT NULL DEFAULT true,
  weekly_summary  boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- When the server answered (E8): one row per stretch with a ready instance, extended by every instance each minute.
-- A gap between two rows is time nobody answered.
CREATE TABLE IF NOT EXISTS uptime_spans (
  id          bigserial PRIMARY KEY,
  started_at  timestamptz NOT NULL,
  last_at     timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS uptime_spans_last ON uptime_spans (last_at);

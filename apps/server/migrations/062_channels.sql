-- 1.0.52: channels beyond the widget. A widget of kind 'channel' answers on a messaging service (Telegram, WhatsApp)
-- through an adapter (apps/server/src/channels). Its on/off switch is the widget's pause (046): a channel widget is
-- created paused. Additive: older versions ignore the new column and tables, and see a channel widget as a widget with
-- no allowed site (which no page can use); after a rollback the providers' calls get 404 and nothing is sent.
-- The new column has a constant default (no rewrite) and its check reads the widgets once; the lock is waited for at
-- most 5 s (then nothing changes and the server stops, to be started again).
SET LOCAL lock_timeout = '5s';
ALTER TABLE widgets ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'website';
ALTER TABLE widgets DROP CONSTRAINT IF EXISTS widgets_kind_check;
ALTER TABLE widgets ADD CONSTRAINT widgets_kind_check CHECK (kind IN ('website', 'channel'));

-- One connection per channel widget: the adapter, its settings and its secrets (encrypted with SECRET_KEY as one JSON
-- object; rotated by rotate-secrets), and what the console shows about it.
CREATE TABLE IF NOT EXISTS channel_connections (
  widget_id     text PRIMARY KEY REFERENCES widgets(id) ON DELETE CASCADE,
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider      text NOT NULL,
  settings      jsonb NOT NULL DEFAULT '{}',
  secrets_enc   text,
  last_in_at    timestamptz,
  last_out_at   timestamptz,
  last_error    text,
  last_error_at timestamptz,
  -- What this server last set at the provider (Telegram's webhook): a SHA-256 fingerprint of the values the provider
  -- calls and is called with (token, webhook secret, API address, this server's webhook address), never the values.
  -- The readiness check compares it with the saved connection's; null: nothing set yet.
  registered    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS channel_connections_tenant ON channel_connections (tenant_id);

-- One person on one channel widget: the only place that holds their address at the provider (a phone number, a chat
-- id). Their conversations' subject is 'channel:<id>', so webhooks, exports and actions never carry the address.
CREATE TABLE IF NOT EXISTS channel_threads (
  id                      text PRIMARY KEY,
  tenant_id               text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  widget_id               text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  address                 text NOT NULL,
  display_name            text,
  -- The language of the person's app, when the provider says it (Telegram): as a browser's language on a website.
  locale                  text,
  -- The current conversation; a new one starts after 24 hours of silence (unless a request for a person is open).
  conversation_id         text REFERENCES conversations(id) ON DELETE SET NULL,
  -- The person's last message, by the provider's time: the reply window counts from it.
  last_in_at              timestamptz,
  -- The conversation whose first text carried the AI notice, and the kinds of message already said to be unread in it.
  noticed_conversation_id text,
  told_kinds              text[] NOT NULL DEFAULT '{}',
  -- A person handled the conversation or a request waited (so its end is told), and the last conversation message
  -- turned into outgoing texts.
  handoff_open            boolean NOT NULL DEFAULT false,
  out_cursor_at           timestamptz,
  out_cursor_id           text,
  -- The first refusal (the server busy) of the question waiting now.
  ask_refused_since       timestamptz,
  -- The person asked to receive nothing more, or the provider said they blocked the channel; cleared when they write.
  opted_out_at            timestamptz,
  -- The privacy notice this person acknowledged, and when: a new conversation starts with it, as a browser that keeps
  -- the acknowledgement sends it before the first question (until the notice changes or the widget asks again).
  ack_version             text,
  ack_at                  timestamptz,
  -- One worker at a time per thread, across server processes.
  lease_until             timestamptz,
  lease_token             text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (widget_id, address)
);
CREATE INDEX IF NOT EXISTS channel_threads_conversation ON channel_threads (conversation_id);
CREATE INDEX IF NOT EXISTS channel_threads_address ON channel_threads (tenant_id, address);
CREATE INDEX IF NOT EXISTS channel_threads_updated ON channel_threads (updated_at);

-- Every incoming message, stored before the provider gets its answer. Unique by the provider's message id (Telegram's
-- update_id, WhatsApp's message id), so a call the provider repeats is dropped; the row stays 8 days (longer than
-- providers repeat calls). Its text is cleared once it is in the conversation.
CREATE TABLE IF NOT EXISTS channel_inbound (
  id                  text PRIMARY KEY,
  tenant_id           text NOT NULL,
  widget_id           text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  thread_id           text NOT NULL REFERENCES channel_threads(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  kind                text NOT NULL,
  text                text,
  sent_at             timestamptz NOT NULL,
  -- waiting, held (until the privacy notice is acknowledged), asked (a question), posted (to a person handling the
  -- chat), late (after its window: stored, not answered), told (answered with a line of its own), paused (the channel
  -- was off), dropped.
  state               text NOT NULL DEFAULT 'waiting',
  run_id              text,
  message_id          text,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (widget_id, provider_message_id)
);
CREATE INDEX IF NOT EXISTS channel_inbound_waiting ON channel_inbound (thread_id, created_at) WHERE state IN ('waiting', 'held');
CREATE INDEX IF NOT EXISTS channel_inbound_created ON channel_inbound (created_at);

-- Every outgoing text, in order within its thread (seq). `source` names what produced it, once per thread, so two
-- workers or a repeated pass never queue the same text twice. Kept texts wait for the person to write again
-- (CHANNEL_KEPT_DAYS, then failed with error 'expired'), unless a person of the team withdraws them (cancelled).
CREATE TABLE IF NOT EXISTS channel_outbound (
  id                  text PRIMARY KEY,
  seq                 bigserial,
  tenant_id           text NOT NULL,
  widget_id           text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  thread_id           text NOT NULL REFERENCES channel_threads(id) ON DELETE CASCADE,
  conversation_id     text REFERENCES conversations(id) ON DELETE CASCADE,
  source              text NOT NULL,
  kind                text NOT NULL,
  text                text NOT NULL,
  -- Options sent with the text: [{id, label, action}] (buttons, or numbered lines on a channel without them).
  choices             jsonb,
  state               text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'sent', 'failed', 'kept', 'cancelled')),
  attempts            integer NOT NULL DEFAULT 0,
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  error               text,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at             timestamptz,
  UNIQUE (thread_id, source)
);
CREATE INDEX IF NOT EXISTS channel_outbound_thread ON channel_outbound (thread_id, seq) WHERE state IN ('waiting', 'kept');
CREATE INDEX IF NOT EXISTS channel_outbound_conversation ON channel_outbound (conversation_id, seq);
CREATE INDEX IF NOT EXISTS channel_outbound_sent ON channel_outbound (widget_id, sent_at) WHERE state = 'sent';

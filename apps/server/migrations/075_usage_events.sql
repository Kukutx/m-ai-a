SET LOCAL lock_timeout = '5s';

-- 1.0.55: one metering ledger. Every consumption is one append-only row of usage_events: whose (tenant, assistant,
-- widget, run), what consumed it (source), the unit and the quantity, and on which deployment. Numbers and ids only:
-- no text, no conversation, no visitor. Model calls write input, output, cache_read and cache_write apart; searches of
-- official websites and readings of law texts write `search`; embeddings `embed` (tokens); the reranker `rerank`
-- (documents ranked). The usage ledger (052) becomes its rollup per tenant, widget and UTC day, kept in the same
-- statement as each insert; the runs table no longer feeds its tokens, only its count of answers. model_usage (048) is
-- carried into the events and dropped. Prices are not stored: they are applied when the figures are read.
-- Not additive: after a rollback the ledger no longer counts the tokens of new answers (the runs triggers no longer
-- do). A rollback is not supported; the ledger's figures up to this version are carried across below.

CREATE TABLE IF NOT EXISTS usage_events (
  -- Made by the writer: a write tried again after a failure whose outcome is not known adds nothing twice.
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- No foreign keys below: a deleted assistant's, widget's or conversation's use stays in its tenant's figures.
  assistant_id  text,
  widget_id     text,
  -- Emptied when the run goes with its conversation (erased, or past the retention period): the figures stay, with
  -- nothing that leads back to the conversation or its visitor.
  run_id        text,
  -- What consumed it: answer, helper, official_search, law_read, retrieval, ingest, topic_report, reply_draft, eval,
  -- preview, mcp, handoff_summary, suggestion_check, other (open list: a new source needs no migration).
  source        text NOT NULL,
  unit          text NOT NULL CHECK (unit IN ('input', 'output', 'cache_read', 'cache_write', 'search', 'embed', 'rerank')),
  quantity      bigint NOT NULL CHECK (quantity > 0),
  -- The model connection, embedding model, reranker or search service that served it (null: not known, older figures).
  deployment_id text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_events_tenant_time ON usage_events (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS usage_events_run ON usage_events (run_id) WHERE run_id IS NOT NULL;

-- Append-only: a row is never changed, but for its run id emptied (below). Rows go only with their tenant or with the
-- retention period (lib/retention.ts), which removes the ledger's days at the same time.
CREATE OR REPLACE FUNCTION usage_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.run_id IS NOT NULL AND NEW.run_id IS NULL
     AND (NEW.id, NEW.tenant_id, NEW.assistant_id, NEW.widget_id, NEW.source, NEW.unit, NEW.quantity, NEW.deployment_id, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.assistant_id, OLD.widget_id, OLD.source, OLD.unit, OLD.quantity, OLD.deployment_id, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'usage_events is append-only';
END
$$;
DROP TRIGGER IF EXISTS usage_events_no_update ON usage_events;
CREATE TRIGGER usage_events_no_update BEFORE UPDATE ON usage_events
  FOR EACH ROW EXECUTE FUNCTION usage_events_append_only();

-- The ledger's new units. Rows of use that belongs to no widget (model calls outside answers, ingestion) have widget ''.
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS cache_read_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS cache_write_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS searches bigint NOT NULL DEFAULT 0;
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS embed_tokens bigint NOT NULL DEFAULT 0;
ALTER TABLE usage_ledger ADD COLUMN IF NOT EXISTS reranks bigint NOT NULL DEFAULT 0;

-- As 048 made it, for this file run once more after it was dropped (below): then empty, and nothing is carried.
CREATE TABLE IF NOT EXISTS model_usage (
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  hour          timestamptz NOT NULL,
  deployment_id text NOT NULL,
  input_tokens  bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, hour, deployment_id)
);

-- Nothing writes runs, the ledger or model_usage while the figures are carried across.
LOCK TABLE runs, usage_ledger, model_usage IN SHARE ROW EXCLUSIVE MODE;

-- The figures are carried once: not again when this file runs on a database whose events exist already.
CREATE TEMP TABLE usage_carry_once ON COMMIT DROP AS SELECT NOT EXISTS (SELECT 1 FROM usage_events) AS first;

-- 1. Runs still stored, on days the ledger still holds (a run kept past the retention period, its conversation still
--    open, does not bring back a day the ledger has dropped): the answer's own tokens on the deployment that answered,
--    each helper call's on its own (timings.helpers), at the time the run started (the ledger's day). Cache tokens were
--    counted as input until now. Helper calls are carried up to the run's own figure, never beyond it.
CREATE TEMP TABLE usage_carry ON COMMIT DROP AS
SELECT r.id AS run_id, r.tenant_id, r.widget_id, cv.assistant_id, r.deployment_id, r.created_at,
  greatest(coalesce(r.input_tokens, 0), 0)::bigint AS inp, greatest(coalesce(r.output_tokens, 0), 0)::bigint AS outp,
  CASE WHEN jsonb_typeof(r.timings->'helpers') = 'array' THEN r.timings->'helpers' ELSE '[]'::jsonb END AS helpers
FROM runs r
LEFT JOIN conversations cv ON cv.id = r.conversation_id
WHERE (SELECT first FROM usage_carry_once)
  AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = r.tenant_id)
  AND EXISTS (SELECT 1 FROM usage_ledger l WHERE l.tenant_id = r.tenant_id AND l.widget_id = r.widget_id AND l.day = (r.created_at AT TIME ZONE 'UTC')::date);

INSERT INTO usage_events (tenant_id, assistant_id, widget_id, run_id, source, unit, quantity, deployment_id, created_at)
SELECT c.tenant_id, c.assistant_id, c.widget_id, c.run_id, 'helper', x.unit, x.q, x.deployment, c.created_at
FROM usage_carry c,
  LATERAL (
    SELECT u.unit, h.e->>'deployment' AS deployment,
      least(u.q, greatest(u.total - (sum(u.q) OVER (PARTITION BY u.unit ORDER BY h.n) - u.q), 0)) AS q
    FROM jsonb_array_elements(c.helpers) WITH ORDINALITY h(e, n),
      LATERAL (VALUES ('input', greatest(coalesce((h.e->>'inputTokens')::bigint, 0), 0), c.inp),
                      ('output', greatest(coalesce((h.e->>'outputTokens')::bigint, 0), 0), c.outp)) u(unit, q, total)
  ) x
WHERE x.q > 0;

INSERT INTO usage_events (tenant_id, assistant_id, widget_id, run_id, source, unit, quantity, deployment_id, created_at)
SELECT c.tenant_id, c.assistant_id, c.widget_id, c.run_id, 'answer', u.unit, u.q, c.deployment_id, c.created_at
FROM usage_carry c,
  LATERAL (SELECT coalesce(sum(greatest(coalesce((h->>'inputTokens')::bigint, 0), 0)), 0) AS hin,
                  coalesce(sum(greatest(coalesce((h->>'outputTokens')::bigint, 0), 0)), 0) AS hout
           FROM jsonb_array_elements(c.helpers) h) hs,
  LATERAL (VALUES ('input', c.inp - hs.hin), ('output', c.outp - hs.hout)) u(unit, q)
WHERE u.q > 0;

-- 2. What the ledger counted beyond the runs still stored (conversations deleted since): one event per widget, day and
--    unit, at the start of that UTC day, with no run, assistant or deployment.
INSERT INTO usage_events (tenant_id, widget_id, source, unit, quantity, created_at)
SELECT l.tenant_id, nullif(l.widget_id, ''), 'answer', u.unit, u.q, (l.day::timestamp AT TIME ZONE 'UTC')
FROM usage_ledger l
LEFT JOIN (
  SELECT tenant_id, coalesce(widget_id, '') AS widget_id, (created_at AT TIME ZONE 'UTC')::date AS day,
    coalesce(sum(quantity) FILTER (WHERE unit = 'input'), 0) AS inp, coalesce(sum(quantity) FILTER (WHERE unit = 'output'), 0) AS outp
  FROM usage_events
  GROUP BY 1, 2, 3
) s ON s.tenant_id = l.tenant_id AND s.widget_id = l.widget_id AND s.day = l.day,
  LATERAL (VALUES ('input', l.input_tokens - coalesce(s.inp, 0)), ('output', l.output_tokens - coalesce(s.outp, 0))) u(unit, q)
WHERE (SELECT first FROM usage_carry_once) AND u.q > 0;

-- 3. Model calls outside answers (048), per hour and deployment; which kind of call made them was not kept.
INSERT INTO usage_events (tenant_id, source, unit, quantity, deployment_id, created_at)
SELECT m.tenant_id, 'other', u.unit, u.q, m.deployment_id, m.hour
FROM model_usage m, LATERAL (VALUES ('input', m.input_tokens), ('output', m.output_tokens)) u(unit, q)
WHERE (SELECT first FROM usage_carry_once) AND u.q > 0 AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = m.tenant_id);

-- 4. The ledger's tokens become the sum of the events (its answer counts stay).
UPDATE usage_ledger SET input_tokens = 0, output_tokens = 0 WHERE (SELECT first FROM usage_carry_once);
INSERT INTO usage_ledger AS u (tenant_id, widget_id, day, input_tokens, output_tokens)
SELECT tenant_id, coalesce(widget_id, ''), (created_at AT TIME ZONE 'UTC')::date,
  coalesce(sum(quantity) FILTER (WHERE unit = 'input'), 0), coalesce(sum(quantity) FILTER (WHERE unit = 'output'), 0)
FROM usage_events
WHERE (SELECT first FROM usage_carry_once)
GROUP BY 1, 2, 3
ON CONFLICT (tenant_id, widget_id, day) DO UPDATE SET input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens;

-- Its figures are events now; nothing reads or writes it.
DROP TABLE model_usage;

-- From now on: every insert of events adds them to the ledger in the same statement, in a fixed order of rows (no
-- deadlock between two writers).
CREATE OR REPLACE FUNCTION usage_events_rollup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO usage_ledger AS u (tenant_id, widget_id, day, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, searches, embed_tokens, reranks)
  SELECT tenant_id, coalesce(widget_id, ''), (created_at AT TIME ZONE 'UTC')::date,
    coalesce(sum(quantity) FILTER (WHERE unit = 'input'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'output'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'cache_read'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'cache_write'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'search'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'embed'), 0),
    coalesce(sum(quantity) FILTER (WHERE unit = 'rerank'), 0)
  FROM usage_new_events
  GROUP BY 1, 2, 3
  ORDER BY 1, 2, 3
  ON CONFLICT (tenant_id, widget_id, day) DO UPDATE
    SET input_tokens = u.input_tokens + EXCLUDED.input_tokens,
        output_tokens = u.output_tokens + EXCLUDED.output_tokens,
        cache_read_tokens = u.cache_read_tokens + EXCLUDED.cache_read_tokens,
        cache_write_tokens = u.cache_write_tokens + EXCLUDED.cache_write_tokens,
        searches = u.searches + EXCLUDED.searches,
        embed_tokens = u.embed_tokens + EXCLUDED.embed_tokens,
        reranks = u.reranks + EXCLUDED.reranks;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS usage_events_rollup ON usage_events;
CREATE TRIGGER usage_events_rollup AFTER INSERT ON usage_events
  REFERENCING NEW TABLE AS usage_new_events
  FOR EACH STATEMENT EXECUTE FUNCTION usage_events_rollup();

-- A new run still adds one answer to its day; its tokens arrive as events.
CREATE OR REPLACE FUNCTION usage_ledger_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO usage_ledger AS u (tenant_id, widget_id, day, runs)
  VALUES (NEW.tenant_id, NEW.widget_id, (NEW.created_at AT TIME ZONE 'UTC')::date, 1)
  ON CONFLICT (tenant_id, widget_id, day) DO UPDATE SET runs = u.runs + 1;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS runs_usage_ledger_update ON runs;

-- A run that goes (its conversation erased, the retention period, its tenant) leaves its events without its id: the
-- figures stay, nothing in them leads back to the conversation or its visitor.
CREATE OR REPLACE FUNCTION usage_events_forget_runs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE usage_events e SET run_id = NULL FROM usage_gone_runs g WHERE e.run_id = g.id;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS runs_usage_events_forget ON runs;
CREATE TRIGGER runs_usage_events_forget AFTER DELETE ON runs
  REFERENCING OLD TABLE AS usage_gone_runs
  FOR EACH STATEMENT EXECUTE FUNCTION usage_events_forget_runs();

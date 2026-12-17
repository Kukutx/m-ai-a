-- 1.0.55: quality tests.
-- eval_cases.expected_tools: tools the answer must call (`read_law_article`, `read_source_page`…); [] = not checked.
-- eval_cases.revision, eval_suites.revision: how many times the case or suite was saved, so a save made from what
-- someone read before another save is refused (409 `changed`, as 064) instead of writing over it.
-- eval_suites.schedule: `weekly` runs the suite by itself every 7 days with the knowledge check; null = only when
-- started (every suite before this one). eval_suites.model_check: the knowledge check asks a model whether two copies
-- of a section disagree (uses model tokens); off unless set.
-- eval_runs.trigger: `manual` or `schedule`. eval_runs.repeat: each case was asked twice and the answers compared.
-- eval_runs.knowledge_check and knowledge: the knowledge check was asked for, and its report (null until made).
-- eval_results.tools: the tools the test offered and the calls the answer made; eval_results.sources: the documents
-- of the passages the answer was given or found; eval_results.guardrail_detail: what the guardrail matched. All three
-- null on results before this version.
-- Additive: older versions ignore every column (after a rollback, scheduled runs stop and new fields are not saved).
-- Constant defaults are stored once in the catalogue: nothing is rewritten and no index is built; the two CHECKs read
-- eval_suites and eval_runs once (a few rows per suite). Each table is locked for a moment; the wait for each lock
-- stops after 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE eval_cases ADD COLUMN IF NOT EXISTS expected_tools jsonb NOT NULL DEFAULT '[]';
ALTER TABLE eval_cases ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE eval_suites ADD COLUMN IF NOT EXISTS schedule text CHECK (schedule IN ('weekly'));
ALTER TABLE eval_suites ADD COLUMN IF NOT EXISTS model_check boolean NOT NULL DEFAULT false;
ALTER TABLE eval_suites ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS trigger text NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual', 'schedule'));
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS repeat boolean NOT NULL DEFAULT false;
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS knowledge_check boolean NOT NULL DEFAULT false;
ALTER TABLE eval_runs ADD COLUMN IF NOT EXISTS knowledge jsonb;
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS tools jsonb;
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS sources jsonb;
ALTER TABLE eval_results ADD COLUMN IF NOT EXISTS guardrail_detail text;

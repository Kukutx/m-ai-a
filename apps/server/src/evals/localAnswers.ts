/**
 * Answers questions with this build's own engine against a server's database, as the preview does, but without its
 * HTTP route: so a change can be measured on a site's real data before it is deployed. Every answer runs in a
 * read-only transaction, so nothing is written whatever the code does; the models are the server's and its tenants'
 * console connections, read as the server reads them (their keys stay in this process).
 */
import type { Logger } from "pino";
import type { Config } from "../config.js";
import { createSql, type Sql } from "../db/pool.js";
import { getAssistant } from "../db/store.js";
import { deriveKey, keyring } from "../lib/crypto.js";
import { ConnectionSync } from "../models/connections.js";
import { loadModelsFile, ModelRegistry } from "../models/registry.js";
import { answerOnce } from "../runs/answer.js";
import type { TextTurn } from "../models/types.js";

export interface LocalAnswer {
  answer: string;
  citations: { url: string | null }[];
  usage: { inputTokens: number; outputTokens: number };
}

export async function localAnswerer(cfg: Config, log: Logger) {
  const sql = createSql(cfg.DATABASE_URL, 2);
  const models = new ModelRegistry(loadModelsFile(cfg), {
    circuit: { failures: cfg.MODEL_CIRCUIT_FAILURES, cooldownMs: cfg.MODEL_CIRCUIT_COOLDOWN_MS },
    minSimilarity: cfg.RETRIEVAL_MIN_SIMILARITY,
    quotesMinRelevance: cfg.QUOTES_MIN_RELEVANCE,
    quotesMinSimilarity: cfg.QUOTES_MIN_SIMILARITY,
    vectorSearch: { efSearch: cfg.RETRIEVAL_HNSW_EF_SEARCH, iterativeScan: cfg.RETRIEVAL_HNSW_ITERATIVE_SCAN },
    helperTimeouts: {
      guardrailMs: cfg.GUARDRAIL_TIMEOUT_MS,
      rewriteMs: cfg.QUERY_REWRITE_TIMEOUT_MS,
      suggestionsMs: cfg.SUGGESTIONS_TIMEOUT_MS,
      handoffSummaryMs: cfg.HANDOFF_SUMMARY_TIMEOUT_MS,
    },
  });
  const key = keyring(deriveKey(cfg.SECRET_KEY, "widget-secret-encryption"), cfg.SECRET_KEY_PREVIOUS.map((k) => deriveKey(k, "widget-secret-encryption")));
  const connections = new ConnectionSync(
    { sql, key, allowPrivate: cfg.OUTBOUND_ALLOW_PRIVATE_NETWORKS, firstTokenTimeoutMs: cfg.MODEL_FIRST_TOKEN_TIMEOUT_MS, stallTimeoutMs: cfg.MODEL_STALL_TIMEOUT_MS },
    models,
    log,
  );
  await connections.refresh();
  return {
    async answer(assistantId: string, question: string, history: TextTurn[] = []): Promise<LocalAnswer> {
      return sql.begin("read only", async (tx) => {
        const db = tx as unknown as Sql;
        const [row] = await db<{ tenant_id: string }[]>`SELECT tenant_id FROM assistants WHERE id = ${assistantId}`;
        if (!row) throw new Error(`No assistant ${assistantId}`);
        const assistant = await getAssistant(db, row.tenant_id, assistantId);
        if (!assistant) throw new Error(`No assistant ${assistantId}`);
        const r = await answerOnce({ sql: db, models, log }, { tenantId: row.tenant_id, assistant, question, history, access: [], signal: AbortSignal.timeout(120_000) });
        return { answer: r.answer.trim(), citations: r.citations.map((c) => ({ url: c.url })), usage: r.usage };
      });
    },
    async close() {
      await sql.end({ timeout: 5 });
    },
  };
}

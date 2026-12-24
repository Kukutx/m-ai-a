import { z } from "zod";
import { OutputMarking, Region, isServerImagePath } from "@m-ai-a/protocol";
import { LANGUAGES, type Language } from "./i18n/languages/index.js";
import { bedrockRuleProblems, defaultModelsFile, readModelsFile } from "./models/registry.js";
import { embeddingsBatchWarning } from "./models/openaiCompatible.js";

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

/**
 * An https:// address with a host that parses (a port out of range, a bad host or `https:///x` refused here, by name),
 * without a user name or password (published to every site; browsers do not load such pictures) and not on port 0.
 */
function httpsAddress(v: string): boolean {
  if (!/^https:\/\/[^/\s]\S*$/.test(v)) return false;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname !== "" && !url.username && !url.password && url.port !== "0";
  } catch {
    return false;
  }
}

/**
 * A picture of the installation's mascot (WIDGET_MASCOT_*): an https:// address, or an address on this server that
 * starts with / (such as /immagini/mascot-256.png, published by the reverse proxy as the sign-in page's images are).
 */
const MascotPicture = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => httpsAddress(v) || isServerImagePath(v), "must be an https:// address or an address on this server that starts with /")
  .optional();

/** The longest a worker waits for a background job unless JOB_MAX_RUN_MS says otherwise (6 hours). */
export const JOB_MAX_RUN_MS_DEFAULT = 6 * 3_600_000;

/** Evaluation limits, also read on their own by the evaluation runner. */
const EvalEnv = z.object({
  EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  EVAL_CASE_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(1_800_000).default(90_000),
});

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Public URL of this server, used in embed snippets and absolute links. */
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8787"),
  /**
   * The installation's language for visitors: the seed's texts, new widgets and assistants in the console, and the
   * last fallback of every text instead of English. One of the languages both the widget and the server speak.
   */
  DEFAULT_LANGUAGE: z
    .string()
    .trim()
    .refine((v): v is Language => (LANGUAGES as readonly string[]).includes(v), `must be one of ${LANGUAGES.join(", ")}`)
    .transform((v) => v as Language)
    .default("en"),
  /** postgres:// or postgresql://; the driver reads any other scheme as a local PostgreSQL (127.0.0.1:5432). */
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((v) => /^postgres(ql)?:\/\//i.test(v.trim()), "must start with postgres:// or postgresql://, e.g. postgres://user:password@db.example.org:5432/m_ai_a")
    .default("postgres://postgres:postgres@localhost:5432/m_ai_a"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  /**
   * How long one statement of the server's pool may run in the database (ms), then PostgreSQL stops it; 0 = no limit.
   * Migrations, vector index builds, maintenance tasks, the conversations export and what takes longer the more there
   * is (deleting a source, an assistant, a channel or an organization, erasing a person's data) run without it. 60 s: a
   * reverse proxy commonly gives up on a request after that long.
   */
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(86_400_000)
    .refine((v) => v === 0 || v >= 1_000, "0 for no limit, or at least 1000 (one second)")
    .default(60_000),
  /**
   * How long a request waits, before it starts, for the pool to answer when all of its connections are busy (ms); then it
   * is refused as busy (503 `busy`) with nothing of it done; 0 = no limit. Work already started never fails for it: a
   * request past that point, a job, an alert or an e-mail waits for its connection.
   */
  DATABASE_POOL_WAIT_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(600_000)
    .refine((v) => v === 0 || v >= 100, "0 for no limit, or at least 100")
    .default(10_000),
  /**
   * The longest /readyz waits for the database (ms), on a connection of its own: a database that does not answer
   * `SELECT 1` within it is not ready (503). Below the probes' own limits (3 s in the image's HEALTHCHECK and the chart).
   */
  READYZ_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(2_000),
  /** Root secret. Session tokens and stored widget secrets are derived from it. */
  SECRET_KEY: z.string().min(32, "SECRET_KEY must be at least 32 characters"),
  /**
   * Former SECRET_KEY values, separated by whitespace, while rotating: stored
   * secrets they encrypted still decrypt and session tokens they signed stay
   * valid. Run `rotate-secrets`, then remove them when it says: once sessions
   * have expired, or up to 8 days later where channel erasures are kept.
   */
  SECRET_KEY_PREVIOUS: z
    .string()
    .optional()
    .transform((v) => (v ?? "").split(/\s+/).filter(Boolean))
    .pipe(z.array(z.string().min(32, "each SECRET_KEY_PREVIOUS value must be at least 32 characters"))),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Trust X-Forwarded-For (only behind a reverse proxy you control). */
  TRUST_PROXY: bool.default(false),
  /** Proxies you control in front of the server; the client IP is that many entries from the right of X-Forwarded-For. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(10).default(1),
  /** Path to a models JSON config. Defaults are derived from provider env vars. */
  MODELS_CONFIG: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  ANTHROPIC_FAST_MODEL: z.string().default("claude-haiku-5-5"),
  /** Claude effort level for chat answers: low keeps latency down for support chat. */
  ANTHROPIC_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("low"),
  /**
   * *_PRIVATE: whether a provider may get the data of `private` assistants. true = yes, also for a
   * service outside this network (a contracted provider that may receive them);
   * false = no, it counts as outside even on a local address. Unset: by its address (models/location.ts).
   */
  ANTHROPIC_PRIVATE: bool.optional(),
  /**
   * *_OUTPUT_MARKING: how the provider's answers are marked as AI-generated (AI Act art. 50(2)), one of
   * OUTPUT_MARKINGS (upstream, vllm-gumbel, none), as the operator knows it. Unset: not stated, and the
   * readiness check gives advice. Nothing is checked or changed in the calls.
   */
  ANTHROPIC_OUTPUT_MARKING: OutputMarking.optional(),
  /**
   * *_REGION: where the provider processes the data (`eu`, `non_eu`, `unknown`), when the default for its address is
   * wrong (models/region.ts). Unset: by its address.
   */
  ANTHROPIC_REGION: Region.optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  OPENAI_MODEL: z.string().default("gpt-5-mini"),
  /** The OpenAI(-compatible) model accepts images (visitor screenshots). */
  OPENAI_VISION: bool.default(true),
  /** Longest time one streamed answer may take (ms). */
  OPENAI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(120_000),
  OPENAI_PRIVATE: bool.optional(),
  OPENAI_OUTPUT_MARKING: OutputMarking.optional(),
  OPENAI_REGION: Region.optional(),
  OLLAMA_BASE_URL: z.string().url().optional(),
  OLLAMA_MODEL: z.string().default("llama3.2"),
  /** Set when OLLAMA_MODEL is a vision model (e.g. llama3.2-vision, qwen2.5vl). */
  OLLAMA_VISION: bool.default(false),
  /** The context length the Ollama server runs the model with (its num_ctx), so long files are cut to fit. */
  OLLAMA_CONTEXT_TOKENS: z.coerce.number().int().min(1024).default(8192),
  /** Longest time one streamed answer may take (ms); raise it for slow CPU-only servers. */
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(120_000),
  OLLAMA_PRIVATE: bool.optional(),
  OLLAMA_OUTPUT_MARKING: OutputMarking.optional(),
  OLLAMA_REGION: Region.optional(),
  /** Longest time one streamed Claude answer may take (ms). */
  ANTHROPIC_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(120_000),
  /**
   * Longest wait for a model's first token (ms); then the next deployment answers.
   * Unset: 60000, and OLLAMA_TIMEOUT_MS for the Ollama deployment.
   */
  MODEL_FIRST_TOKEN_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).optional(),
  /**
   * Longest pause between two tokens once a model answers (ms). A stalled stream is stopped:
   * before any text the next deployment answers, after it the partial answer is kept.
   */
  MODEL_STALL_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(25_000),
  /**
   * The most a model server's answer read whole may hold (bytes): a model list, an error answer. A larger one is an error
   * (`too_large`), not read further.
   */
  MODEL_RESPONSE_MAX_BYTES: z.coerce.number().int().min(65_536).max(268_435_456).default(2_097_152),
  /** The longest line, or event, of a model's streamed answer (bytes); a longer one stops the answer (before any text, the next model answers). */
  MODEL_STREAM_LINE_MAX_BYTES: z.coerce.number().int().min(16_384).max(268_435_456).default(1_048_576),
  /** The most a model's streamed answer may hold in all (bytes); past it the answer stops (before any text, the next model answers). */
  MODEL_STREAM_MAX_BYTES: z.coerce.number().int().min(1_048_576).max(1_073_741_824).default(16_777_216),
  /** Failures in a row before a deployment is skipped for a while (0 = never skip). */
  MODEL_CIRCUIT_FAILURES: z.coerce.number().int().min(0).max(100).default(3),
  /** How long a failing deployment is skipped (ms). */
  MODEL_CIRCUIT_COOLDOWN_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(30_000),
  /** Time limits of the short helper calls (ms): guardrail classifier, query rewrite, follow-up suggestions, handoff summary. */
  GUARDRAIL_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(5_000),
  QUERY_REWRITE_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(4_000),
  SUGGESTIONS_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(6_000),
  HANDOFF_SUMMARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(8_000),
  /** OpenAI-compatible embeddings endpoint (OpenAI, Ollama, vLLM...). Optional. */
  EMBEDDINGS_BASE_URL: z.string().url().optional(),
  EMBEDDINGS_API_KEY: z.string().optional(),
  EMBEDDINGS_MODEL: z.string().optional(),
  /** Texts per embeddings request (default 64; lower it for a small CPU-only server). */
  EMBEDDINGS_BATCH_SIZE: z.coerce.number().int().min(1).max(2048).optional(),
  EMBEDDINGS_PRIVATE: bool.optional(),
  EMBEDDINGS_REGION: Region.optional(),
  /** Optional reranker with a `POST {base}/rerank` endpoint (Cohere, Jina, vLLM, Infinity...). */
  RERANK_BASE_URL: z.string().url().optional(),
  RERANK_API_KEY: z.string().optional(),
  RERANK_MODEL: z.string().optional(),
  RERANK_PRIVATE: bool.optional(),
  RERANK_REGION: Region.optional(),
  /**
   * Per-session and per-IP limits for creating runs, over the last minute or hour (sliding). The per-IP ones are
   * generous: offices, schools and mobile carriers put many visitors behind one IP.
   */
  RATE_LIMIT_RUNS_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_RUNS_PER_HOUR_IP: z.coerce.number().int().min(1).default(3000),
  RATE_LIMIT_SESSIONS_PER_HOUR_IP: z.coerce.number().int().min(1).default(1500),
  /**
   * Anonymous sessions per widget per client IP over the last hour (1.0.55): with the question at the first close each
   * conversation starts under a new anonymous id, and so with fresh limits per visitor; this caps how often one address
   * can do so on one widget, besides RATE_LIMIT_SESSIONS_PER_HOUR_IP.
   */
  RATE_LIMIT_ANONYMOUS_SESSIONS_PER_HOUR_IP_WIDGET: z.coerce.number().int().min(1).default(600),
  /** Default daily model-token budget per widget (0 = unlimited). */
  DEFAULT_DAILY_TOKEN_BUDGET: z.coerce.number().int().min(0).default(2_000_000),
  /**
   * Platform API (1.0.55): days between scheduling an organization's deletion and carrying it out, cancellable until
   * then; and hours between starting a recovery of access (or a second operator approving one for a new address) and
   * sending its link. Each may only be made longer than its default.
   */
  TENANT_DELETION_DAYS: z.coerce.number().int().min(7).max(365).default(7),
  TENANT_RECOVERY_WAIT_HOURS: z.coerce.number().int().min(24).max(720).default(24),
  /** Answers generated at once in this process; more wait in a queue of RUN_QUEUE_MAX, then get 429. */
  MAX_CONCURRENT_RUNS: z.coerce.number().int().min(1).max(10_000).default(100),
  RUN_QUEUE_MAX: z.coerce.number().int().min(0).max(100_000).default(100),
  /** Answers in progress per client IP in this process (many visitors may share one IP). */
  MAX_ACTIVE_RUNS_PER_IP: z.coerce.number().int().min(1).max(10_000).default(40),
  /** Open answer streams per visitor and per client IP in this process. */
  MAX_STREAMS_PER_SUBJECT: z.coerce.number().int().min(1).max(1_000).default(8),
  MAX_STREAMS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(200),
  /** Open conversation streams (a chat followed for a person's replies), counted apart from answer streams. */
  MAX_FOLLOW_STREAMS_PER_SUBJECT: z.coerce.number().int().min(1).max(1_000).default(8),
  MAX_FOLLOW_STREAMS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(500),
  /**
   * Anonymous sessions without an Origin header (scripts, server-to-server). Unset: allowed
   * only outside production. Sessions with a user token are always allowed.
   */
  ANONYMOUS_SESSIONS_WITHOUT_ORIGIN: bool.optional(),
  /**
   * Contacts left with the leave-a-contact form (1.0.49) per client IP per hour (besides 10 requests for a person per
   * visitor and 3 contacts per conversation per hour): each one notifies the team and writes a summary with a model.
   */
  CONTACTS_PER_HOUR_IP: z.coerce.number().int().min(1).default(20),
  /**
   * Per widget per client IP (1.0.55), besides the limits per visitor, which a new anonymous id starts afresh: requests
   * for a person per hour (10 per visitor), messages to a person per minute (30 per visitor).
   */
  HANDOFFS_PER_HOUR_IP: z.coerce.number().int().min(1).default(30),
  MESSAGES_PER_MINUTE_IP: z.coerce.number().int().min(1).default(120),
  /** Visitor uploads: per client IP per hour, bytes per visitor per day, bytes stored per tenant. */
  UPLOADS_PER_HOUR_IP: z.coerce.number().int().min(1).default(60),
  UPLOAD_BYTES_PER_DAY_SUBJECT: z.coerce.number().int().min(1).default(50 * 1024 * 1024),
  /** Bytes per widget per client IP per day (1.0.55), besides the bytes per visitor. */
  UPLOAD_BYTES_PER_DAY_IP: z.coerce.number().int().min(1).default(500 * 1024 * 1024),
  /**
   * 5 GiB by default (1.0.50; 0 before): a safety net so one site's visitors cannot fill the server's disk. The capacity
   * report warns at CAPACITY_ALERT_STORAGE_PERCENT of it. 0 = no cap.
   */
  UPLOAD_STORAGE_PER_TENANT: z.coerce.number().int().min(0).default(5 * 1024 * 1024 * 1024),
  /** Searches of the console's test search (`GET /v1/admin/assistants/{id}/search`) per tenant per minute; each may call the embeddings model. */
  RATE_LIMIT_ADMIN_SEARCHES_PER_MINUTE: z.coerce.number().int().min(1).default(60),
  /** Alerts of the capacity report (console overview); see docs/configuration.md. */
  CAPACITY_ALERT_MIN_ANSWERS: z.coerce.number().int().min(1).max(1_000_000).default(10),
  CAPACITY_ALERT_FALLBACK_PERCENT: z.coerce.number().min(1).max(100).default(10),
  CAPACITY_ALERT_FAILED_PERCENT: z.coerce.number().min(1).max(100).default(5),
  CAPACITY_ALERT_FIRST_TOKEN_MS: z.coerce.number().int().min(100).max(600_000).default(10_000),
  CAPACITY_ALERT_BUDGET_PERCENT: z.coerce.number().min(1).max(100).default(80),
  CAPACITY_ALERT_BUDGET_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  CAPACITY_ALERT_STORAGE_PERCENT: z.coerce.number().min(1).max(100).default(80),
  /**
   * A run whose executor stopped renewing it for this long is ended (ms); checked every RUN_REAPER_INTERVAL_MS.
   * At least a few heartbeats (every 2 s), so a slow one does not end a healthy run.
   */
  RUN_REAPER_STALE_MS: z.coerce.number().int().min(6_000).max(600_000).default(12_000),
  RUN_REAPER_INTERVAL_MS: z.coerce.number().int().min(500).max(600_000).default(5_000),
  /** How often each server ends the waits for a person past their limit (ms; 1.0.47, the assistant's handoff.waitMinutes). */
  HANDOFF_EXPIRY_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
  /** Vector search: drop passages less similar than this (cosine, 0-1; 0 = off). */
  RETRIEVAL_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0),
  /** Answers that only quote passages: how much of the question a passage must cover to be quoted (0-1; 0 = off). Per assistant in its answer style. */
  QUOTES_MIN_RELEVANCE: z.coerce.number().min(0).max(1).default(0.25),
  /**
   * Answers that only quote passages: a passage the vector search finds at least this similar to the
   * question (cosine, 0-1) is quoted whatever its words, e.g. for a question in another language than
   * the knowledge. 0 = off: only words decide. Off by default, like RETRIEVAL_MIN_SIMILARITY: the
   * right value depends on the embeddings model, and one too low for it quotes unrelated passages.
   */
  QUOTES_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0),
  /** Vector search: HNSW candidate list size (pgvector hnsw.ef_search). */
  RETRIEVAL_HNSW_EF_SEARCH: z.coerce.number().int().min(10).max(1_000).default(100),
  /** Vector search: keep scanning the index until enough rows pass the filters (pgvector 0.8+). */
  RETRIEVAL_HNSW_ITERATIVE_SCAN: z.enum(["relaxed_order", "strict_order", "off"]).default("relaxed_order"),
  /** Evaluations: cases answered at once, and the time limit of one case (ms). */
  EVAL_CONCURRENCY: EvalEnv.shape.EVAL_CONCURRENCY,
  EVAL_CASE_TIMEOUT_MS: EvalEnv.shape.EVAL_CASE_TIMEOUT_MS,
  /** Pause between the requests of one api source sync (ms). */
  API_SOURCE_PAGE_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(250),
  /**
   * How long a connection nobody uses stays open (ms). Longer than the reverse proxy in front keeps its own (Caddy 2
   * minutes, ingress-nginx 60 seconds): one that sends a request on a connection the server is closing answers 502.
   */
  KEEP_ALIVE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(130_000),
  /** On SIGTERM, answers in progress get this long to finish before they are stopped (ms). */
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).max(600_000).default(25_000),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(7 * 86400).default(12 * 3600),
  /** A console sign-in (single sign-on or password) lasts this many hours. */
  CONSOLE_SESSION_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  /**
   * A console session in the browser's cookie (the new console: CONSOLE_PREVIEW) ends after this many minutes without a request from a
   * console page (the pages send one every few minutes while open): when the last console tab was closed, or the computer
   * slept. 0 turns it off; CONSOLE_SESSION_HOURS still applies. Not for sessions in Authorization.
   */
  CONSOLE_IDLE_MINUTES: z.coerce.number().int().min(0).max(24 * 60).default(60),
  /**
   * Mail server for console e-mails (set-password links, notices), e.g. smtps://user:password@mail.example.com:465.
   * A secret: keep it with SECRET_KEY. Set together with MAIL_FROM; unset, admins hand links over themselves.
   */
  SMTP_URL: z
    .string()
    .trim()
    .refine((v) => /^smtps?:\/\/[^/\s]+/i.test(v), "must start with smtp:// or smtps://, e.g. smtps://user:password@mail.example.com:465")
    .optional(),
  /** Sender of console e-mails, e.g. "Assistant console <no-reply@example.com>". */
  MAIL_FROM: z
    .string()
    .trim()
    .max(320)
    .refine((v) => /^[^\r\n<>@]*<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>$|^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(v), "an e-mail address, optionally with a name: Assistant console <no-reply@example.com>")
    .optional(),
  /**
   * E-mail reminder (1.0.55): a request that has waited this many minutes, which a person who turned the reminder on
   * has not opened, is e-mailed to them once (sooner when its wait ends earlier). Only with SMTP_URL. 0 turns the
   * reminder off for the whole installation (the console then does not offer it).
   */
  OPERATOR_REMINDER_MINUTES: z.coerce.number().int().min(0).max(24 * 60).default(5),
  /**
   * Alerts on the computers of the people who answer requests, also while the console is closed (1.0.55): through the
   * browsers' push services (Web Push), for each person who turns them on on a computer. false: only while a console
   * tab is open.
   */
  WEB_PUSH: bool.default(true),
  /**
   * The server's key pair for the push services (VAPID), both or neither, in the base64url form that
   * `npx web-push generate-vapid-keys` prints. A secret (the private one): keep it with SECRET_KEY. Unset: a pair is
   * made at the first start and kept in the database, encrypted with SECRET_KEY. A changed pair ends the alerts of
   * every computer until its person opens the console there again.
   */
  WEB_PUSH_PUBLIC_KEY: z.string().trim().regex(/^[A-Za-z0-9_-]{87}$/, "a P-256 public key in base64url (87 characters)").optional(),
  WEB_PUSH_PRIVATE_KEY: z.string().trim().regex(/^[A-Za-z0-9_-]{43}$/, "a P-256 private key in base64url (43 characters)").optional(),
  /** Who to contact about this server's alerts, for the push services: a mailto: or https: address. Unset: PUBLIC_BASE_URL when https, else MAIL_FROM's address. */
  WEB_PUSH_SUBJECT: z.string().trim().regex(/^(?:mailto:[^@\s]+@[^@\s]+|https:\/\/\S+)$/, "a mailto: or https: address").optional(),
  /**
   * Push services besides the browsers' own (Chrome, Edge, Firefox, Safari), comma-separated; `host:port` for a port
   * other than 443. In production alerts go only by https:// to those hosts; outside production any address is taken.
   */
  WEB_PUSH_HOSTS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((h) => h.trim().toLowerCase().replace(/:0*443$/, "")).filter(Boolean))
    .pipe(z.array(z.string().regex(/^[a-z0-9.-]+(?::\d{1,5})?$/, "host names, comma-separated (e.g. push.example.com)"))),
  /** Allow ingestion from private/loopback addresses (development only). */
  INGEST_ALLOW_PRIVATE_NETWORKS: bool.default(false),
  /**
   * User-Agent of the requests that read knowledge sources (pages, sitemaps, robots.txt, APIs), so site
   * admins see who reads them, e.g. "ComuneDiEsempio-assistente/1.0 (+https://www.example.com/assistente)".
   * Unset: the built-in one. Its first word also selects the robots.txt group, besides "m-ai-a".
   */
  FETCH_USER_AGENT: z
    .string()
    .trim()
    .max(256)
    .regex(/^[\x21-\x7e][\x20-\x7e]*$/, "printable ASCII characters only, e.g. MyCity-assistant/1.0 (+https://www.example.org/assistant)")
    .optional(),
  /**
   * National law texts (1.0.54): a folder with a local copy of chosen acts (Akoma Ntoso files of Normattiva's
   * collections, text in force), read before the open-data API and the article's page. Unset: no local copy.
   */
  LAW_TEXTS_DIR: z.string().trim().min(1).max(500).optional(),
  /** The longest a test of an API or feed source's settings may take in all (ms), its requests included; a sync waits longer. */
  SOURCE_TEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
  /** Allow actions, webhooks and MCP servers on private/loopback addresses (self-hosted intranets). */
  OUTBOUND_ALLOW_PRIVATE_NETWORKS: bool.default(false),
  /**
   * Channels (1.0.52): hosts a channel's provider address may use in production besides the providers' own
   * (api.telegram.org, graph.facebook.com), comma-separated: a partner gateway, your own Bot API server; `host:port` for
   * a port other than 443 (`host:443` is the host alone). Empty: only the providers' own. OUTBOUND_ALLOW_PRIVATE_NETWORKS
   * does not widen this list. Not needed outside production, where any host is taken.
   */
  CHANNEL_PROVIDER_HOSTS: z
    .string()
    .default("")
    // An address on port 443 is written without it (https://host), so the entry is the host alone.
    .transform((v) => v.split(",").map((h) => h.trim().toLowerCase().replace(/:0*443$/, "")).filter(Boolean))
    .pipe(z.array(z.string().regex(/^[a-z0-9.-]+(?::\d{1,5})?$/, "host names, comma-separated (e.g. waba.example-gateway.com)"))),
  /** Days a channel's reply written after the provider's reply window closed waits for the person to write again; 0 = until they do. */
  CHANNEL_KEPT_DAYS: z.coerce.number().int().min(0).max(365).default(7),
  /** Default retention for conversations in days (0 = keep forever); tenants can override it. */
  DEFAULT_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(0),
  /** Keep audit log entries this many days (0 = forever). */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(0).max(3650).default(400),
  /**
   * Support access (1.0.55): the provider's operators enter a customer's console through a grant an owner of the
   * customer approved. Off until its security review has passed: its routes answer 404 and support sessions are refused,
   * except for the customers that entrusted their management to the provider (`tenants.management = 'managed'`).
   */
  SUPPORT_ACCESS: bool.default(false),
  /** Hours a support grant lasts, and the most one request or one extension may ask for; never more than SUPPORT_GRANT_MAX_HOURS. */
  SUPPORT_GRANT_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  /** The longest a support grant lasts in all, its first hours and extensions included (hours; 168 = 7 days). */
  SUPPORT_GRANT_MAX_HOURS: z.coerce.number().int().min(1).max(8760).default(168),
  /** A support request nobody answered ends after this many hours. */
  SUPPORT_REQUEST_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  /** A support session unused this many minutes ends (a tab closed without leaving); the grant stays, entering again opens a new one. */
  SUPPORT_IDLE_MINUTES: z.coerce.number().int().min(5).max(720).default(30),
  /** Support access to a suspended organization (off: refused, as its people cannot sign in to approve or watch it). */
  SUPPORT_WHEN_SUSPENDED: bool.default(false),
  /** Days before a model connection's "available until" date when the console, the overview and the readiness check start warning. */
  MODEL_EXPIRY_WARNING_DAYS: z.coerce.number().int().min(0).max(3650).default(60),
  /** Share of cases (percent) the last quality-test run must pass for the readiness check to count it as passed. */
  READINESS_EVAL_PASS_PERCENT: z.coerce.number().int().min(0).max(100).default(80),
  /**
   * The readiness check's privacy review (a note of who reviewed how visitors' data is processed). `advice` (the
   * default): listed apart, for when the contract is signed, never counted as open and asked once (1.0.57). `block`: it
   * blocks going live and opens again when a setting it covers changes.
   */
  READINESS_PRIVACY_REVIEW: z.enum(["block", "advice"]).default("advice"),
  /** Serve the bundled widget scripts from /widget (disable when using a CDN). */
  SERVE_WIDGET: bool.default(true),
  /** Directory holding the built widget files. */
  WIDGET_DIST_DIR: z.string().optional(),
  /**
   * Directory holding the user guides (docs/guide: `it/`, `en/`), which the console's help assistant answers from and
   * whose `it/novita.md` gives the update notice. Default: the `guide` folder beside the server's `dist` (the image's
   * /app/guide, the installation packages' app/guide), else the repository's docs/guide.
   */
  GUIDE_DIR: z.string().optional(),
  /**
   * Written answers of the console's help per organisation per day (UTC), besides 20 questions per person per minute:
   * each one is a call to the organisation's own model connection. Past it the help shows the guide's parts only.
   */
  HELP_ANSWERS_PER_DAY_TENANT: z.coerce.number().int().min(1).default(200),
  /**
   * Whether the server asks, at most once a day, whether a newer version of the product is published, so the console's
   * Overview can tell owners and admins (1.0.55). Off by default: it is a daily connection to the release host, which
   * sees the server's address; whoever runs the server turns it on.
   */
  UPDATE_CHECK: bool.default(false),
  /**
   * Where the newest published version is read: JSON with `tag_name` (a GitHub release, the default) or `version`. The
   * request carries nothing but a User-Agent with the running version.
   */
  UPDATE_CHECK_URL: z.string().url().default("https://api.github.com/repos/Kukutx/m-ai-a/releases/latest"),
  /**
   * The notes for customers of the versions after this one (their «Novità per i clienti»): a novita.md, with `{tag}` and
   * `{version}` replaced by the newest version's.
   */
  UPDATE_NOTES_URL: z.string().default("https://raw.githubusercontent.com/Kukutx/m-ai-a/{tag}/docs/guide/it/novita.md"),
  /**
   * The command that updates this installation, shown with the new version, `{version}` replaced by it: each way of
   * installing sets its own (deploy/single-server sets its `upgrade.sh`). Unset: the console points to the guide.
   */
  UPDATE_COMMAND: z.string().trim().min(1).max(500).optional(),
  /**
   * Whether whoever runs the server allows its organisation's owners and admins to turn on «Aggiorna automaticamente di
   * notte» (1.0.55): the host's update script runs only then. Off by default: it is the host's decision, not theirs.
   */
  NIGHT_UPDATE: bool.default(false),
  /** The nightly update installs a version only once it has been published this many days (0: at once). */
  NIGHT_UPDATE_MIN_AGE_DAYS: z.coerce.number().int().min(0).max(60).default(2),
  /**
   * The installation's mascot (1.0.55), which a widget with the mascot design shows where it sets no picture of its
   * own: the still picture on the button, its moving version (played once when a page opens), the mark in the header,
   * the mark beside the answers, the character above the greeting. Each optional; unset = that place shows the
   * widget's own picture, else none (docs/configuration.md).
   */
  WIDGET_MASCOT_BUTTON: MascotPicture,
  WIDGET_MASCOT_BUTTON_MOVING: MascotPicture,
  WIDGET_MASCOT_HEADER: MascotPicture,
  WIDGET_MASCOT_MESSAGE: MascotPicture,
  WIDGET_MASCOT_WELCOME: MascotPicture,
  /**
   * The shared bearer token of the platform API (`/v1/platform/*`), for scripts. Unset with PLATFORM_API unset: the
   * platform API does not exist.
   */
  PLATFORM_ADMIN_TOKEN: z.string().min(32, "PLATFORM_ADMIN_TOKEN must be at least 32 characters").optional(),
  /**
   * The platform API (1.0.55): `on` or `off`. Unset: on exactly when PLATFORM_ADMIN_TOKEN is set, as before. On, the
   * provider's operators use it with their console sessions, automation with platform keys, scripts with the token.
   */
  PLATFORM_API: z.enum(["on", "off"]).optional(),
  /** If set, GET /metrics requires `Authorization: Bearer <METRICS_TOKEN>`. */
  METRICS_TOKEN: z.string().min(16).optional(),
  /** Serve the built-in admin console at /admin and the demo page at /demo. */
  SERVE_CONSOLE: bool.default(true),
  /**
   * The built server gives the console at /admin/ as one script and one stylesheet (consoleBundle.ts). Off: as its
   * source files, one request each, to look into a problem or, in the browser tests, to reach the page's modules.
   */
  CONSOLE_BUNDLE: bool.default(true),
  /**
   * Serve the new console (React, preview) at /console/ as well. Needs SERVE_CONSOLE. `true`: for everyone, with its
   * session in the browser's cookie. `platform`: for the provider's operators and the support sessions they open
   * only, with the same session in the cookie; anyone else who signs in there is sent to the classic console, which works
   * as with `false`. `false`: the path does not exist, nor the cookie. Read as two flags below.
   */
  CONSOLE_PREVIEW: z.enum(["true", "false", "1", "0", "yes", "no", "platform"]).default("false"),
  /** Directory holding the new console's built files (default: apps/console/dist). */
  CONSOLE_NEXT_DIST_DIR: z.string().optional(),
  /** Run the background job worker in this process. */
  RUN_WORKER: bool.default(true),
  /**
   * The longest a worker waits for a background job. One still running then is left behind: the worker takes its
   * next job, and 15 minutes later the job runs again on whichever instance takes it (with one instance, that one),
   * or fails if that was its last attempt; what the earlier attempt still does is not recorded. At most 7 days, well
   * within what a timer can wait.
   */
  JOB_MAX_RUN_MS: z.coerce.number().int().min(60_000).max(7 * 24 * 3_600_000).default(JOB_MAX_RUN_MS_DEFAULT),
}).transform(({ CONSOLE_PREVIEW: preview, ...cfg }) => ({
  ...cfg,
  /** The new console for everyone, offered by the classic one (`CONSOLE_PREVIEW=true`). */
  CONSOLE_PREVIEW: preview === "true" || preview === "1" || preview === "yes",
  /** The new console for the provider's operators and their support sessions only (`CONSOLE_PREVIEW=platform`). */
  CONSOLE_PREVIEW_PLATFORM: preview === "platform",
}));

export type Config = z.infer<typeof EnvSchema>;

/**
 * The new console is served (to everyone, or to the provider only), and with it the session in the browser's cookie
 * exists (ADR 0008): one without the other would sign people out at every reload, or read a cookie nothing sets.
 */
export const newConsoleOn = (cfg: Pick<Config, "CONSOLE_PREVIEW" | "CONSOLE_PREVIEW_PLATFORM">): boolean => cfg.CONSOLE_PREVIEW || cfg.CONSOLE_PREVIEW_PLATFORM;

/** Whether anonymous sessions may start without an Origin header. */
export const anonymousWithoutOrigin = (cfg: Pick<Config, "ANONYMOUS_SESSIONS_WITHOUT_ORIGIN" | "NODE_ENV">): boolean =>
  cfg.ANONYMOUS_SESSIONS_WITHOUT_ORIGIN ?? cfg.NODE_ENV !== "production";

/** Empty variables (e.g. `OPENAI_API_KEY=` in .env) count as unset. */
const setVars = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));

const warningsOf = new WeakMap<Config, string[]>();

/** Settings that cannot work, one problem per entry ("PORT: ..."). */
export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  }
}

/** Parse and check the configuration; clear mistakes throw ConfigError, suspicious settings become configWarnings(). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(setVars(env));
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const { errors, warnings } = checkConfig(parsed.data, env);
  if (errors.length) throw new ConfigError(errors);
  warningsOf.set(parsed.data, warnings);
  return parsed.data;
}

/** For entry points: prints a ConfigError as one line per problem and exits with status 1; any other error is thrown on. */
export function exitOnConfigProblem(err: unknown): never {
  if (!(err instanceof ConfigError)) throw err;
  process.stderr.write(err.problems.map((p) => `Invalid configuration: ${p}\n`).join(""));
  process.exit(1);
}

/** loadConfig() for entry points: a configuration that cannot work stops the process without a stack trace. */
export function loadConfigOrExit(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    return loadConfig(env);
  } catch (err) {
    exitOnConfigProblem(err);
  }
}

/** Warnings found when the configuration was loaded, to log at startup. */
export const configWarnings = (cfg: Config): string[] => warningsOf.get(cfg) ?? [];

/** Evaluation limits from the environment (for callers without the whole configuration). */
export const evalLimits = (env: NodeJS.ProcessEnv = process.env) => {
  const r = EvalEnv.safeParse(setVars(env));
  return r.success ? r.data : EvalEnv.parse({});
};

/** Provider settings that MODELS_CONFIG replaces (the timeouts and circuit settings still apply). */
const MODEL_ENV_VARS = [
  "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "ANTHROPIC_FAST_MODEL", "ANTHROPIC_EFFORT", "ANTHROPIC_PRIVATE", "ANTHROPIC_OUTPUT_MARKING", "ANTHROPIC_REGION",
  "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_MODEL", "OPENAI_VISION", "OPENAI_TIMEOUT_MS", "OPENAI_PRIVATE", "OPENAI_OUTPUT_MARKING", "OPENAI_REGION",
  "OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_VISION", "OLLAMA_CONTEXT_TOKENS", "OLLAMA_TIMEOUT_MS", "OLLAMA_PRIVATE", "OLLAMA_OUTPUT_MARKING", "OLLAMA_REGION",
  "EMBEDDINGS_BASE_URL", "EMBEDDINGS_API_KEY", "EMBEDDINGS_MODEL", "EMBEDDINGS_BATCH_SIZE", "EMBEDDINGS_PRIVATE", "EMBEDDINGS_REGION",
  "RERANK_BASE_URL", "RERANK_API_KEY", "RERANK_MODEL", "RERANK_PRIVATE", "RERANK_REGION",
] as const;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"]);

/** Whether an address is this machine's own (localhost, a loopback or unspecified address, a `.localhost` name). */
export const isLocalAddress = (address: string): boolean => {
  const host = new URL(address).hostname;
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
};

/** Whether an address is https, however it is written (`HTTPS://…` too). */
export const isHttps = (address: string): boolean => new URL(address).protocol === "https:";

/**
 * Startup check of settings that parse but cannot work as meant. Errors: the server would run
 * without something the operator asked for. Warnings: likely mistakes (some only in production).
 */
export function checkConfig(cfg: Config, env: NodeJS.ProcessEnv = process.env): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const set = setVars(env);
  const production = cfg.NODE_ENV === "production";

  if (cfg.MODELS_CONFIG) {
    let referenced = new Set<string>();
    try {
      const r = readModelsFile(cfg.MODELS_CONFIG, env);
      warnings.push(...r.warnings);
      const batch = embeddingsBatchWarning(r.file.embeddings?.batchSize, `embeddings.batchSize in ${cfg.MODELS_CONFIG}`);
      if (batch) warnings.push(batch);
      referenced = r.variables;
    } catch (err) {
      errors.push((err as Error).message);
    }
    // Variables the file uses through ${VAR} are not ignored.
    const ignored = MODEL_ENV_VARS.filter((v) => set[v] !== undefined && !referenced.has(v));
    if (ignored.length) {
      warnings.push(`MODELS_CONFIG is set, so ${ignored.join(", ")} ${ignored.length === 1 ? "is" : "are"} ignored: configure models in ${cfg.MODELS_CONFIG} (values can be read with "\${VAR}")`);
    }
  } else {
    for (const [name, base, model] of [["embeddings", "EMBEDDINGS_BASE_URL", "EMBEDDINGS_MODEL"], ["reranking", "RERANK_BASE_URL", "RERANK_MODEL"]] as const) {
      if (set[base] && !set[model]) errors.push(`${base} is set but ${model} is not: set both to turn on ${name}, or neither`);
      if (!set[base] && set[model]) errors.push(`${model} is set but ${base} is not: set both to turn on ${name}, or neither`);
    }
    for (const v of ["EMBEDDINGS_API_KEY", "EMBEDDINGS_BATCH_SIZE"] as const) {
      if (set[v] && !set.EMBEDDINGS_BASE_URL) warnings.push(`${v} is set without EMBEDDINGS_BASE_URL and is ignored`);
    }
    const batch = set.EMBEDDINGS_BASE_URL ? embeddingsBatchWarning(cfg.EMBEDDINGS_BATCH_SIZE, "EMBEDDINGS_BATCH_SIZE") : null;
    if (batch) warnings.push(batch);
    if (set.RERANK_API_KEY && !set.RERANK_BASE_URL) warnings.push("RERANK_API_KEY is set without RERANK_BASE_URL and is ignored");
    // AWS Bedrock's address rules, as for a model connected in the console: the reason, never the key. The variables
    // have no address for Claude: AWS Bedrock is connected in the console or in a models file.
    for (const p of bedrockRuleProblems(defaultModelsFile(cfg))) {
      errors.push(`the model ${p.at.replace(/^deployments\[\d+\] \((.*)\)$/, "$1")} from environment variables: ${p.text}. Connect AWS Bedrock in the console or in a models file (MODELS_CONFIG)`);
    }
  }

  if (!cfg.WEB_PUSH_PUBLIC_KEY !== !cfg.WEB_PUSH_PRIVATE_KEY) errors.push("Set WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY together, or neither (a pair is then made and kept in the database)");
  if (cfg.SMTP_URL && !cfg.MAIL_FROM) errors.push("SMTP_URL is set but MAIL_FROM is not: set both to send console e-mails, or neither");
  if (!cfg.SMTP_URL && cfg.MAIL_FROM) errors.push("MAIL_FROM is set but SMTP_URL is not: set both to send console e-mails, or neither");

  if (set.TRUST_PROXY_HOPS && !cfg.TRUST_PROXY) warnings.push("TRUST_PROXY_HOPS is set but TRUST_PROXY is off, so X-Forwarded-For is not read");

  if (production) {
    if (isLocalAddress(cfg.PUBLIC_BASE_URL)) {
      warnings.push(`PUBLIC_BASE_URL is ${cfg.PUBLIC_BASE_URL} in production: embed snippets, links and the OpenAPI document will point at this machine; set it to the address visitors use`);
    } else if (new URL(cfg.PUBLIC_BASE_URL).protocol === "http:") {
      warnings.push(`PUBLIC_BASE_URL uses http in production (${cfg.PUBLIC_BASE_URL}): use the https address visitors reach`);
      if (newConsoleOn(cfg)) warnings.push("CONSOLE_PREVIEW is on with an http PUBLIC_BASE_URL in production: the new console's sign-in is refused (403 https_required) until the address is https");
    }
  }
  return { errors, warnings };
}

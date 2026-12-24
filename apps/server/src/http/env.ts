import type { Logger } from "pino";
import type { Config } from "../config.js";
import type { DatabaseProbe, Sql } from "../db/pool.js";
import type { TransactionSql } from "postgres";
import type { ConfirmAction } from "@m-ai-a/protocol";
import type { KeyRow, WidgetRow } from "../db/store.js";
import type { SessionClaims, SessionSigner } from "../auth/session.js";
import type { CookieSession } from "../auth/cookieSession.js";
import type { Actor, PlatformActor } from "../auth/permissions.js";
import type { IngestDeps } from "../knowledge/ingest.js";
import type { OfficialPageReader } from "../knowledge/officialSources.js";
import type { PasswordHasher } from "../auth/password.js";
import type { Mailer } from "../lib/mail.js";
import type { RateLimiter } from "../lib/rateLimit.js";
import type { ConnectionSync } from "../models/connections.js";
import type { ModelRegistry } from "../models/registry.js";
import type { RunEventBus } from "../runs/events.js";
import type { RunExecutor } from "../runs/executor.js";
import type { ChannelService } from "../channels/core.js";

/** Everything a request handler may use. Built once in main.ts (or a test). */
export interface Services {
  cfg: Config;
  version: string;
  sql: Sql;
  /** Whether the database answers in time, asked on a connection apart from the pool (/readyz). */
  readiness: DatabaseProbe;
  log: Logger;
  models: ModelRegistry;
  /** Loads the AI models tenants connect in the console into `models`. */
  connections: ConnectionSync;
  bus: RunEventBus;
  executor: RunExecutor;
  limiter: RateLimiter;
  sessions: SessionSigner;
  /** Key for encrypting widget identity secrets at rest. */
  secretsKey: Buffer;
  /** Console passwords (argon2id). */
  passwords: PasswordHasher;
  /** Console e-mails; `configured` is false without SMTP_URL. */
  mailer: Mailer;
  ingest: IngestDeps;
  /** Channels beyond the widget (messaging services, 1.0.52): their webhooks and their worker (started by main.ts). */
  channels?: ChannelService;
  /** Reads a page of an official website for answers that search them (tests replace it); unset = readOfficialPage. */
  officialReader?: OfficialPageReader;
}

export interface AppEnv {
  Variables: {
    requestId: string;
    /** Per-IP limit key: the client's IPv4 address, or its IPv6 /64. */
    clientIp: string;
    /** The client's full address, for logs and the audit log. */
    clientAddress: string;
    session: SessionClaims;
    widget: WidgetRow;
    tenantId: string;
    apiKey: KeyRow;
    /** Admin API caller (API key or console user). */
    actor: Actor;
    /** Platform API caller (an operator, a platform key or the shared token), set by platformAuth. */
    operator: PlatformActor;
    /** Console session token of the caller, when signed in to the console (in Authorization or in the cookie). */
    consoleToken: string;
    /** The caller's session in the browser's cookie (the new console), when the request came with it. Not set in a support session's tab: that caller is the support session. */
    cookieSession: CookieSession;
    /** This request used its proof of confirming again (one per request). */
    confirmed: boolean;
    /**
     * Set on a request with the cookie only: uses this request's proof of confirming again for `action`, or refuses it
     * (403 confirm_required). Without `tx` it returns a function that gives the proof back if the request fails.
     * Routes call it as `c.get("confirm")?.(...)`: requests in Authorization are never asked, except an operator's on
     * /v1/platform (a current authenticator code in PLATFORM_CODE_HEADER). That code is never checked while `tx` is open:
     * with one, ConfirmFirst ends it, and route() checks the code and runs the handler again.
     */
    confirm: (action: ConfirmAction, tx?: Sql | TransactionSql<{}>) => Promise<(() => Promise<void>) | null>;
    /**
     * What the audit log records as the change, in place of the request body: set by a route whose body does not
     * say exactly what changed (defaults left out, a long list). Stored as given: the route keeps secrets out of it.
     */
    auditChanges: unknown;
  };
}

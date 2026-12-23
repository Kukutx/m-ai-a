/**
 * Set-password links: 32 random bytes, only their SHA-256 stored; single use (one conditional update);
 * an invitation lasts 72 hours, a reset 30 minutes; a new link for a person ends their older ones.
 * The token travels in the address's fragment (`/admin/#/set-password?token=…`, or the new console's
 * `/console/#/set-password?token=…`), so it never reaches server logs or a Referer. Which of the two a person's link
 * opens is decided in one place, linkConsole; a link works in both, wherever it was made to open.
 */
import type { Config } from "../config.js";
import type { Sql } from "../db/pool.js";
import { sha256 } from "../lib/crypto.js";
import { randomToken } from "../lib/ids.js";
import { isPlatformOrganization } from "../platform/organization.js";
import { LINK_SECONDS } from "./limits.js";
import { accountColumns, type AccountRow } from "./signIn.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type LinkPurpose = keyof typeof LINK_SECONDS;

/** The console a link opens in: the classic one (/admin/) or the new one (/console/, a preview). */
export type LinkConsole = "classic" | "new";

/**
 * The console a person's link opens in. An operator of the provider works in the new one (their customers are only
 * there): theirs opens it wherever it is served to them (CONSOLE_PREVIEW `true` or `platform`). Everyone else's opens the
 * classic one. A link asked for on a sign-in page (`askedFrom`) opens the console it was asked from, if that one is
 * served to them. The classic console is on every installation, so it is the answer to everything else.
 */
export function linkConsole(cfg: Pick<Config, "CONSOLE_PREVIEW" | "CONSOLE_PREVIEW_PLATFORM">, operator: boolean, askedFrom?: LinkConsole): LinkConsole {
  const newServed = cfg.CONSOLE_PREVIEW || (cfg.CONSOLE_PREVIEW_PLATFORM && operator);
  return newServed ? (askedFrom ?? (operator ? "new" : "classic")) : "classic";
}

/** The address of a link in the console named. */
export const linkUrl = (publicBaseUrl: string, token: string, console: LinkConsole) =>
  `${publicBaseUrl.replace(/\/+$/, "")}/${console === "new" ? "console" : "admin"}/#/set-password?token=${encodeURIComponent(token)}`;

/** The address to give the person a link was made for: `tenantId`, their organization, says whether they are an operator. */
export async function linkFor(
  sql: Tx,
  cfg: Pick<Config, "PUBLIC_BASE_URL" | "CONSOLE_PREVIEW" | "CONSOLE_PREVIEW_PLATFORM">,
  person: { tenantId: string },
  token: string,
  askedFrom?: LinkConsole,
): Promise<string> {
  return linkUrl(cfg.PUBLIC_BASE_URL, token, linkConsole(cfg, await isPlatformOrganization(sql, person.tenantId), askedFrom));
}

/** A new link for `userId`; it replaces the person's older one (one row per person, in one statement). */
export async function issueLink(tx: Tx, userId: string, purpose: LinkPurpose, createdBy: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const [r] = await tx<{ expires_at: Date }[]>`
    INSERT INTO console_password_links (token_hash, user_id, purpose, created_by, expires_at)
    VALUES (${sha256(token)}, ${userId}, ${purpose}, ${createdBy.slice(0, 320)}, now() + make_interval(secs => ${LINK_SECONDS[purpose]}))
    ON CONFLICT (user_id) DO UPDATE SET
      token_hash = EXCLUDED.token_hash, purpose = EXCLUDED.purpose, created_by = EXCLUDED.created_by,
      expires_at = EXCLUDED.expires_at, used_at = NULL
    RETURNING expires_at`;
  return { token, expiresAt: r!.expires_at };
}

export interface LinkRow {
  purpose: LinkPurpose;
  expires_at: Date;
  account: AccountRow;
}

/** A link that is unused and unexpired, with its account; null otherwise (one answer for every reason). */
export async function findLink(sql: Tx, token: string): Promise<LinkRow | null> {
  const [r] = await sql<(AccountRow & { link_purpose: LinkPurpose; link_expires_at: Date })[]>`
    SELECT ${accountColumns(sql)}, l.purpose AS link_purpose, l.expires_at AS link_expires_at
    FROM console_password_links l JOIN console_users u ON u.id = l.user_id JOIN tenants t ON t.id = u.tenant_id
    WHERE l.token_hash = ${sha256(token)} AND l.used_at IS NULL AND l.expires_at > now()`;
  if (!r) return null;
  const { link_purpose, link_expires_at, ...account } = r;
  return { purpose: link_purpose, expires_at: link_expires_at, account };
}

/**
 * Uses the link up, for exactly one caller while it is unused and unexpired: who issued it (`created_by`), or null
 * when it cannot be used.
 */
export async function useLink(tx: Tx, token: string, userId: string): Promise<string | null> {
  const [r] = await tx<{ created_by: string }[]>`
    UPDATE console_password_links SET used_at = now()
    WHERE token_hash = ${sha256(token)} AND user_id = ${userId} AND used_at IS NULL AND expires_at > now() RETURNING created_by`;
  return r?.created_by ?? null;
}

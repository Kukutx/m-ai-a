/**
 * Whether a newer version of the product is published (1.0.55): the console's Overview tells owners and admins, with
 * the notes for customers of the versions in between and the command that updates this installation. The server asks
 * the product's public releases (UPDATE_CHECK_URL) at most once a day per installation, sending nothing but a
 * User-Agent with the running version; the answer, or the failure, is kept in instance_settings ('update-check') for
 * the day, so every instance and every page reads it there. A failure is never shown: the check is a convenience.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { compareVersions, parseNotes, type VersionNotes } from "../help/guide.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const UPDATE_CHECK_KEY = "update-check";
/** How long an answer (or a failure) holds before the next check. */
export const CHECK_EVERY_MS = 24 * 3_600_000;
/** The longest a check waits for each answer. */
const TIMEOUT_MS = 10_000;
/** The most read of an answer: the release is a small JSON, the notes a few hundred KB. */
const MAX_BYTES = 4 * 1024 * 1024;
/** The most versions whose notes are kept: an installation far behind reads the newest ones. */
const MAX_VERSIONS = 10;
const VERSION = /^\d+\.\d+\.\d+$/;

/** What the last check found, as stored. */
export interface UpdateCheck {
  checkedAt: string;
  /** The newest published version; null when the check failed. */
  latest: string | null;
  /** Notes for customers of the versions after the running one, up to `latest`, newest first. */
  notes: VersionNotes[];
  /** The version that asked: an upgrade since then asks again. */
  from: string;
}

export interface CheckOptions {
  url: string;
  notesUrl: string;
  /** The running version. */
  version: string;
  fetch?: typeof fetch;
  now?: Date;
}

/** The versions after `from` up to `to`, newest first, with their notes. */
export function notesBetween(all: VersionNotes[], from: string, to: string): VersionNotes[] {
  return all.filter((v) => compareVersions(v.version, from) > 0 && compareVersions(v.version, to) <= 0).slice(0, MAX_VERSIONS);
}

/** A version written as a release names it: «v1.0.56» or «1.0.56»; null for anything else. */
export function releaseVersion(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().replace(/^v/i, "");
  return VERSION.test(v) ? v : null;
}

/** The text of an answer, at most MAX_BYTES (a longer one is refused, not cut). */
async function readCapped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("answer too long");
    }
    parts.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

async function get(f: typeof fetch, url: string, version: string, accept: string): Promise<string> {
  // Nothing about this installation: no address, no organisation, no counts; only the version in the User-Agent.
  const res = await f(url, { headers: { "user-agent": `m-ai-a/${version}`, accept }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${res.status}`);
  }
  return readCapped(res);
}

/**
 * Asks the releases (and, when there is a newer version, its notes). Never throws: a failure is a check with no
 * `latest`. Notes that cannot be read leave the newer version known, without notes.
 */
export async function checkReleases(o: CheckOptions, log?: Pick<Logger, "debug">): Promise<UpdateCheck> {
  const f = o.fetch ?? fetch;
  const checkedAt = (o.now ?? new Date()).toISOString();
  let latest: string | null = null;
  let tag = "";
  try {
    const body = JSON.parse(await get(f, o.url, o.version, "application/vnd.github+json, application/json")) as { tag_name?: unknown; version?: unknown };
    tag = typeof body.tag_name === "string" ? body.tag_name.trim() : "";
    latest = releaseVersion(body.tag_name) ?? releaseVersion(body.version);
    if (!tag && latest) tag = `v${latest}`;
  } catch (err) {
    log?.debug({ err: (err as Error).message }, "update check: the releases could not be read");
  }
  if (!latest) return { checkedAt, latest: null, notes: [], from: o.version };
  let notes: VersionNotes[] = [];
  if (compareVersions(latest, o.version) > 0) {
    try {
      const url = o.notesUrl.replaceAll("{tag}", encodeURIComponent(tag)).replaceAll("{version}", latest);
      // What to do before updating is shown too: this update is still to make.
      notes = notesBetween(parseNotes(await get(f, url, o.version, "text/markdown, text/plain"), { before: true }), o.version, latest);
    } catch (err) {
      log?.debug({ err: (err as Error).message }, "update check: the notes could not be read");
    }
  }
  return { checkedAt, latest, notes, from: o.version };
}

/** The stored check, or null when none was made (or it is unreadable). */
export async function readUpdateCheck(sql: Tx): Promise<UpdateCheck | null> {
  const [row] = await sql<{ value: Partial<UpdateCheck> }[]>`SELECT value FROM instance_settings WHERE key = ${UPDATE_CHECK_KEY}`;
  const v = row?.value;
  if (!v || typeof v.checkedAt !== "string" || typeof v.from !== "string") return null;
  return { checkedAt: v.checkedAt, latest: releaseVersion(v.latest), notes: Array.isArray(v.notes) ? v.notes : [], from: v.from };
}

/** Whether the stored check still holds for `version` at `now`. */
export const checkHolds = (c: UpdateCheck | null, version: string, now: Date): boolean =>
  !!c && c.from === version && now.getTime() - Date.parse(c.checkedAt) >= 0 && now.getTime() - Date.parse(c.checkedAt) < CHECK_EVERY_MS;

/**
 * Checks when the stored answer no longer holds (a day old, another version asked, none yet) and stores the new one.
 * Run under a maintenance lock, so one instance at a time; returns what is stored now.
 */
export async function refreshUpdateCheck(sql: Sql, o: CheckOptions, log?: Pick<Logger, "debug">): Promise<UpdateCheck> {
  const now = o.now ?? new Date();
  const stored = await readUpdateCheck(sql);
  if (stored && checkHolds(stored, o.version, now)) return stored;
  const fresh = await checkReleases({ ...o, now }, log);
  // Saved by the server itself: no person, no tenant.
  await sql`
    INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
    VALUES (${UPDATE_CHECK_KEY}, ${sql.json(fresh as never)}, now(), NULL, NULL)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = NULL, updated_by_tenant = NULL`;
  return fresh;
}

/** The newer version to offer, from a check made by this version; null when there is none. */
export function availableUpdate(c: UpdateCheck | null, version: string): { version: string; notes: VersionNotes[] } | null {
  if (!c?.latest || c.from !== version || compareVersions(c.latest, version) <= 0) return null;
  return { version: c.latest, notes: c.notes };
}

/**
 * The command shown with a new version: UPDATE_COMMAND with `{version}` replaced; null when none is set. Quotes around
 * the whole of it are taken off (a .env that a shell reads too has them; Docker Compose takes them off already).
 */
export function updateCommand(template: string | undefined, version: string): string | null {
  const t = template?.trim().replace(/^'(.*)'$/s, "$1").replace(/^"(.*)"$/s, "$1").trim();
  return t ? t.replaceAll("{version}", version) : null;
}

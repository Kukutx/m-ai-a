/**
 * Whether a newer version of the product is published (1.0.55): the console's Overview tells owners and admins, with
 * the notes for customers of the versions in between and the command that updates this installation. Off unless the
 * server's UPDATE_CHECK turns it on; then the server asks the product's public releases (UPDATE_CHECK_URL) at most once a
 * day per installation, sending nothing but a User-Agent with the running version (the release host sees the server's
 * address, as with any connection). The answer is kept in instance_settings ('update-check'), so every instance and
 * every page reads it there; a failed check keeps the last answer and is never shown: the check is a convenience.
 */
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { refusedBeforeLookup } from "../knowledge/safeFetch.js";
import { compareVersions, parseNotes, type VersionNotes } from "../help/guide.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const UPDATE_CHECK_KEY = "update-check";
/** How long an answer (or a failure) holds before the next check. */
export const CHECK_EVERY_MS = 24 * 3_600_000;
/** The longest a check waits for each answer. */
const TIMEOUT_MS = 10_000;
/** The most read of an answer: the release is a small JSON, the notes a few hundred KB. */
const MAX_BYTES = 4 * 1024 * 1024;
/** The most versions whose notes are kept whole: of older ones only «Prima di aggiornare», which a long jump needs most. */
const MAX_VERSIONS = 10;
/** What is kept of the notes, sent with every Overview: each point, the points of a section, all of it (JSON). */
const MAX_ITEM_CHARS = 2000;
const MAX_ITEMS = 40;
const MAX_NOTES_BYTES = 64 * 1024;
/** Notes that could not be read are asked again after this long, not after a day. */
export const NOTES_RETRY_MS = 3_600_000;
export const BEFORE = "Prima di aggiornare";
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
  /** The release's page (https), where its notes can be read when they could not be read here. */
  releaseUrl?: string | null;
  /** When the newest version was published (the release's `published_at`); the nightly update waits on it. */
  publishedAt?: string | null;
  /** The notes of a newer version could not be read: asked again within the hour (`notesTriedAt`). */
  notesFailed?: boolean;
  notesTriedAt?: string | null;
  /** The last check failed: `latest` and `notes` are the last ones known. */
  failedAt?: string | null;
}

export interface CheckOptions {
  url: string;
  notesUrl: string;
  /** The running version. */
  version: string;
  fetch?: typeof fetch;
  now?: Date;
}

const cut = (t: string) => (t.length > MAX_ITEM_CHARS ? `${t.slice(0, MAX_ITEM_CHARS - 1).trimEnd()}…` : t);
const onlyBefore = (v: VersionNotes): VersionNotes => ({ ...v, sections: v.sections.filter((x) => x.heading === BEFORE) });

/**
 * The versions after `from` up to `to`, newest first, with their notes: the newest MAX_VERSIONS whole, older ones with
 * «Prima di aggiornare» only; each point and section capped, and past MAX_NOTES_BYTES the other sections go, oldest
 * version first, before any «Prima di aggiornare».
 */
export function notesBetween(all: VersionNotes[], from: string, to: string): VersionNotes[] {
  let out = all
    .filter((v) => compareVersions(v.version, from) > 0 && compareVersions(v.version, to) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version))
    .map((v, i) => (i < MAX_VERSIONS ? v : onlyBefore(v)))
    .map((v) => ({ ...v, sections: v.sections.map((x) => ({ ...x, items: x.items.slice(0, MAX_ITEMS).map(cut) })) }));
  const size = () => Buffer.byteLength(JSON.stringify(out));
  for (let i = out.length - 1; i >= 0 && size() > MAX_NOTES_BYTES; i--) out[i] = onlyBefore(out[i]!);
  out = out.filter((v) => v.sections.length > 0);
  while (out.length > 1 && size() > MAX_NOTES_BYTES) out.pop();
  return out;
}

/** A time as ISO 8601 (UTC), or null. */
function isoTime(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** An https address of at most 500 characters, or null. */
function httpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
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

/**
 * One answer. At most one redirect, to an https address that is no literal private or reserved IP address (a renamed
 * repository still answers). A host name is not resolved here: https makes a name that points elsewhere fail its
 * certificate. The configured address itself is the operator's choice (an internal mirror is fine).
 */
async function get(f: typeof fetch, url: string, version: string, accept: string): Promise<string> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let target = url;
  for (let hop = 0; ; hop++) {
    // Nothing about this installation: no organisation, no counts; only the version in the User-Agent.
    const res = await f(target, { headers: { "user-agent": `m-ai-a/${version}`, accept }, redirect: "manual", signal });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (location) {
      await res.body?.cancel().catch(() => {});
      const next = new URL(location, target);
      if (hop >= 1) throw new Error("more than one redirect");
      if (next.protocol !== "https:" || refusedBeforeLookup(next, false)) throw new Error("redirect refused");
      target = next.href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${res.status}`);
    }
    return readCapped(res);
  }
}

/** The notes for customers of the versions after `version` up to `latest`; null when they could not be read. */
async function readNotes(f: typeof fetch, o: Pick<CheckOptions, "notesUrl" | "version">, latest: string, log?: Pick<Logger, "debug">): Promise<VersionNotes[] | null> {
  try {
    // The tag is the version as released, never the release's own text: no other path can be asked.
    const url = o.notesUrl.replaceAll("{tag}", `v${latest}`).replaceAll("{version}", latest);
    // What to do before updating is shown too: this update is still to make.
    return notesBetween(parseNotes(await get(f, url, o.version, "text/markdown, text/plain"), { before: true }), o.version, latest);
  } catch (err) {
    log?.debug({ err: (err as Error).message }, "update check: the notes could not be read");
    return null;
  }
}

/**
 * Asks the releases (and, when there is a newer version, its notes). Never throws: a failure is a check with no
 * `latest`. Notes that cannot be read leave the newer version known, without notes (`notesFailed`).
 */
export async function checkReleases(o: CheckOptions, log?: Pick<Logger, "debug">): Promise<UpdateCheck> {
  const f = o.fetch ?? fetch;
  const checkedAt = (o.now ?? new Date()).toISOString();
  let latest: string | null = null;
  let releaseUrl: string | null = null;
  let publishedAt: string | null = null;
  try {
    const body = JSON.parse(await get(f, o.url, o.version, "application/vnd.github+json, application/json")) as { tag_name?: unknown; version?: unknown; html_url?: unknown; published_at?: unknown };
    latest = releaseVersion(body.tag_name) ?? releaseVersion(body.version);
    releaseUrl = httpsUrl(body.html_url);
    publishedAt = isoTime(body.published_at);
  } catch (err) {
    log?.debug({ err: (err as Error).message }, "update check: the releases could not be read");
  }
  // Every field, as readUpdateCheck gives them back.
  const base = { checkedAt, from: o.version, releaseUrl, publishedAt, notesFailed: false, notesTriedAt: null, failedAt: null };
  if (!latest) return { ...base, latest: null, notes: [], failedAt: checkedAt };
  if (compareVersions(latest, o.version) <= 0) return { ...base, latest, notes: [] };
  const notes = await readNotes(f, o, latest, log);
  return { ...base, latest, notes: notes ?? [], notesFailed: notes === null, notesTriedAt: checkedAt };
}

/** The stored check, or null when none was made (or it is unreadable). */
export async function readUpdateCheck(sql: Tx): Promise<UpdateCheck | null> {
  const [row] = await sql<{ value: Partial<UpdateCheck> }[]>`SELECT value FROM instance_settings WHERE key = ${UPDATE_CHECK_KEY}`;
  const v = row?.value;
  if (!v || typeof v.checkedAt !== "string" || typeof v.from !== "string") return null;
  return {
    checkedAt: v.checkedAt,
    latest: releaseVersion(v.latest),
    notes: Array.isArray(v.notes) ? v.notes : [],
    from: v.from,
    releaseUrl: httpsUrl(v.releaseUrl),
    publishedAt: isoTime(v.publishedAt),
    notesFailed: v.notesFailed === true,
    notesTriedAt: typeof v.notesTriedAt === "string" ? v.notesTriedAt : null,
    failedAt: typeof v.failedAt === "string" ? v.failedAt : null,
  };
}

/** Whether the stored check still holds for `version` at `now`. */
export const checkHolds = (c: UpdateCheck | null, version: string, now: Date): boolean =>
  !!c && c.from === version && now.getTime() - Date.parse(c.checkedAt) >= 0 && now.getTime() - Date.parse(c.checkedAt) < CHECK_EVERY_MS;

const save = (sql: Sql, c: UpdateCheck) =>
  // Saved by the server itself: no person, no tenant.
  sql`
    INSERT INTO instance_settings (key, value, updated_at, updated_by, updated_by_tenant)
    VALUES (${UPDATE_CHECK_KEY}, ${sql.json(c as never)}, now(), NULL, NULL)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = NULL, updated_by_tenant = NULL`;

/**
 * Checks when the stored answer no longer holds (a day old, another version asked, none yet) and stores the new one; a
 * failed check keeps what the last one of this version found, so the notice stays. Notes that could not be read are
 * asked again within the hour. Run under a maintenance lock, so one instance at a time; returns what is stored now.
 */
export async function refreshUpdateCheck(sql: Sql, o: CheckOptions, log?: Pick<Logger, "debug" | "info">): Promise<UpdateCheck> {
  const now = o.now ?? new Date();
  const stored = await readUpdateCheck(sql);
  if (stored && checkHolds(stored, o.version, now)) {
    const tried = Date.parse(stored.notesTriedAt ?? stored.checkedAt);
    if (!stored.notesFailed || !stored.latest || now.getTime() - tried < NOTES_RETRY_MS) return stored;
    const notes = await readNotes(o.fetch ?? fetch, o, stored.latest, log);
    const next: UpdateCheck = notes ? { ...stored, notes, notesFailed: false, notesTriedAt: now.toISOString() } : { ...stored, notesTriedAt: now.toISOString() };
    await save(sql, next);
    return next;
  }
  const fresh = await checkReleases({ ...o, now }, log);
  let next = fresh;
  if (!fresh.latest) {
    // Once a day at most (the failure holds for the day): why no newer version shows, for whoever runs the server.
    log?.info("update check: the releases could not be read (proxy: HTTPS_PROXY and NODE_USE_ENV_PROXY=1; off: UPDATE_CHECK=false)");
    if (stored?.latest && stored.from === o.version) next = { ...stored, checkedAt: fresh.checkedAt, failedAt: fresh.checkedAt };
  }
  await save(sql, next);
  return next;
}

/** The newer version to offer, from a check made by this version; null when there is none. */
export function availableUpdate(
  c: UpdateCheck | null,
  version: string,
): { version: string; notes: VersionNotes[]; notesMissing: boolean; releaseUrl: string | null } | null {
  if (!c?.latest || c.from !== version || compareVersions(c.latest, version) <= 0) return null;
  return { version: c.latest, notes: c.notes, notesMissing: c.notes.length === 0, releaseUrl: c.releaseUrl ?? null };
}

/**
 * The command shown with a new version: UPDATE_COMMAND with `{version}` replaced; null when none is set. Quotes around
 * the whole of it are taken off (a .env that a shell reads too has them; Docker Compose takes them off already).
 */
export function updateCommand(template: string | undefined, version: string): string | null {
  const t = template?.trim().replace(/^'(.*)'$/s, "$1").replace(/^"(.*)"$/s, "$1").trim();
  return t ? t.replaceAll("{version}", version) : null;
}

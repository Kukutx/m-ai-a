/**
 * Knowledge sources in words, as the classic console says them (views/knowledge.js): their kinds, states, update
 * intervals and who may read them; why a sync failed (C08: the server's code, never its English sentence, which
 * stays under "Technical details"); why a file was not added or an API or a feed could not be read.
 */
import { KNOWLEDGE_FILE_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_BYTES, KNOWLEDGE_UPLOAD_MAX_FILES, type KnowledgeSource, type SourceSyncError } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { unparted } from "@m-ai-a/ui/lib/moment";
import { isOne } from "../../words";

type Words = Pick<I18n, "t" | "lang">;
export type SourceType = KnowledgeSource["type"];

/** The kinds of source, in the order the form offers them. */
export const SOURCE_TYPES: readonly [SourceType, string][] = [
  // Short enough to show whole in the select on a phone with large text (390 px at 125 %); the hint says the rest.
  ["website", msg("Website")],
  ["sitemap", msg("Sitemap or llms.txt")],
  ["url", msg("Single page")],
  ["api", msg("API (JSON)")],
  ["suggestions", msg("Suggested questions")],
  ["manual", msg("Uploaded files")],
  ["answers", msg("Verified answers")],
];
export const typeLabel = (t: I18n["t"], type: string): string => {
  const found = SOURCE_TYPES.find(([v]) => v === type);
  return found ? t(found[1]) : type;
};

/** Sources filled from the console or the API, never crawled. */
export const isPushed = (type: string): boolean => type === "manual" || type === "answers";
/** Sources the server reads with stored request headers: adding, changing and testing one needs config:write. */
export const readsWithHeaders = (type: string): boolean => type === "api" || type === "suggestions";
/** A feed's items are suggested questions, not documents. */
export const isFeed = (type: string): boolean => type === "suggestions";

export const STATUS: Record<KnowledgeSource["status"], string> = {
  idle: msg("ready"),
  queued: msg("queued"),
  running: msg("updating"),
  succeeded: msg("up to date"),
  failed: msg("update failed"),
};

/** The last sync read the source only in part: a reason other than the pages found gone it removed (as Overview counts). */
export const readInPart = (s: Pick<KnowledgeSource, "syncNotes">): boolean => (s.syncNotes ?? []).some((n) => n.code !== "gone_removed");
export const busy = (s: Pick<KnowledgeSource, "status">): boolean => s.status === "queued" || s.status === "running";

/** The badge of a source: its state, or amber when a sync kept what it did not reach (the line under it says why). */
export function statusBadge(t: I18n["t"], s: KnowledgeSource): { text: string; tone: "success" | "warning" | "attention" | "neutral" } {
  if (s.status === "succeeded" && s.shorterList) return { text: t("list to accept"), tone: "warning" };
  if (s.status === "succeeded" && readInPart(s)) return { text: t("updated in part"), tone: "warning" };
  // A failed sync needs a person: the kit's status for that (design: success, warning, attention, neutral).
  const tone = s.status === "succeeded" ? "success" : s.status === "failed" ? "attention" : s.status === "idle" ? "neutral" : "warning";
  return { text: t(STATUS[s.status]), tone };
}

/**
 * When a source was last read, as her screen says it: "today, 09:44", "yesterday, 18:02", else the day ("11/12/2026").
 * A dash for never.
 */
export function shortWhen(lang: string, iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const dayOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayOf(now) - dayOf(d)) / 86_400_000);
  if (days === 0 || days === 1) {
    const day = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-days, "day");
    return unparted(`${day}, ${d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" })}`);
  }
  return d.toLocaleDateString(lang, { year: "numeric", month: "numeric", day: "numeric" });
}

/** The choices of "Keep in sync" (C07: in words, never "every 168 hours"). */
export const SYNC_OPTIONS: readonly [number, string][] = [
  [0, msg("Only when I click Sync")],
  [6, msg("Every 6 hours")],
  [24, msg("Daily")],
  [168, msg("Weekly")],
];
/** A feed's items show for 7 days after a read: the server wants it read again a day before (144 hours at most). */
export const FEED_MAX_SYNC_HOURS = 144;
/** A new source is read again daily, as the manual recommends; "Sync" stays available. */
export const DEFAULT_SYNC_HOURS = 24;

/** An interval in words: "Daily", "Weekly", "Every 6 hours", "Every 2 days"; "Manual" for none. */
export function syncInterval({ t, lang }: Words, hours: number | null | undefined): string {
  if (!hours) return t("Manual");
  if (hours === 24) return t("Daily");
  if (hours === 168) return t("Weekly");
  if (hours % 168 === 0) return t("Every {0} weeks", hours / 168);
  if (hours % 24 === 0) return t("Every {0} days", hours / 24);
  return isOne(lang, hours) ? t("Every hour") : t("Every {0} hours", hours);
}

/** The choices of Keep in sync for a source, its current interval included; a feed is never read weekly. */
export function syncChoices(w: Words, current: number | null | undefined, feed: boolean): [number, string][] {
  const offered = (feed ? SYNC_OPTIONS.filter(([v]) => v <= FEED_MAX_SYNC_HOURS) : SYNC_OPTIONS).map(([v, l]) => [v, w.t(l)] as [number, string]);
  const now = current ?? 0;
  return offered.some(([v]) => v === now) ? offered : [...offered, [now, syncInterval(w, now)]];
}

export type AccessChoice = "public" | "users" | "groups";
/** Who may read a source (C07): everyone, anyone signed in, or only some groups. */
export function accessChoice(access: readonly string[]): AccessChoice {
  if (access.length === 1 && access[0] === "public") return "public";
  if (access.length === 1 && access[0] === "users") return "users";
  return "groups";
}
/** Comma- or space-separated tags, each once. */
export const tagList = (text: string): string[] => [...new Set(text.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];

/** Who may read a source, in words. */
export function accessText(t: I18n["t"], access: readonly string[]): string {
  const choice = accessChoice(access);
  if (choice === "public") return t("Everyone");
  if (choice === "users") return t("Anyone signed in");
  return t("Access groups: {0}", access.join(", "));
}

/** The name a new source takes from its address (as Quick setup): the host without "www.", and the path when there is one. */
export function nameFromAddress(url: string): string {
  try {
    const u = new URL(url.trim());
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return "";
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`.slice(0, 200);
  } catch {
    return "";
  }
}

export interface SyncProblem {
  said: string;
  todo?: string;
  url?: string;
}

/** Why the last sync failed, in words with what to do (C08); null when the server gave no code. */
export function syncProblem({ t, lang }: Words, e: SourceSyncError | null | undefined, type: string): SyncProblem | null {
  if (!e) return null;
  const n = (v: number) => Number(v ?? 0).toLocaleString(lang);
  const headers = readsWithHeaders(type);
  switch (e.code) {
    case "site_unreachable": {
      const url = e.params.url;
      switch (e.params.reason) {
        case "timeout":
          return { said: t("The address did not answer in time."), todo: t("Sync again later; if it keeps happening, ask whoever runs the site."), url };
        case "refused":
          return { said: t("The address refused the connection."), todo: t("Check the address (Edit); if it is right, ask whoever runs the site."), url };
        case "not_found":
          return { said: t("The address does not exist: its name was not found."), todo: t("Check the address (Edit)."), url };
        case "lookup_failed":
          return { said: t("The name of the address could not be looked up for now."), todo: t("Sync again later."), url };
        case "closed":
          return { said: t("The address closed the connection before answering."), todo: t("Sync again later; if it keeps happening, ask whoever runs the site."), url };
        case "no_route":
          return { said: t("The address cannot be reached from this server."), todo: t("Check that the site is public; if it is, ask whoever manages this server."), url };
        case "tls":
          return { said: t("The secure connection failed: the certificate of the site is not valid."), todo: t("Ask whoever runs the site to renew or fix its certificate."), url };
        default:
          return { said: t("The address could not be reached."), todo: t("Check the address (Edit); if it is right, sync again later."), url };
      }
    }
    case "private_network":
      return { said: t("The address is on a private or local network, which this server does not read."), todo: t("Ask whoever manages the server to allow it."), url: e.params.url };
    case "reserved_address":
      return { said: t("The address is reserved for the server's own services and is never read."), todo: t("Enter the address of the site, the API or the feed (Edit)."), url: e.params.url };
    case "address_not_allowed":
      return e.params.reason === "credentials"
        ? { said: t("The address, or one the site sent the sync on to, has a user name and password in it, which are never sent."), todo: t("Enter the address without them (Edit): a site that needs a sign-in cannot be read this way.") }
        : { said: t("The address, or one the site sent the sync on to, is not a web address (http or https)."), todo: t("Check the address (Edit); if it is right, ask whoever runs the site.") };
    case "http_status": {
      const { status, url } = e.params;
      if (status === 401 || status === 403)
        return { said: t("The address refused access (error {0}).", status), todo: headers ? t("Check the headers with the API key or token (Edit).") : t("Check that the page is public."), url };
      if (status === 404 || status === 410) return { said: t("The address was not found (error {0}).", status), todo: t("Check the address (Edit); if the site moved it, enter the new one."), url };
      if (status >= 500) return { said: t("The server there answered with error {0}.", status), todo: t("Sync again later; if it keeps happening, tell whoever runs the site."), url };
      return { said: t("The address answered with error {0}.", status), todo: t("Check the address (Edit)."), url };
    }
    case "robots_unreachable":
      return {
        said: t("The site's robots.txt answered with error {0}, so its rules are unknown and no page was read.", e.params.status),
        todo: t("Sync again later; if it keeps happening, tell whoever runs the site."),
        url: e.params.url,
      };
    case "throttled":
      return { said: t("The address kept asking to wait (error {0}), also after the sync waited and tried again.", e.params.status), todo: t("Sync again later, or less often.") };
    case "no_pages":
      return e.params.failed
        ? {
            said: isOne(lang, e.params.failed) ? t("No page could be read: 1 failed.") : t("No page could be read: {0} failed, for different reasons.", n(e.params.failed)),
            todo: t("Check the address (Edit); if it is right, sync again later."),
          }
        : { said: t("The pages read have no text to keep: too short, marked not to be indexed, or not documents."), todo: t("Check the address (Edit): it should lead to pages with text.") };
    case "not_json":
      return { said: t("The address did not return JSON."), todo: t("Check that it is the API's address, not a web page (Edit).") };
    case "items_not_found":
      return {
        said: e.params.path ? t("No list of items was found at the items path {0}.", e.params.path) : t("The response is not a list of items."),
        todo: t("Check the items path (Edit); leave it empty when the response is the list itself."),
      };
    case "no_text":
      return { said: t("{0} of {1} items have no text in the content fields, so nothing was changed.", n(e.params.items), n(e.params.total)), todo: t("Check the content fields (Edit): the API may have renamed them.") };
    case "list_empty":
      return {
        said:
          e.params.listedBy === "sitemap"
            ? t("The sitemap listed no pages, so nothing was removed.")
            : e.params.listedBy === "llms_txt"
              ? t("llms.txt listed no pages, so nothing was removed.")
              : t("The API listed no items, so nothing was removed."),
      };
    case "list_incomplete":
      return { said: t("A page of the list could not be read, and the pages read listed nothing: nothing was changed."), todo: t("Sync again later.") };
    case "feed_empty":
      return { said: t("The feed answered no items, so its last items were kept."), todo: t("Sync again later; if it stays empty, ask whoever runs the feed.") };
    case "feed_no_text":
      return { said: t("None of the {0} items has a text in the field {1}, so the last items were kept.", n(e.params.items), e.params.field), todo: t("Check the text field (Edit).") };
    case "settings_missing":
      return { said: t("The source has no address or settings to read it with."), todo: t("Enter them (Edit).") };
    case "headers_unreadable":
      return { said: t("The saved headers cannot be read: they were saved under another server key."), todo: t("Enter them again (Edit).") };
    case "headers_need_https":
      return { said: t("Headers are set and the address starts with http://, so they would travel unencrypted: nothing was sent."), todo: t("Use the https:// address (Edit).") };
    case "stopped":
      return { said: t("The sync stopped before it finished."), todo: t("Sync again; for a very large source, lower the page limit.") };
    default:
      return null;
  }
}

/** Why one uploaded file was not added, by the server's code; null for an unknown code. */
export function uploadProblem(t: I18n["t"], r: { code?: string | null; limit?: number; pageLimits?: unknown }, bytes: (n: number) => string): string | null {
  switch (r.code) {
    case "file_type":
      return t("This kind of file is not accepted, or its content does not match its name.");
    case "file_empty":
      return t("The file is empty.");
    case "file_unreadable":
      return t("The file could not be read: it may be damaged or protected by a password, or have no text in it.");
    case "file_too_large":
      if (r.pageLimits) return t("The file has too much content to read whole: split it into smaller files.");
      return r.limit ? t("The file is too large (at most {0}).", bytes(r.limit)) : t("The file is too large.");
    case "busy":
      return t("The server is busy. Try again in a moment.");
    default:
      return null;
  }
}

/** Why the files chosen cannot be sent in one upload, in the classic console's words (views/knowledge.js); undefined when they can. */
export function filesProblem(t: I18n["t"], files: readonly File[], bytes: (n: number) => string): string | undefined {
  if (files.length > KNOWLEDGE_UPLOAD_MAX_FILES) return t("At most {0} files at a time: {1} are chosen.", KNOWLEDGE_UPLOAD_MAX_FILES, files.length);
  const large = files.filter((f) => f.size > KNOWLEDGE_FILE_MAX_BYTES).map((f) => f.name);
  if (large.length) return t("Files over {0} are not accepted: {1}", bytes(KNOWLEDGE_FILE_MAX_BYTES), large.slice(0, 3).join(", ") + (large.length > 3 ? ", …" : ""));
  const all = files.reduce((sum, f) => sum + f.size, 0);
  // Rounded up: never «at most 100 MB: 100 MB are chosen».
  const MB = 1024 * 1024;
  return all > KNOWLEDGE_UPLOAD_MAX_BYTES ? t("At most {0} at a time: the files chosen are {1} in all.", bytes(KNOWLEDGE_UPLOAD_MAX_BYTES), bytes(Math.ceil(all / MB) * MB)) : undefined;
}

/** Why reading an API or a feed failed in a test (its code; `seconds`: the test's time limit); null for an unknown code. */
export function readProblem(t: I18n["t"], code: unknown, status: unknown, seconds: unknown): string | null {
  switch (code) {
    case "http_error":
      if (status === 429 || status === 503) return t("The API asked to wait (error {0}): try the test again later. A sync waits and tries again.", status);
      return status === 401 || status === 403
        ? t("The API refused access (error {0}): check the headers with the API key or token.", status)
        : t("The API answered with error {0}: check the address.", status ?? "?");
    case "not_json":
      return t("The address did not return JSON: check that it is the API's address, not a web page.");
    case "unreachable":
      return t("The API could not be reached: check the address.");
    case "timeout":
      return seconds ? t("The API did not answer within {0} seconds, the longest a test waits. A sync waits longer.", seconds) : t("The API did not answer in time.");
    case "blocked_address":
      return t("This address is on a private or local network, which this server may not call. Ask whoever manages the server to allow it.");
    case "items_not_found":
      return t("No list was found at the items path: check it (leave it empty when the response is the list itself).");
    default:
      return null;
  }
}

/** Why an item of a feed is not used, by the server's code. */
export const FEED_SKIPS: Record<string, string> = {
  no_text: msg("no text"),
  too_short: msg("shorter than 3 characters"),
  too_long: msg("longer than 120 characters"),
  personal_data: msg("looks like personal data"),
  duplicate: msg("listed already"),
};

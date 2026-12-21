/**
 * The source form as data: what it starts with (a new source, or a saved one), what it sends (POST or PATCH), and,
 * after "someone else saved meanwhile", the saved source with this person's own changes put back on it (C15).
 */
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { accessChoice, DEFAULT_SYNC_HOURS, FEED_MAX_SYNC_HOURS, isFeed, isPushed, tagList, type AccessChoice, type SourceType } from "./sourceWords";

export type Pagination = "none" | "page" | "offset" | "cursor" | "nextUrl";

export interface ApiForm {
  headers: string;
  itemsPath: string;
  title: string;
  body: string;
  id: string;
  url: string;
  published: string;
  modified: string;
  eventDate: string;
  eventEnd: string;
  eventsUrl: string;
  bodyFormat: "text" | "markdown" | "html";
  dateOrder: "dmy" | "mdy";
  template: string;
  urlTemplate: string;
  pagination: Pagination;
  param: string;
  sizeParam: string;
  size: string;
  cursorPath: string;
  nextPath: string;
}

export interface FeedForm {
  headers: string;
  itemsPath: string;
  text: string;
  language: string;
  rank: string;
  url: string;
  id: string;
  fallback: string;
  nextPath: string;
}

export interface SourceForm {
  type: SourceType;
  name: string;
  description: string;
  url: string;
  access: AccessChoice;
  groups: string;
  maxPages: string;
  sync: number;
  api: ApiForm;
  feed: FeedForm;
}

type Settings = NonNullable<KnowledgeSource["config"]>;
type FeedSettings = NonNullable<KnowledgeSource["feed"]>;

export function apiForm(c: Partial<Settings> | null | undefined): ApiForm {
  const fields: Partial<Settings["fields"]> = c?.fields ?? {};
  const p: Partial<Settings["pagination"]> = c?.pagination ?? { type: "none" };
  return {
    headers: "",
    itemsPath: c?.itemsPath ?? "",
    title: fields.title ?? "",
    body: Array.isArray(fields.body) ? fields.body.join(", ") : (fields.body ?? ""),
    id: fields.id ?? "",
    url: fields.url ?? "",
    published: fields.published ?? "",
    modified: fields.modified ?? "",
    eventDate: fields.eventDate ?? "",
    eventEnd: fields.eventEnd ?? "",
    eventsUrl: c?.eventsUrl ?? "",
    bodyFormat: c?.bodyFormat ?? "text",
    dateOrder: c?.dateOrder ?? "dmy",
    template: c?.template ?? "",
    urlTemplate: c?.urlTemplate ?? "",
    pagination: (p.type ?? "none") as Pagination,
    param: p.param ?? "",
    sizeParam: p.sizeParam ?? "",
    size: p.size ? String(p.size) : "",
    cursorPath: p.cursorPath ?? "",
    nextPath: p.nextPath ?? "",
  };
}

/** A feed's settings; a new one starts with the defaults that read a content_feed feed. */
export function feedForm(c: FeedSettings | null | undefined, saved: boolean): FeedForm {
  const fields: Partial<FeedSettings["fields"]> = c?.fields ?? {};
  return {
    headers: "",
    itemsPath: c?.itemsPath ?? "items",
    text: fields.text ?? "title",
    language: fields.language ?? "lang",
    rank: fields.rank ?? "data.rank",
    url: fields.url ?? "data.target.url",
    id: fields.id ?? "id",
    fallback: c?.language ?? "",
    nextPath: c?.pagination?.type === "nextUrl" ? (c.pagination.nextPath ?? "") : saved ? "" : "next",
  };
}

export function newSourceForm(): SourceForm {
  return {
    type: "website",
    name: "",
    description: "",
    url: "",
    access: "public",
    groups: "",
    maxPages: "200",
    sync: DEFAULT_SYNC_HOURS,
    api: apiForm(null),
    feed: feedForm(null, false),
  };
}

export function sourceFormOf(s: KnowledgeSource): SourceForm {
  const access = accessChoice(s.access);
  return {
    type: s.type,
    name: s.name,
    description: s.description ?? "",
    url: s.url ?? "",
    access,
    groups: access === "groups" ? s.access.join(", ") : "",
    maxPages: String(s.maxPages),
    sync: s.syncIntervalHours ?? 0,
    api: apiForm(s.config),
    feed: feedForm(s.feed, true),
  };
}

/** A kind's sizing as typed. */
export interface Sizing {
  maxPages: string;
  sync: number;
}
/** The sizing each kind left behind when the type was changed: a feed's, and the other types'. */
export type SizingDrafts = Partial<Record<"feed" | "other", Sizing>>;
const sizingKind = (type: string): "feed" | "other" => (isFeed(type) ? "feed" : "other");

/**
 * The form for another type. A feed reads at most 100 items and is never read weekly; its sizing is kept apart from
 * the other types' (`drafts`, held by the dialog), so going through a feed and back leaves a site's pages and sync as
 * they were typed (views/knowledge.js sizingDrafts).
 */
export function withType(f: SourceForm, type: SourceType, drafts: SizingDrafts = {}): SourceForm {
  const from = sizingKind(f.type);
  const to = sizingKind(type);
  let { maxPages, sync } = f;
  if (from !== to) {
    drafts[from] = { maxPages, sync };
    const draft = drafts[to];
    if (draft) ({ maxPages, sync } = draft);
  }
  const feed = to === "feed";
  return {
    ...f,
    type,
    maxPages: feed && Number(maxPages) > 100 ? "100" : maxPages,
    sync: feed && sync > FEED_MAX_SYNC_HOURS ? DEFAULT_SYNC_HOURS : sync,
  };
}

/** Headers typed as JSON, or an error the form shows on the field. */
export function parseHeaders(text: string): { ok: true; value: Record<string, string> | undefined } | { ok: false } {
  if (!text.trim()) return { ok: true, value: undefined };
  try {
    const v: unknown = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v) || Object.values(v).some((x) => typeof x !== "string")) return { ok: false };
    return { ok: true, value: v as Record<string, string> };
  } catch {
    return { ok: false };
  }
}

const opt = <K extends string>(k: K, v: string): Partial<Record<K, string>> => (v.trim() ? ({ [k]: v.trim() } as Record<K, string>) : {});
const PAGED: readonly Pagination[] = ["page", "offset", "cursor"];

/** The `config` of an api source, as the server takes it (headers only when typed: left out, the stored ones stay). */
export function apiValue(a: ApiForm, headers: Record<string, string> | undefined) {
  const body = tagListKeepOrder(a.body);
  return {
    itemsPath: a.itemsPath.trim(),
    fields: {
      title: a.title.trim(),
      body: body.length === 1 ? body[0]! : body,
      ...opt("id", a.id),
      ...opt("url", a.url),
      ...opt("published", a.published),
      ...opt("modified", a.modified),
      ...opt("eventDate", a.eventDate),
      ...opt("eventEnd", a.eventEnd),
    },
    bodyFormat: a.bodyFormat,
    dateOrder: a.dateOrder,
    ...opt("template", a.template),
    ...opt("eventsUrl", a.eventsUrl),
    ...opt("urlTemplate", a.urlTemplate),
    pagination: {
      type: a.pagination,
      ...(PAGED.includes(a.pagination) ? { ...opt("param", a.param), ...opt("sizeParam", a.sizeParam), ...(a.size.trim() ? { size: Number(a.size) } : {}) } : {}),
      ...(a.pagination === "cursor" ? opt("cursorPath", a.cursorPath) : {}),
      ...(a.pagination === "nextUrl" ? opt("nextPath", a.nextPath) : {}),
    },
    ...(headers ? { headers } : {}),
  };
}

/** The `feed` of a suggestions source, as the server takes it. */
export function feedValue(f: FeedForm, headers: Record<string, string> | undefined) {
  return {
    itemsPath: f.itemsPath.trim(),
    fields: { text: f.text.trim(), language: f.language.trim(), rank: f.rank.trim(), url: f.url.trim(), id: f.id.trim() },
    ...(f.fallback.trim() ? { language: f.fallback.trim().toLowerCase() } : {}),
    pagination: f.nextPath.trim() ? { type: "nextUrl" as const, nextPath: f.nextPath.trim() } : { type: "none" as const },
    ...(headers ? { headers } : {}),
  };
}

/** Field names, comma-separated, in the order written (the content fields are joined in that order). */
function tagListKeepOrder(text: string): string[] {
  return text
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export function accessValue(f: SourceForm): string[] {
  return f.access === "groups" ? tagList(f.groups) : [f.access];
}

/** The body of POST /sources. */
export function createBody(f: SourceForm, headers: Record<string, string> | undefined) {
  const pushed = isPushed(f.type);
  return {
    name: f.name.trim(),
    // A feed has no description (its field is hidden): one typed for another type stays in the form, unsent.
    description: isFeed(f.type) ? null : f.description.trim() || null,
    type: f.type,
    url: pushed ? null : f.url.trim(),
    access: isFeed(f.type) ? ["public"] : accessValue(f),
    // No page limit for documents added by hand or by the API (the field is hidden): the server's own.
    ...(pushed ? {} : { maxPages: Number(f.maxPages) || 200 }),
    syncIntervalHours: pushed ? null : f.sync || null,
    ...(f.type === "api" ? { config: apiValue(f.api, headers) } : {}),
    ...(f.type === "suggestions" ? { feed: feedValue(f.feed, headers) } : {}),
  };
}

/** The body of PATCH /sources/{id}: the fields this kind of source has (`revision`: the one read, when the server gives one). */
export function patchBody(f: SourceForm, headers: Record<string, string> | undefined, revision: number | undefined) {
  const crawled = !isPushed(f.type);
  return {
    name: f.name.trim(),
    // A feed's items are public suggestions: no description for search, no access groups.
    ...(isFeed(f.type) ? {} : { description: f.description.trim() || null, access: accessValue(f) }),
    ...(crawled ? { url: f.url.trim(), maxPages: Number(f.maxPages), syncIntervalHours: f.sync || null } : {}),
    ...(f.type === "api" ? { config: apiValue(f.api, headers) } : {}),
    ...(f.type === "suggestions" ? { feed: feedValue(f.feed, headers) } : {}),
    ...(revision !== undefined ? { revision } : {}),
  };
}

/**
 * After someone else saved the source: the saved values, with every field this person changed since the form opened
 * put back (C15, "Reload and keep my changes"). Also the fields both changed keep this person's value: they see it.
 */
export function keepMyChanges(opened: SourceForm, mine: SourceForm, saved: SourceForm): SourceForm {
  const pick = <T extends object>(o: T, m: T, s: T): T => {
    const out = { ...s };
    for (const k of Object.keys(m) as (keyof T)[]) {
      const a = o[k];
      const b = m[k];
      if (a && b && typeof a === "object" && typeof b === "object") out[k] = pick(a as object, b as object, s[k] as object) as T[keyof T];
      else if (a !== b) out[k] = b;
    }
    return out;
  };
  return pick(opened, mine, saved);
}

/** Whether the form holds changes not saved yet. */
export const changed = (a: SourceForm, b: SourceForm): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** The revision of a source, once the server gives one (the revision check of plan §20). */
export const revisionOf = (s: unknown): number | undefined => {
  const r = (s as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

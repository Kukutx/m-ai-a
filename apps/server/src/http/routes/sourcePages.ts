/**
 * The pages of a knowledge source (1.0.59): reading what the assistant has read of one, leaving pages and folders out of
 * the answers and putting them back. Reading needs `config:read`, changing `knowledge:write` (auth/permissions.ts). A
 * person limited to some sites reads the sources their sites answer from, and changes only those no other site uses;
 * who may only look, and support, see the sources every visitor may read (knowledge/leftOut.ts, sourceRights).
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { isTimeZone, KnowledgeDocumentText, LeaveOutInput, LeftOutResult, SourceFolders, SourcePageFilter, SourcePageList, TIME_ZONE_HINT } from "@m-ai-a/protocol";
import { can } from "../../auth/permissions.js";
import { getSource, queueSourceSync, type SourceRow } from "../../db/store.js";
import {
  hasFolders,
  hasPages,
  LEFT_OUT_FOLDERS_MAX,
  leaveOutFolder,
  leaveOutPage,
  putBackFolder,
  putBackPage,
  shown,
  sourceRights,
  type FolderRefusal,
  type PageLeftOut,
  type PageRef,
} from "../../knowledge/leftOut.js";
import { CITED_DAYS, pagesCited } from "../../knowledge/pagesCited.js";
import { foldersOf, listPages, pageText } from "../../knowledge/sourcePages.js";
import { badRequest, forbidden, notFound } from "../../lib/errors.js";
import { sourceChanged } from "../../suggestions/queue.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const PagesQuery = z.object({
  show: SourcePageFilter.default("all"),
  /** Every word is in the title or the address. */
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  /** Counts the answers of the last days that cite each page; whole days in `tz`. */
  days: z.coerce.number().int().min(1).max(365).optional(),
  tz: z.string().max(64).refine(isTimeZone, { message: TIME_ZONE_HINT, params: { reason: "time_zone" } }).default("UTC"),
});
const PutBackQuery = z.object({
  documentId: z.string().min(1).max(64).optional(),
  externalId: z.string().min(1).max(2000).optional(),
  /** As the source lists it (`leftOutFolders`). */
  folder: z.string().min(1).max(2000).optional(),
});

/** Why a folder was refused, in the API's words; clients word `details.reason`. */
const REFUSED: Record<FolderRefusal["problem"], string> = {
  not_a_folder: "this is not a folder of a site: give its path (/archive/) or its address, without * inside",
  is_a_page: "this address has a query, so it is one page and not a folder: leave out that page",
  other_site: "this address is of a site the source does not read",
  whole_site: "this is the whole site: delete the source, or take it off the assistant",
  holds_start: "this folder holds the address the source starts from, which every sync reads",
  too_long: "the folder's path is too long",
  too_many: `at most ${LEFT_OUT_FOLDERS_MAX} folders of a source can be left out`,
  nothing_left: "no page of the source would be left: delete the source, or take it off the assistant",
};

const LEFT_OUT = "/v1/admin/sources/{id}/left-out";
/** The text of one document; the details of an answer ask whether the caller may open it. */
export const DOCUMENT_TEXT = "/v1/admin/sources/{id}/documents/{docId}";

export function sourcePageRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin";
  const tid = (c: Context<AppEnv>) => c.get("tenantId");

  /** The source, when the caller may read its pages, and what they may do with it. */
  const readable = async (c: Context<AppEnv>): Promise<{ src: SourceRow; edit: boolean; canChange: boolean }> => {
    const src = await getSource(sql, tid(c), param(c, "id"));
    const actor = c.get("actor");
    const rights = src && (await sourceRights(sql, tid(c), [src.id], actor)).get(src.id);
    if (!src || !rights?.read) throw notFound("source");
    const canChange = hasPages(src.type) && rights.edit && can(actor, "knowledge:write") && (actor.allows?.("POST", LEFT_OUT) ?? true);
    return { src, edit: rights.edit, canChange };
  };

  /** The source whose pages the caller may leave out. */
  const changeable = async (c: Context<AppEnv>): Promise<SourceRow> => {
    const { src, edit } = await readable(c);
    if (!hasPages(src.type)) throw badRequest(`${src.type} sources have no pages to leave out`, { reason: "no_pages" });
    if (!edit) throw forbidden("an assistant outside the sites you work on uses this source: only people who work on every site can change it", { reason: "site_scope" });
    return src;
  };

  const pageRef = (v: { documentId?: string | undefined; externalId?: string | undefined }): PageRef => (v.documentId !== undefined ? { documentId: v.documentId } : { externalId: v.externalId! });

  /** Records and answers a page left out or put back; what the suggested questions rest on is checked again. */
  const pageChanged = async (c: Context<AppEnv>, src: SourceRow, r: PageLeftOut) => {
    const also = r.alsoIn.map((x) => x.id);
    c.set("auditChanges", { title: r.title.slice(0, 200), page: shown(r.externalId), ...(also.length ? { alsoIn: also } : {}), ...(r.alsoHere.length ? { alsoHere: r.alsoHere.map(shown) } : {}), ...(r.changed ? {} : { unchanged: true }) });
    if (r.changed) for (const id of [src.id, ...also]) await sourceChanged(sql, tid(c), id);
    return c.json({ kind: "page" as const, externalId: r.externalId, title: r.title, leftOut: r.leftOut, folder: r.folder, alsoIn: r.alsoIn, alsoHere: r.alsoHere });
  };

  route(app, {
      method: "get", path: "/v1/admin/sources/{id}/pages", tag: A, summary: "List the pages of a source, with those left out",
      description:
        "By title, `limit` at a time. `show` lists all of them, those answers use, or those left out: these include pages the source no longer holds, " +
        "whose mark stays until they are put back. `q` keeps those with every word of it in the title or the address, in any order, whatever the capitals and accents. With `days` each says how many answers of that period cite it and when the last did (`cited` gives the time really counted), " +
        `and \`show\` also lists those cited, the most cited first, or those of the pages in use that were never cited (${CITED_DAYS} days when not given). ` +
        "Only the assistants' finished answers to visitors count, each once; for a person limited to some sites, only those given there. 404 for a person limited to some sites when no assistant of theirs answers from the source, " +
        "and, for a role that may not change sources and for a support session, when not every visitor may read it.",
      auth: "admin", query: PagesQuery, response: { status: 200, schema: SourcePageList },
    },
    async (c, { query }) => {
      const { src, canChange } = await readable(c);
      const days = query.days ?? (query.show === "cited" || query.show === "never_cited" ? CITED_DAYS : null);
      const cited = days ? await pagesCited(sql, tid(c), src.id, { days, tz: query.tz, sites: c.get("actor").widgetScope ?? null, defaultRetentionDays: s.cfg.DEFAULT_RETENTION_DAYS }) : null;
      return c.json({ ...(await listPages(sql, tid(c), src, query, cited)), hasFolders: hasFolders(src.type), canChange, cited: cited?.period ?? null });
    });

  route(app, {
      method: "get", path: DOCUMENT_TEXT, tag: A, summary: "Read what the assistant has read of a page",
      description:
        "The page's text as stored, by section, in plain text: links keep their words, nothing of the page's HTML is there. 404 as for the list of pages.",
      auth: "admin", response: { status: 200, schema: KnowledgeDocumentText },
    },
    async (c) => {
      const { src, canChange } = await readable(c);
      const page = await pageText(sql, tid(c), src, param(c, "docId"), c.get("actor"));
      if (!page) throw notFound("document");
      return c.json({ ...page, canChange });
    });

  route(app, {
      method: "get", path: "/v1/admin/sources/{id}/folders", tag: A, summary: "List the folders of a source's site",
      description: "Of `website` and `sitemap` sources: the folders left out, and the largest ones its pages are in, to choose from. Empty for other sources. 404 as for the list of pages.",
      auth: "admin", response: { status: 200, schema: SourceFolders },
    },
    async (c) => {
      const { src } = await readable(c);
      return c.json(await foldersOf(sql, tid(c), src));
    });

  route(app, {
      method: "post", path: LEFT_OUT, tag: A, summary: "Leave a page or a folder out of the answers",
      description:
        "For good, through every sync, and at once: no answer, search, list, help page or MCP call uses it from the moment this returns, in conversations already open too " +
        "(an earlier answer that cited it stays in the visitor's chat, but is not given back to the model). " +
        "A page is still read by the syncs, so its text is current when it is put back; it is not erased (DELETE the document for that). When it moves to another address of the " +
        "source with the same title and text, it stays out. The same address, however it is written, in the organization's other sources is left out there too, where the caller may change them: " +
        "`alsoIn` names them. A source that reads it for the first time later leaves it out by itself when whoever left it out may change every source (`byAddress` in the list; `sources.leave-out-by-address` in the audit log). " +
        "A folder (`website` and `sitemap` sources; its path or its address) is no longer read: its pages are out at once and are removed by the next sync, and count neither against the page " +
        "limit nor as lost for the shorter-list protection. 400 with `details.reason`: `not_a_folder`, `is_a_page`, `other_site`, `whole_site`, `holds_start`, `nothing_left`, `too_long`, " +
        "`too_many`, `no_folders`, `no_pages`. 403 `site_scope` for a person limited to some sites when an assistant outside them uses the source. Sending it again changes nothing. " +
        "Recorded in the audit log (`sources.leave-out`, with the page or the folder).",
      auth: "admin", body: LeaveOutInput, response: { status: 200, schema: LeftOutResult },
    },
    async (c, { body }) => {
      const src = await changeable(c);
      if (body.folder !== undefined) {
        if (!hasFolders(src.type)) throw badRequest("only website and sitemap sources have folders", { reason: "no_folders" });
        const r = await leaveOutFolder(sql, tid(c), src.id, body.folder);
        if (!r) throw notFound("source");
        if ("problem" in r) throw badRequest(REFUSED[r.problem], { reason: r.problem });
        c.set("auditChanges", { folder: r.folder, pages: r.pages, ...(r.changed ? {} : { unchanged: true }) });
        if (r.changed) await sourceChanged(sql, tid(c), src.id);
        return c.json({ kind: "folder" as const, folder: r.folder, pages: r.pages, oneByOne: r.oneByOne });
      }
      const actor = c.get("actor");
      const by = actor.type === "user" ? (actor.email ?? actor.name) : actor.name;
      const r = await leaveOutPage(sql, { tenantId: tid(c), sourceId: src.id, page: pageRef(body), who: actor, by });
      if (!r) throw notFound("document");
      return pageChanged(c, src, r);
    });

  route(app, {
      method: "delete", path: LEFT_OUT, tag: A, summary: "Use a page or a folder again",
      description:
        "One of `documentId`, `externalId` (also of a page the source no longer holds) and `folder`. A page is used again at once, with the access its source has now, here and in the " +
        "other sources where the same address is left out and the caller may change it (`alsoIn`); while its `folder` is left out it stays out. A folder's pages that are still stored are used at once, " +
        "and a sync that reads the others is queued; its pages left out one by one stay out (`oneByOne`). Sending it again changes nothing. Recorded in the audit log (`sources.put-back`).",
      auth: "admin", query: PutBackQuery, response: { status: 200, schema: LeftOutResult },
    },
    async (c, { query }) => {
      const src = await changeable(c);
      if ([query.documentId, query.externalId, query.folder].filter((x) => x !== undefined).length !== 1) throw badRequest("give one of documentId, externalId and folder");
      if (query.folder !== undefined) {
        const r = await putBackFolder(sql, tid(c), src.id, query.folder);
        if (!r) throw notFound("source");
        c.set("auditChanges", { folder: r.folder.slice(0, 500), pages: r.pages, ...(r.changed ? {} : { unchanged: true }) });
        if (r.changed) {
          await sourceChanged(sql, tid(c), src.id);
          // One under way read the site without the folder: it queues the next one itself (ingest.ts).
          await queueSourceSync(sql, tid(c), src.id);
        }
        return c.json({ kind: "folder" as const, folder: r.folder, pages: r.pages, oneByOne: r.oneByOne });
      }
      const r = await putBackPage(sql, { tenantId: tid(c), sourceId: src.id, page: pageRef(query), who: c.get("actor") });
      if (!r) throw notFound("document");
      return pageChanged(c, src, r);
    });
}

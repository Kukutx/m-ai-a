/**
 * Help center: the assistant's knowledge as articles a visitor can browse, search and
 * read in the widget (its Help tab), grouped by knowledge source. Visitors only ever
 * see documents they could also get as sources in an answer.
 */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { HelpArticle, HelpArticleList, HelpCollectionList, type HelpArticleSummary } from "@m-ai-a/protocol";
import { getAssistant, textCursor, textPlace, widgetPausedNow } from "../../db/store.js";
import { retrieve } from "../../knowledge/retrieve.js";
import { badRequest, notFound, widgetPaused } from "../../lib/errors.js";
import { redactPii } from "../../lib/pii.js";
import { requireAckBefore } from "../../lib/privacyAck.js";
import { forModel } from "../../runs/visitorText.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const ArticleQuery = z.object({
  /** Only articles of this collection (knowledge source). */
  collection: z.string().max(64).optional(),
  /** Search instead of browsing: best matches first. */
  q: z.string().trim().min(1).max(500).optional(),
  /** The version of the widget's privacy notice the visitor acknowledged (1.0.46); needed to search where the widget asks for it before a search. */
  privacyAckVersion: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: z.string().max(8192).optional(),
});

/** A cursor given before 1.0.59: how many articles came before, not a place in the list. */
const COUNT_CURSOR = /^\d{1,6}$/;

const SNIPPET = 180;

/** Letters and digits only, lower case: how a title and the start of a text are compared. */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The text without its first words when they repeat `title` (XC-25: a verified answer or a page whose text starts with
 * its own question or heading would show the title twice in a list), with the punctuation after them; the text as it is
 * when that would leave nothing.
 */
function withoutTitle(plain: string, title: string): string {
  const want = bare(title);
  if (!want) return plain;
  let got = "";
  for (let i = 0; i < plain.length && got.length < want.length; i++) {
    got += bare(plain[i]!);
    if (got.length === want.length && got === want) {
      if (/^[\p{L}\p{N}]/u.test(plain.slice(i + 1))) return plain; // the title ends inside a longer word
      const rest = plain.slice(i + 1).replace(/^[\s.:;,!?·–—-]+/, "");
      return rest || plain;
    }
    if (!want.startsWith(got)) return plain;
  }
  return plain;
}

/** Plain text for a one-line preview (no markdown or HTML markup), without a first line that repeats `title`. */
export function previewText(md: string, max = SNIPPET, title?: string): string {
  let plain = md
    .replace(/<\/?[a-z][a-z0-9]*\b[^>]*>/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (title) plain = withoutTitle(plain, title);
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30)).trimEnd()}…`;
}

/**
 * Put an article back together from its chunks (stored in order, never overlapping):
 * a section heading is written once, where its first chunk starts.
 */
export function articleMarkdown(title: string, chunks: { heading: string | null; content: string }[]): string {
  const out: string[] = [];
  let shown: string[] = [];
  for (const c of chunks) {
    let path = (c.heading ?? "").split(" › ").map((x) => x.trim()).filter(Boolean);
    if (path[0] === title) path = path.slice(1);
    if (path.length === 1 && path[0] === title) path = [];
    let same = 0;
    while (same < path.length && same < shown.length && path[same] === shown[same]) same++;
    for (let i = same; i < path.length; i++) out.push(`${"#".repeat(Math.min(2 + i, 4))} ${path[i]}`);
    shown = path;
    out.push(c.content.trim());
  }
  return out.join("\n\n");
}

export function helpRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;

  /** The visitor's assistant and access, once the widget has the help center on. */
  const scope = async (c: Context<AppEnv>) => {
    const sess = c.get("session");
    const widget = c.get("widget");
    if (widget.features.helpCenter !== true) throw notFound("help center");
    // A paused widget shows nothing of its knowledge (a source may be what went wrong).
    if (widget.paused_at && (await widgetPausedNow(sql, widget.tenant_id, widget.id))) throw widgetPaused();
    await s.limiter.hit(`help:sub:${sess.widgetId}:${sess.subjectId}`, 120, 60);
    const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
    if (!assistant) throw notFound("assistant");
    return { tenantId: widget.tenant_id, widgetId: widget.id, assistant, sourceIds: assistant.source_ids, access: sess.access };
  };

  route(app, {
      method: "get", path: "/v1/help/collections", tag: "Help center", summary: "Article groups the visitor can browse",
      description: "The assistant's knowledge sources that have articles this visitor may read, in the assistant's order, with article counts. Only when the widget enables the help center.",
      auth: "session", response: { status: 200, schema: HelpCollectionList },
    },
    async (c) => {
      const sc = await scope(c);
      if (!sc.sourceIds.length) return c.json({ items: [] });
      const rows = await sql<{ id: string; name: string; n: number }[]>`
        SELECT s.id, s.name, count(d.id)::int AS n
        FROM knowledge_sources s
        JOIN documents d ON d.source_id = s.id
        WHERE s.tenant_id = ${sc.tenantId} AND s.id IN ${sql(sc.sourceIds)}
          AND EXISTS (SELECT 1 FROM chunks k WHERE k.document_id = d.id AND k.access && ${sc.access}::text[])
        GROUP BY s.id, s.name`;
      const order = (id: string) => sc.sourceIds.indexOf(id);
      const body: HelpCollectionList = { items: rows.sort((a, b) => order(a.id) - order(b.id)).map((r) => ({ id: r.id, name: r.name, articleCount: r.n })) };
      return c.json(body);
    });

  route(app, {
      method: "get", path: "/v1/help/articles", tag: "Help center", summary: "Browse or search articles",
      description:
        "Without `q`: the articles of all collections (or of `collection`) by title, in pages: `cursor` is the `nextCursor` of the page before, a place in the list (1.0.59; a number is still accepted). With `q`: at most `limit` best matching " +
        "articles (up to 20), first the query's own, then, in the places they leave free, those that only the organization's search " +
        "glossary finds, each with the passage that matched (no AI answer; searches count in Insights). Where the widget asks for its privacy " +
        "acknowledgement before a search (`theme.privacyAck.alsoBefore` holds `search`), a search without the current `privacyAckVersion` " +
        "the visitor acknowledged gets 428 `privacy_ack_required`: nothing is searched or stored. Browsing needs none.",
      auth: "session", query: ArticleQuery, response: { status: 200, schema: HelpArticleList },
    },
    async (c, { query }) => {
      const sc = await scope(c);
      const ids = query.collection ? sc.sourceIds.filter((x) => x === query.collection) : sc.sourceIds;
      if (!ids.length) return c.json({ items: [], nextCursor: null });

      if (query.q) {
        requireAckBefore(c.get("widget"), "search", query.privacyAckVersion, c.get("session").locale);
        // Search models only as private as the assistant's own; they get the masked text.
        const limit = Math.min(query.limit, 20);
        const passages = await retrieve(sql, s.models.forTenant(sc.tenantId).searchFor(sc.assistant.model_alias), s.log, {
          tenantId: sc.tenantId,
          sourceIds: ids,
          access: sc.access,
          query: query.q,
          modelQuery: forModel(sc.assistant, query.q),
          limit,
          glossaryPlaces: "free",
        });
        const best = new Map<string, (typeof passages)[number]>();
        for (const p of passages) if (!best.has(p.documentId)) best.set(p.documentId, p);
        const docs = best.size
          ? await sql<{ id: string; source_id: string }[]>`SELECT id, source_id FROM documents WHERE tenant_id = ${sc.tenantId} AND id IN ${sql([...best.keys()])}`
          : [];
        const items: HelpArticleSummary[] = [...best.values()]
          .flatMap((p) => {
            const d = docs.find((x) => x.id === p.documentId);
            return d ? [{ id: p.documentId, collectionId: d.source_id, title: p.title, url: p.url, date: p.modified ?? p.published ?? null, snippet: previewText(p.content, SNIPPET, p.title) }] : [];
          })
          .slice(0, limit);
        const q = sc.assistant.redact_pii ? redactPii(query.q) : query.q;
        void sql`INSERT INTO searches (tenant_id, widget_id, assistant_id, query, result_count)
                 VALUES (${sc.tenantId}, ${sc.widgetId}, ${sc.assistant.id}, ${q.slice(0, 500)}, ${items.length})`.catch((err: unknown) =>
          s.log.warn({ err }, "could not record search"),
        );
        return c.json({ items, nextCursor: null } satisfies HelpArticleList);
      }

      // The place where the page before ended, so an article added or removed meanwhile moves none of the others. It is
      // only compared with the visitor's own articles: a cursor made up shows nothing else.
      const count = query.cursor && COUNT_CURSOR.test(query.cursor) ? Number(query.cursor) : null;
      const after = query.cursor && count === null ? textPlace(query.cursor) : null;
      if (query.cursor && count === null && !after) throw badRequest("cursor must be the nextCursor of the page before");
      const rows = await sql<{ id: string; source_id: string; title: string; place: string; url: string | null; date: string | null; first: string | null }[]>`
        SELECT d.id, d.source_id, d.title, lower(d.title) AS place, d.url, coalesce(d.modified_at, d.published_at) AS date,
               (SELECT k.content FROM chunks k WHERE k.document_id = d.id AND k.access && ${sc.access}::text[] ORDER BY k.ord LIMIT 1) AS first
        FROM documents d
        WHERE d.tenant_id = ${sc.tenantId} AND d.source_id IN ${sql(ids)}
          AND EXISTS (SELECT 1 FROM chunks k WHERE k.document_id = d.id AND k.access && ${sc.access}::text[])
          ${after ? sql`AND (lower(d.title), d.id) > (${after.text}::text, ${after.id}::text)` : sql``}
        ORDER BY lower(d.title), d.id
        LIMIT ${query.limit + 1} ${count === null ? sql`` : sql`OFFSET ${count}`}`;
      const page = rows.slice(0, query.limit);
      const last = rows.length > query.limit ? page.at(-1) : undefined;
      const body: HelpArticleList = {
        items: page.map((r) => ({ id: r.id, collectionId: r.source_id, title: r.title, url: r.url, date: r.date, snippet: previewText(r.first ?? "", SNIPPET, r.title) })),
        nextCursor: last ? textCursor({ id: last.id, text: last.place }) : null,
      };
      return c.json(body);
    });

  route(app, {
      method: "get", path: "/v1/help/articles/{id}", tag: "Help center", summary: "Read one article",
      description: "The article's text as markdown, put back together from the knowledge (only the parts this visitor may read).",
      auth: "session", response: { status: 200, schema: HelpArticle },
    },
    async (c) => {
      const sc = await scope(c);
      if (!sc.sourceIds.length) throw notFound("article");
      const [d] = await sql<{ id: string; source_id: string; title: string; url: string | null; date: string | null }[]>`
        SELECT id, source_id, title, url, coalesce(modified_at, published_at) AS date FROM documents
        WHERE tenant_id = ${sc.tenantId} AND id = ${param(c, "id")} AND source_id IN ${sql(sc.sourceIds)}`;
      if (!d) throw notFound("article");
      const chunks = await sql<{ heading: string | null; content: string }[]>`
        SELECT heading, content FROM chunks WHERE document_id = ${d.id} AND access && ${sc.access}::text[] ORDER BY ord`;
      if (!chunks.length) throw notFound("article");
      const body: HelpArticle = {
        id: d.id, collectionId: d.source_id, title: d.title, url: d.url, date: d.date,
        snippet: previewText(chunks[0]!.content, SNIPPET, d.title), content: articleMarkdown(d.title, chunks),
      };
      // What a visitor may read depends on who they are: never cache it.
      c.header("Cache-Control", "no-store");
      return c.json(body);
    });
}

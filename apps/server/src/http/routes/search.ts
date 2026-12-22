/** Knowledge search without an answer: for a help-center search box, or to test what the assistant would find. */
import type { Hono } from "hono";
import { z } from "zod";
import { AdminSearchResponse, SavedSearchGlossary, SearchGlossary, SearchRequest, SearchResponse } from "@m-ai-a/protocol";
import { getAssistant, widgetPausedNow } from "../../db/store.js";
import { cleanGlossary, crowdedTerms, loadGlossary, storedGlossary } from "../../knowledge/glossary.js";
import { retrieve } from "../../knowledge/retrieve.js";
import { conflictBecause, notFound, widgetPaused } from "../../lib/errors.js";
import { redactPii } from "../../lib/pii.js";
import { requireAckBefore } from "../../lib/privacyAck.js";
import { forModel } from "../../runs/visitorText.js";
import { toCitation } from "../../runs/prompt.js";
import { param, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const AdminSearchQuery = z.object({
  q: z.string().trim().min(1).max(500),
  /** Comma-separated access groups of the simulated visitor (default: public only). */
  access: z.string().max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

export function searchRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;

  route(app, {
      method: "post", path: "/v1/search", tag: "Chat", summary: "Search the knowledge (no AI answer)",
      description:
        "Returns the passages the assistant would read for this query, best first, from the knowledge this visitor may read, at most `limit`: " +
        "the query's own, then, in the places they leave free, those that only the organization's search glossary finds. " +
        "No model is called (unless embeddings are configured), so it is fast and cheap: use it for a search box or to suggest " +
        "articles before a contact form. Queries are counted in Insights. 403 `widget_paused` while the widget is paused. " +
        "Where the widget asks for its privacy acknowledgement before a search (`theme.privacyAck.alsoBefore` holds `search`), " +
        "a request without the current `privacyAckVersion` the visitor acknowledged gets 428 `privacy_ack_required`: nothing is searched or stored.",
      auth: "session", body: SearchRequest, response: { status: 200, schema: SearchResponse },
    },
    async (c, { body }) => {
      const sess = c.get("session");
      const widget = c.get("widget");
      // A paused widget shows nothing of its knowledge, and its queries reach no search model.
      if (widget.paused_at && (await widgetPausedNow(sql, widget.tenant_id, widget.id))) throw widgetPaused();
      requireAckBefore(widget, "search", body.privacyAckVersion, sess.locale);
      await s.limiter.hit(`search:sub:${sess.widgetId}:${sess.subjectId}`, 60, 60);
      await s.limiter.hit(`search:ip:${c.get("clientIp")}`, 600, 3600);
      const assistant = await getAssistant(sql, widget.tenant_id, widget.assistant_id);
      if (!assistant) throw notFound("assistant");
      // Search models only as private as the assistant's own; they get the masked text.
      const passages = await retrieve(sql, s.models.forTenant(widget.tenant_id).searchFor(assistant.model_alias), s.log, {
        tenantId: widget.tenant_id,
        sourceIds: assistant.source_ids,
        access: sess.access,
        query: body.query,
        modelQuery: forModel(assistant, body.query),
        limit: body.limit,
        glossaryPlaces: "free",
      });
      const query = assistant.redact_pii ? redactPii(body.query) : body.query;
      void sql`INSERT INTO searches (tenant_id, widget_id, assistant_id, query, result_count)
               VALUES (${widget.tenant_id}, ${widget.id}, ${assistant.id}, ${query.slice(0, 500)}, ${passages.length})`.catch((err: unknown) =>
        s.log.warn({ err }, "could not record search"),
      );
      const res: SearchResponse = { results: passages.slice(0, body.limit ?? 5).map(toCitation) };
      return c.json(res);
    });

  route(app, {
      method: "get", path: "/v1/admin/assistants/{id}/search", tag: "Admin", summary: "Test what the assistant finds for a query",
      description:
        "The passages retrieval returns for `q`, as a visitor with the given access groups would get them (not recorded in Insights): up to `limit`, " +
        "and up to 2 more that only the organization's search glossary finds, as an answer gets them, each with `glossary: true`. " +
        "Each search may call the embeddings model: up to RATE_LIMIT_ADMIN_SEARCHES_PER_MINUTE (60 by default) a minute per tenant, then 429 `rate_limited` with `Retry-After`.",
      auth: "admin", query: AdminSearchQuery, response: { status: 200, schema: AdminSearchResponse },
    },
    async (c, { query }) => {
      await s.limiter.hit(`search:tenant:${c.get("tenantId")}`, s.cfg.RATE_LIMIT_ADMIN_SEARCHES_PER_MINUTE, 60);
      const assistant = await getAssistant(sql, c.get("tenantId"), param(c, "id"));
      if (!assistant) throw notFound("assistant");
      const groups = (query.access ?? "").split(",").map((x) => x.trim()).filter(Boolean);
      const passages = await retrieve(sql, s.models.forTenant(assistant.tenant_id).searchFor(assistant.model_alias), s.log, {
        tenantId: assistant.tenant_id,
        sourceIds: assistant.source_ids,
        access: ["public", ...groups],
        query: query.q,
        modelQuery: forModel(assistant, query.q),
        limit: query.limit,
      });
      // Up to `limit`, and the passages the search glossary adds (retrieve), marked: an admin sees why they are there.
      return c.json({ results: passages.map((x) => ({ ...toCitation(x), ...(x.glossary ? { glossary: true } : {}) })) });
    });

  // The organization's search glossary (1.0.55): its revision is read by every search, so a save applies to the next question.
  const saved = async (tenantId: string) => {
    const g = await loadGlossary(sql, tenantId);
    if (!g) throw notFound("tenant");
    return g;
  };
  route(app, {
      method: "get", path: "/v1/admin/search-glossary", tag: "Admin", summary: "The search glossary",
      description:
        "Groups of words and phrases that mean the same for the search of every assistant of the organization, in both directions: a question " +
        "with one term of a group also finds the passages that use another. Empty when none is set. The same shape as PUT, so it can be saved and imported again; " +
        "`revision` goes back with the next save.",
      auth: "admin", response: { status: 200, schema: SearchGlossary },
    },
    async (c) => c.json(await saved(c.get("tenantId"))));

  route(app, {
      method: "put", path: "/v1/admin/search-glossary", tag: "Admin", summary: "Save the search glossary",
      description:
        "Replaces every group; `{\"groups\": [], \"revision\": …}` removes the glossary. The next question of any assistant uses it. Send the `revision` " +
        "the glossary was read at: when someone saved it since, 409 with `reason: \"changed\"` and the `revision` saved now, and nothing is saved. " +
        "Terms are trimmed and kept once (the same term in another case counts once). 400 with a `reason` and the `group` at fault (from 0): see SearchGlossary. " +
        "The answer adds `crowded`: terms that would give a question more other terms than one search looks for (see SavedSearchGlossary). Needs `knowledge:write`.",
      auth: "admin", body: SearchGlossary, response: { status: 200, schema: SavedSearchGlossary },
    },
    async (c, { body }) => {
      const groups = cleanGlossary(body.groups);
      const tenantId = c.get("tenantId");
      // Compared and raised in the write itself: of two saves from the same revision, the second is refused.
      const rows = await sql<{ search_glossary: unknown; search_glossary_revision: number }[]>`
        UPDATE tenants SET search_glossary = ${groups.length ? sql.json(groups) : null}, search_glossary_revision = search_glossary_revision + 1
        WHERE id = ${tenantId} AND search_glossary_revision = ${body.revision}
        RETURNING search_glossary, search_glossary_revision`;
      if (!rows.length) {
        const now = await saved(tenantId);
        throw conflictBecause("someone saved the search glossary since it was read: read it again", "changed", { revision: now.revision });
      }
      const now = storedGlossary(rows[0]!.search_glossary);
      return c.json({ groups: now, revision: rows[0]!.search_glossary_revision, crowded: crowdedTerms(now) } satisfies SavedSearchGlossary);
    });
}

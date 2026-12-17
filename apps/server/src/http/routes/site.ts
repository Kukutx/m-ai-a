/**
 * A new organisation's site on day one: the sources proposed from its address alone, their creation, the sections of
 * its site that no source holds («these sections of your site are not among the sources»), the organisation's own
 * facts, and a source's generated list of its pages. See docs/knowledge.md, «A new site on day one».
 */
import type { Context, Hono } from "hono";
import {
  KnowledgeSourceInput,
  LIST_DOCUMENT_MAX,
  ListDocumentInput,
  ListDocumentView,
  OrganizationFactsInput,
  OrganizationFactsView,
  SiteCoverage,
  SiteProposals,
  SiteProposalsInput,
  SiteSetupInput,
  SiteSetupResult,
} from "@m-ai-a/protocol";
import { z } from "zod";
import { can } from "../../auth/permissions.js";
import { getAssistant, getSource, listSources, queueSourceSync, toSource, updateAssistant, type SourceRow } from "../../db/store.js";
import { badRequest, forbidden, notFound } from "../../lib/errors.js";
import { embedSourceDescriptions } from "../../knowledge/ingest.js";
import { createSourceChecked } from "../../knowledge/sources.js";
import { siteCoverage } from "../../knowledge/siteMap/coverage.js";
import { LISTED_TYPES, listDocumentView, refreshListDocument } from "../../knowledge/siteMap/listDocument.js";
import { factsView, saveFacts } from "../../knowledge/siteMap/organizationFacts.js";
import { proposeSources } from "../../knowledge/siteMap/proposals.js";
import { readSite, SiteRefused } from "../../knowledge/siteMap/readSite.js";
import { PUBLIC_BODY_PROFILE } from "../../knowledge/siteMap/profile.js";
import { saveSiteRead, setListDocument } from "../../knowledge/siteMap/store.js";
import { actorName, param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

const tid = (c: Context<AppEnv>) => c.get("tenantId");

/** Site readings an organisation may start a minute: each sends up to about 30 requests to the site. */
export const SITE_READS_PER_MINUTE = 5;

/** The same address as a source's, for «already a source»: no fragment, no final slash, host in lower case. */
function sameAddress(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return url;
  }
}

export function siteRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const A = "Admin";

  route(app, {
      method: "post", path: "/v1/admin/sources/site-proposals", tag: A, summary: "Read a site and propose its sources",
      description:
        "Reads the site at `url` from its address alone (its robots.txt, home page, sitemaps, and the usual addresses of the sections public bodies' sites have: " +
        "services, offices, news, the transparency section) and proposes the sources to make: the whole site, and each section the whole-site source would not read. " +
        "The transparency section is never ticked: a person decides. A proposal for an address a source already reads comes unticked with `reason: exists`. " +
        "Nothing is made; the reading is kept (the last one of each site, at most 20 sites) for GET /v1/admin/site-coverage. " +
        "`facts`: the organisation's name, address and contacts found on the home page, to fill PUT /v1/admin/organization-facts with; nothing is saved. " +
        "The reading obeys robots.txt and stops after 45 s with what it has (`notes` say what was left unknown). " +
        "400 with `reason: address_refused` for an address the server may not call (a private network). " +
        `An organisation starts up to ${SITE_READS_PER_MINUTE} readings a minute, then gets 429 \`rate_limited\` with Retry-After.`,
      auth: "admin", body: SiteProposalsInput, response: { status: 200, schema: SiteProposals },
    },
    async (c, { body }) => {
      await s.limiter.hit(`site-read:${tid(c)}`, SITE_READS_PER_MINUTE, 60);
      let reading;
      try {
        reading = await readSite(body.url, { allowPrivate: s.ingest.allowPrivate });
      } catch (e) {
        if (e instanceof SiteRefused) throw badRequest(`the server may not read this address: ${e.message}`, { reason: "address_refused" });
        throw e;
      }
      await saveSiteRead(sql, tid(c), reading.site);
      const existing = (await listSources(sql, tid(c))).flatMap((r) => (r.url ? [{ id: r.id, type: r.type, url: r.url }] : []));
      const proposals = proposeSources(reading.site, reading.urls, existing, PUBLIC_BODY_PROFILE);
      return c.json({ site: reading.site, proposals, facts: reading.facts });
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/site-setup", tag: A, summary: "Make the sources of a site",
      description:
        "Makes the sources ticked among a site's proposals (as the person may have changed them), each queued for its first read, in one go: " +
        "either all are made or none. A source of the same type that already reads the same address is not made again (`skipped`, with its id). " +
        "`listDocument`: the source keeps a generated list of its pages (see POST /v1/admin/sources/{id}/list-document). " +
        "`assistantIds`: assistants that search the sources made (a new version of each), which needs the right to change assistants (403 without it, 404 for an unknown one).",
      auth: "admin", body: SiteSetupInput, response: { status: 201, schema: SiteSetupResult },
    },
    async (c, { body }) => {
      const actor = c.get("actor");
      if (body.assistantIds.length && !can(actor.role, "config:write")) throw forbidden("adding sources to assistants needs the right to change assistants (config:write)");
      const w = { tenantId: tid(c), role: actor.role, secretsKey: s.secretsKey };
      const result = await sql.begin(async (tx) => {
        for (const id of body.assistantIds) if (!(await getAssistant(tx, tid(c), id))) throw notFound(`assistant ${id}`);
        const known = new Map<string, string>();
        for (const r of await listSources(tx, tid(c))) if (r.url) known.set(`${r.type} ${sameAddress(r.url)}`, r.id);
        const created: SourceRow[] = [];
        const skipped: { url: string; type: string; sourceId: string }[] = [];
        for (const item of body.sources) {
          const key = `${item.type} ${sameAddress(item.url)}`;
          const same = known.get(key);
          if (same) {
            skipped.push({ url: item.url, type: item.type, sourceId: same });
            continue;
          }
          const input = KnowledgeSourceInput.parse({
            name: item.name, type: item.type, url: item.url, maxPages: item.maxPages, access: item.access,
            ...(item.syncIntervalHours !== undefined ? { syncIntervalHours: item.syncIntervalHours } : {}),
          });
          const src = await createSourceChecked(tx, w, input);
          if (item.listDocument) await setListDocument(tx, tid(c), src.id, true);
          known.set(key, src.id);
          created.push(src);
        }
        if (created.length) {
          const note = `Added ${created.length} source(s) of the site`;
          for (const id of body.assistantIds) {
            const a = (await getAssistant(tx, tid(c), id))!;
            const add = created.map((r) => r.id).filter((x) => !a.source_ids.includes(x));
            if (add.length) await updateAssistant(tx, tid(c), id, { sourceIds: [...a.source_ids, ...add] }, { by: actorName(c), note });
          }
        }
        return { created, skipped };
      });
      for (const src of result.created) {
        if (src.description) await embedSourceDescriptions(s.ingest, { tenantId: tid(c), sourceId: src.id });
        if (await queueSourceSync(sql, tid(c), src.id)) src.status = "queued";
      }
      return c.json({ created: result.created.map((r) => toSource(r, s.secretsKey)), skipped: result.skipped, assistantIds: body.assistantIds }, 201);
    });

  route(app, {
      method: "get", path: "/v1/admin/site-coverage", tag: A, summary: "Sections of the sites not among the sources",
      description:
        "Each site read with POST /v1/admin/sources/site-proposals, its sections against the organisation's sources: `covered` (documents of the sources are pages of it), " +
        "`partial` (fewer than half the pages its sitemap lists), `waiting` (a source that reads it has not finished its first read), `missing` (no source holds or reads it). " +
        "`origin`: only that site. Computed from the stored reading and the documents' addresses: the site is not called.",
      auth: "admin", query: z.object({ origin: z.string().max(300).optional() }), response: { status: 200, schema: SiteCoverage },
    },
    async (c, { query }) => c.json(await siteCoverage(sql, tid(c), query.origin ? { origin: query.origin } : {})));

  route(app, {
      method: "get", path: "/v1/admin/organization-facts", tag: A, summary: "The organisation's facts",
      description: "Name, address, offices with their opening hours, and contacts, with the source that holds their document and the assistants that search it.",
      auth: "admin", response: { status: 200, schema: OrganizationFactsView },
    },
    async (c) => c.json(await factsView(sql, tid(c))));

  route(app, {
      method: "put", path: "/v1/admin/organization-facts", tag: A, summary: "Set the organisation's facts",
      description:
        "Replaces the facts; they become one document in a source of their own, which the first save makes and adds to every assistant (a new version of each), " +
        "so that answers find them where the site does not say them, and cite them. `facts: null` removes them with their source. " +
        `${REVISION_CHECK}`,
      auth: "admin", body: OrganizationFactsInput, response: { status: 200, schema: OrganizationFactsView },
    },
    async (c, { body }) =>
      c.json(await saveFacts(s.ingest, { tenantId: tid(c), role: c.get("actor").role, secretsKey: s.secretsKey, by: actorName(c) }, body.facts, body.revision)));

  route(app, {
      method: "get", path: "/v1/admin/sources/{id}/list-document", tag: A, summary: "A source's generated list of its pages",
      description: "Whether the source keeps a list of its pages as one more document, that document, and how many pages it lists.",
      auth: "admin", response: { status: 200, schema: ListDocumentView },
    },
    async (c) => {
      const view = await listDocumentView(sql, tid(c), param(c, "id"));
      if (!view) throw notFound("source");
      return c.json(view);
    });

  route(app, {
      method: "post", path: "/v1/admin/sources/{id}/list-document", tag: A, summary: "Turn a source's list of pages on or off",
      description:
        "With `on`, the source keeps one more document listing its pages (title and address, grouped by the sections of its site when the site was read), " +
        `made now and again after each read, so that a question asking for a whole list («all services») finds it; at most ${LIST_DOCUMENT_MAX} pages. ` +
        `Off removes it. Only for ${LISTED_TYPES.join(", ")} sources (400 \`reason: not_listed\` for the others).`,
      auth: "admin", body: ListDocumentInput, response: { status: 200, schema: ListDocumentView },
    },
    async (c, { body }) => {
      const src = await getSource(sql, tid(c), param(c, "id"));
      if (!src) throw notFound("source");
      if (!LISTED_TYPES.includes(src.type)) throw badRequest(`${src.type} sources keep no list of pages`, { reason: "not_listed" });
      await setListDocument(sql, tid(c), src.id, body.on);
      const view = await refreshListDocument(s.ingest, tid(c), src.id);
      if (!view) throw notFound("source");
      return c.json(view);
    });
}

/**
 * Demo gallery: one fictional site per assistant template (support, store, docs,
 * IT, HR, public services, education), in English and in Italian, each with its own
 * knowledge, assistant, widget and evaluation suite. Installing it twice changes nothing: every part is
 * found by name and only created when missing; documents are refreshed in place. What it creates is recorded as an
 * example (examples/marks.ts), and stays one when its documents are refreshed.
 */
import { AssistantInput, EvalCaseInput, WidgetInput } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { createAssistant, createSource, createWidget, setSourceStatus } from "../db/store.js";
import { addCases, createSuite, getSuite } from "../evals/evals.js";
import { documentsRewritten, examplesOf, markExamples } from "../examples/marks.js";
import { type IngestDeps, upsertDocument } from "../knowledge/ingest.js";
import { deriveKey, encrypt } from "../lib/crypto.js";
import { randomToken } from "../lib/ids.js";
import { TEMPLATES, type TemplateDef, templateFor } from "./assistants.js";
import { DEMO_SITES, type DemoSite } from "./demoSites.js";
import { DEMO_SITES_IT } from "./demoSitesIt.js";

export interface GalleryOptions {
  /** Origins the demo widgets accept (the server's own origin, plus local development). */
  allowedOrigins: string[];
  secretKey: string;
  /** Daily token budget per demo widget, so a public demo cannot run up costs. */
  dailyTokenBudget?: number | null;
}

/**
 * The gallery's sites by language, one per template in each. Another language is one more entry here (its sites in a
 * file of their own, in a language the templates have texts for) and its page labels in static/demo.js.
 */
const GALLERY = { en: DEMO_SITES, it: DEMO_SITES_IT } satisfies Partial<Record<keyof TemplateDef["text"], DemoSite[]>>;

export type GalleryLanguage = keyof typeof GALLERY;
export type GallerySite = DemoSite & { lang: GalleryLanguage };

/** Every site of the gallery, language after language (English first). */
export const GALLERY_SITES: GallerySite[] = (Object.keys(GALLERY) as GalleryLanguage[]).flatMap((lang) => GALLERY[lang].map((s) => ({ ...s, lang })));

/** The questions offered on the page and in the chat: the site's own, else its template's in the site's language. */
const suggestionsFor = (site: GallerySite, def: TemplateDef) => site.suggestions ?? def.text[site.lang].suggestions;

export interface GalleryEntry {
  lang: GalleryLanguage;
  template: string;
  brand: string;
  sourceId: string;
  assistantId: string;
  widgetId: string;
  suiteId: string;
}

/** Recorded as the author of the first version of every assistant the gallery creates; only those are reused. */
export const GALLERY_ACTOR = "demo-gallery";
export const sourceName = (s: Pick<DemoSite, "brand">) => `${s.brand} (demo)`;
export const widgetName = (s: Pick<DemoSite, "brand">) => `${s.brand} demo widget`;
export const suiteName = (s: Pick<DemoSite, "brand">) => `${s.brand} demo questions`;

export async function installDemoGallery(deps: IngestDeps, tenantId: string, o: GalleryOptions): Promise<GalleryEntry[]> {
  const { sql } = deps;
  const out: GalleryEntry[] = [];
  for (const site of GALLERY_SITES) {
    const created: string[] = [];
    try {
      out.push(await installSite(sql, deps, tenantId, site, o, created));
    } finally {
      // Also what a site that failed half-way has: the next run completes it.
      if (created.length) await markExamples(sql, tenantId, created);
    }
  }
  return out;
}

/** `created` receives the id of each part this run makes. */
async function installSite(sql: Sql, deps: IngestDeps, tenantId: string, site: GallerySite, o: GalleryOptions, created: string[]): Promise<GalleryEntry> {
  const def = TEMPLATES.find((t) => t.id === site.template);
  if (!def) throw new Error(`demo site ${site.brand} uses unknown template ${site.template}`);
  const tpl = templateFor(def, site.lang);

  const [found] = await sql<{ id: string; tenant_id: string; access: string[] }[]>`
    SELECT id, tenant_id, access FROM knowledge_sources WHERE tenant_id = ${tenantId} AND name = ${sourceName(site)} AND type = 'manual' LIMIT 1`;
  const source = found ?? (await createSource(sql, tenantId, { name: sourceName(site), type: "manual", url: null, access: ["public"], maxPages: 1 }));
  if (!found) created.push(source.id);
  const refreshed = !!found && (await examplesOf(sql, tenantId)).exampleDocuments.has(source.id);
  for (const d of site.docs) await upsertDocument(deps, source, { externalId: d.slug, title: d.title, url: null, content: d.content });
  if (refreshed) await documentsRewritten(sql, tenantId, source.id);
  await setSourceStatus(sql, tenantId, source.id, "succeeded");

  const [hasAssistant] = await sql<{ id: string }[]>`
    SELECT a.id FROM assistants a
    WHERE a.tenant_id = ${tenantId} AND a.name = ${site.brand} AND a.source_ids = ARRAY[${source.id}]::text[]
      AND EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR})
    LIMIT 1`;
  const assistantId =
    hasAssistant?.id ??
    (
      await createAssistant(
        sql,
        tenantId,
        AssistantInput.parse({
          name: site.brand,
          instructions: tpl.assistant.instructions,
          greeting: tpl.assistant.greeting,
          suggestions: suggestionsFor(site, def),
          placeholder: tpl.assistant.placeholder,
          disclaimer: tpl.assistant.disclaimer,
          sourceIds: [source.id],
          handoff: tpl.assistant.handoff,
          style: tpl.assistant.style,
          guardrails: {
            blockedTopics: tpl.assistant.blockedTopics,
            moderation: tpl.assistant.moderation ?? false,
            promptInjection: tpl.assistant.promptInjection ?? false,
          },
          redactPii: tpl.assistant.redactPii ?? false,
          templateId: def.id,
          changeNote: `Demo gallery, template ${def.id} (${site.lang})`,
        }),
        { by: GALLERY_ACTOR },
      )
    ).id;
  if (!hasAssistant) created.push(assistantId);

  const [hasWidget] = await sql<{ id: string }[]>`
    SELECT id FROM widgets WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId} AND name = ${widgetName(site)} LIMIT 1`;
  const widgetId =
    hasWidget?.id ??
    (
      await createWidget(
        sql,
        tenantId,
        WidgetInput.parse({
          assistantId,
          name: widgetName(site),
          allowedOrigins: o.allowedOrigins,
          theme: {
            // The template's design preset where it has one (public services: institutional, 1.0.55).
            ...(tpl.widget.preset ? { preset: tpl.widget.preset } : {}),
            accentColor: site.accent,
            mode: "auto",
            position: "bottom-right",
            radius: 16,
            icon: "chat",
            iconUrl: null,
            launcherLabel: null,
            teaser: tpl.widget.teaser,
            teaserDelay: 6,
            notice: null,
            noticeUrl: null,
            links: [],
          },
          // The Italian sites speak Italian whatever the browser; the English ones follow it, as before.
          defaultLocale: site.lang === "en" ? null : site.lang,
          features: { feedback: true, sources: true, history: true, voice: false, attachments: tpl.widget.attachments, helpCenter: tpl.widget.helpCenter },
          dailyTokenBudget: o.dailyTokenBudget ?? null,
        }),
        encrypt(deriveKey(o.secretKey, "widget-secret-encryption"), `ga_whs_${randomToken(32)}`),
      )
    ).id;
  if (!hasWidget) created.push(widgetId);

  const [hasSuite] = await sql<{ id: string }[]>`
    SELECT id FROM eval_suites WHERE tenant_id = ${tenantId} AND assistant_id = ${assistantId} AND name = ${suiteName(site)} LIMIT 1`;
  const suite = hasSuite ? await getSuite(sql, tenantId, hasSuite.id) : await createSuite(sql, tenantId, { name: suiteName(site), description: `Questions a visitor of ${site.brand} (${site.kind}) asks.`, assistantId });
  if (!hasSuite) created.push(suite!.id);
  // A suite left empty by an interrupted install gets its cases now; one with cases is the operator's to change.
  const [{ n } = { n: "0" }] = await sql<{ n: string }[]>`SELECT count(*) AS n FROM eval_cases WHERE suite_id = ${suite!.id}`;
  if (Number(n) === 0) await addCases(sql, suite!, site.evals.map((e) => EvalCaseInput.parse({ question: e.question, mustInclude: e.mustInclude, tags: ["demo", def.id, site.lang] })));
  const suiteId = suite!.id;

  return { lang: site.lang, template: site.template, brand: site.brand, sourceId: source.id, assistantId, widgetId, suiteId };
}

/** The key of a site in `findDemoGallery`. */
export const galleryKey = (s: { lang: string; template: string }) => `${s.lang}:${s.template}`;

/** An installed gallery site: its widget and the accent colour that widget is saved with. */
export interface InstalledSite {
  widgetId: string;
  accent: string | null;
}

/**
 * The installed gallery's widget for each site (by `galleryKey`), where `seed` installs it (the first organization): a widget of
 * the gallery's name on an assistant of its name that the gallery created. Sites never installed or removed are
 * missing, and an operator's own assistant or widget of the same name is never taken.
 */
export async function findDemoGallery(sql: Sql): Promise<Map<string, InstalledSite>> {
  const rows = await sql<{ assistant: string; widget: string; id: string; accent: string | null }[]>`
    SELECT a.name AS assistant, w.name AS widget, w.id, w.theme->>'accentColor' AS accent
    FROM widgets w JOIN assistants a ON a.id = w.assistant_id AND a.tenant_id = w.tenant_id
    JOIN knowledge_sources k ON k.tenant_id = a.tenant_id AND a.source_ids = ARRAY[k.id]::text[]
      AND k.type = 'manual' AND k.name = a.name || ' (demo)'
    WHERE w.tenant_id = (SELECT id FROM tenants WHERE kind = 'customer' ORDER BY created_at LIMIT 1)
      AND w.name = ANY(${GALLERY_SITES.map(widgetName)}::text[])
      AND EXISTS (SELECT 1 FROM assistant_versions v WHERE v.assistant_id = a.id AND v.version = 1 AND v.created_by = ${GALLERY_ACTOR})
    ORDER BY w.created_at, w.id`;
  const found = new Map<string, InstalledSite>();
  for (const site of GALLERY_SITES) {
    const row = rows.find((r) => r.assistant === site.brand && r.widget === widgetName(site));
    if (row) found.set(galleryKey(site), { widgetId: row.id, accent: row.accent });
  }
  return found;
}

/** What the demo page shows for each site (the installed gallery's widget ids come from `findDemoGallery`). */
export function demoSitesPayload() {
  return GALLERY_SITES.map((s) => {
    const def = TEMPLATES.find((t) => t.id === s.template);
    return {
      lang: s.lang,
      template: s.template,
      brand: s.brand,
      kind: s.kind,
      nav: s.nav,
      headline: s.headline,
      lead: s.lead,
      accent: s.accent,
      topics: s.docs.map((d) => ({ title: d.title, summary: firstSentence(d.content) })),
      suggestions: def ? suggestionsFor(s, def) : [],
    };
  });
}

export type DemoSitePayload = ReturnType<typeof demoSitesPayload>[number];

/**
 * The sites as /demo/sites.json serves them: each with the installed gallery's widget (null when not installed), its page
 * in the colour that widget is saved with, so page and chat agree on a gallery installed by an earlier version or
 * recoloured in the console (installing never changes a widget that exists); the site's own colour without one.
 */
export function withInstalled(sites: DemoSitePayload[], found: Map<string, InstalledSite>) {
  return sites.map((site) => {
    const w = found.get(galleryKey(site));
    return { ...site, accent: w?.accent && /^#[0-9a-f]{6}$/i.test(w.accent) ? w.accent : site.accent, widgetId: w?.widgetId ?? null };
  });
}

function firstSentence(md: string): string {
  const line = md.split("\n").find((l) => l.trim() && !l.startsWith("#")) ?? "";
  const m = line.match(/^(.+?[.!?])(\s|$)/);
  return (m?.[1] ?? line).trim().slice(0, 160);
}

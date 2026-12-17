/**
 * A new organisation's site on day one (admin API): the sections of its site as read from its address, the sources
 * proposed for them, how far the attached sources cover them, the organisation's own facts, and a generated list of
 * a source's pages. See docs/knowledge.md, «A new site on day one».
 */
import { z } from "zod";
import { AccessTag, HttpUrl, KnowledgeSource, LanguageCode, SOURCE_MAX_PAGES } from "./admin.js";
import { Text } from "./text.js";

/**
 * Sections that sites of public bodies usually have, recognised by their words and addresses: `services`, `offices`,
 * `news`, and `transparency` (the legally required transparency section). Null for any other section.
 */
export const SiteSectionKind = z.enum(["services", "offices", "news", "transparency"]);
export type SiteSectionKind = z.infer<typeof SiteSectionKind>;

/**
 * Where a section was found: the main menu, the page footer, another link of the home page, the site's sitemap, or by
 * asking for its usual address.
 */
export const SiteSectionFound = z.enum(["menu", "footer", "page", "sitemap", "address"]);
export type SiteSectionFound = z.infer<typeof SiteSectionFound>;

/** One section of a site. */
export const SiteSection = z.object({
  /** Its address path without a final slash (`/servizi`); `/` is never a section. */
  key: z.string(),
  /** In the site's own words: the menu's or link's text, or the address made readable. */
  label: z.string(),
  /** Its first page. */
  url: z.string(),
  kind: SiteSectionKind.nullable(),
  found: z.array(SiteSectionFound),
  /** Pages the site's sitemap lists in it; null without a sitemap, or for a section on another site. */
  pages: z.number().int().nullable(),
  /** On another host than the site read (a transparency section kept by a supplier, say). */
  otherSite: z.boolean(),
});
export type SiteSection = z.infer<typeof SiteSection>;

/**
 * What reading the address left unknown, as a code for clients to word: `robots_closed`, the site's robots.txt closes
 * its home page to our reader; `robots_unknown`, its robots.txt answered an error, so its rules are unknown and no page
 * was read (a sync would read none either); `home_unread`, the home page could not be read (`status`, when it answered); `no_menu`,
 * no main menu was found on the home page; `no_sitemap`, the site lists no sitemap and none is at its usual address;
 * `sitemap_unread`, a sitemap could not be read (`url`); `sitemap_cut`, the sitemaps list more pages than are counted
 * (`limit`); `stopped`, the reading took longer than it may (`seconds`) and kept what it had.
 */
export const SiteReadNote = z.discriminatedUnion("code", [
  z.object({ code: z.literal("robots_closed"), params: z.object({}) }),
  z.object({ code: z.literal("robots_unknown"), params: z.object({}) }),
  z.object({ code: z.literal("home_unread"), params: z.object({ status: z.number().int().nullable() }) }),
  z.object({ code: z.literal("no_menu"), params: z.object({}) }),
  z.object({ code: z.literal("no_sitemap"), params: z.object({}) }),
  z.object({ code: z.literal("sitemap_unread"), params: z.object({ url: z.string() }) }),
  z.object({ code: z.literal("sitemap_cut"), params: z.object({ limit: z.number().int() }) }),
  z.object({ code: z.literal("stopped"), params: z.object({ seconds: z.number().int() }) }),
]);
export type SiteReadNote = z.infer<typeof SiteReadNote>;

/** A site as read from its address; the coverage check uses the last reading of each site. */
export const SiteRead = z.object({
  /** The site's origin (`https://www.example.org`), after the home page's redirects. */
  origin: z.string(),
  /** Its name, from its pages' metadata or title; null when it has none. */
  name: z.string().nullable(),
  /** The first sitemap read, and the site's pages the sitemaps list; null without one. */
  sitemap: z.object({ url: z.string(), pages: z.number().int() }).nullable(),
  sections: z.array(SiteSection),
  notes: z.array(SiteReadNote),
  readAt: z.string(),
});
export type SiteRead = z.infer<typeof SiteRead>;

/**
 * Why a source is proposed, and ticked or not:
 * - `whole_site`: the whole site in one source (its sitemap, or a crawl from its home page), ticked;
 * - `not_in_site`: a section the whole-site source would not read (not in the sitemap, or on another site), ticked;
 * - `section`: one section as a source of its own; unticked, since the whole-site source reads it too (two sources
 *   would hold the same pages);
 * - `checked_by_person`: a section with a high cost of a wrong answer (the transparency section), never ticked: a
 *   person decides;
 * - `exists`: a source of this organisation already reads this address, unticked.
 */
export const SourceProposalReason = z.enum(["whole_site", "not_in_site", "section", "checked_by_person", "exists"]);
export type SourceProposalReason = z.infer<typeof SourceProposalReason>;

/** A source proposed for a site: what POST /v1/admin/sources/site-setup creates when the person ticks it. */
export const SourceProposal = z.object({
  /** Stable within one reading: `site`, or `section:<key>`. */
  id: z.string(),
  name: z.string(),
  type: z.enum(["url", "sitemap", "website"]),
  url: z.string(),
  maxPages: z.number().int(),
  /** The section it reads (its key); null for the whole site. */
  section: z.string().nullable(),
  kind: SiteSectionKind.nullable(),
  /** Pages the sitemap lists for it; null when unknown. */
  pages: z.number().int().nullable(),
  ticked: z.boolean(),
  reason: SourceProposalReason,
  /** Proposed with a generated list of its pages (see ListDocumentView): the whole site, services and offices. */
  listDocument: z.boolean(),
  /** The source that already reads this address (`reason: exists`). */
  existingSourceId: z.string().nullable(),
});
export type SourceProposal = z.infer<typeof SourceProposal>;

/** The organisation's facts found on the site's home page (footer, metadata), to fill the form with; nothing is saved. */
export const SuggestedFacts = z.object({
  name: z.string().nullable(),
  address: z.string().nullable(),
  phones: z.array(z.string()),
  emails: z.array(z.string()),
  website: z.string().nullable(),
});
export type SuggestedFacts = z.infer<typeof SuggestedFacts>;

/** Body of POST /v1/admin/sources/site-proposals. */
export const SiteProposalsInput = z.object({ url: HttpUrl });
export type SiteProposalsInput = z.infer<typeof SiteProposalsInput>;

export const SiteProposals = z.object({ site: SiteRead, proposals: z.array(SourceProposal), facts: SuggestedFacts });
export type SiteProposals = z.infer<typeof SiteProposals>;

/** One source to create from a site's proposals (the ticked ones, as the person may have changed them). */
export const SiteSetupSource = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(["url", "sitemap", "website"]),
  url: HttpUrl,
  maxPages: z.number().int().min(1).max(SOURCE_MAX_PAGES).default(200),
  syncIntervalHours: z.number().int().min(1).max(720).nullable().optional(),
  access: z.array(AccessTag).min(1).max(20).default(["public"]),
  listDocument: z.boolean().default(false),
});
export type SiteSetupSource = z.infer<typeof SiteSetupSource>;

/**
 * Body of POST /v1/admin/sources/site-setup. `assistantIds`: assistants that search the sources made (a new version of
 * each); adding them needs the right to change assistants (config:write).
 */
export const SiteSetupInput = z.object({
  sources: z.array(SiteSetupSource).min(1).max(30),
  assistantIds: z.array(z.string().min(1).max(100)).max(50).default([]),
});
export type SiteSetupInput = z.infer<typeof SiteSetupInput>;

export const SiteSetupResult = z.object({
  /** The sources made, each queued for its first read. */
  created: z.array(KnowledgeSource),
  /** Those not made because a source of the same type already reads the same address: that source's id. */
  skipped: z.array(z.object({ url: z.string(), type: z.string(), sourceId: z.string() })),
  /** The assistants that search them now (those of `assistantIds`). */
  assistantIds: z.array(z.string()),
});
export type SiteSetupResult = z.infer<typeof SiteSetupResult>;

/**
 * How far the sources cover one section: `covered`, documents of the sources are pages of it; `partial`, fewer than
 * half of the pages its sitemap lists; `waiting`, no page of it yet, but a source that reads it has not finished its
 * first read; `missing`, no source holds or reads it (the gap to show).
 */
export const SectionCoverageState = z.enum(["covered", "partial", "waiting", "missing"]);
export type SectionCoverageState = z.infer<typeof SectionCoverageState>;

export const SectionCoverage = SiteSection.extend({
  state: SectionCoverageState,
  /** Documents of the sources that are pages of this section. */
  documents: z.number().int(),
  /** The sources that hold them, or that will read it (`waiting`). */
  sourceIds: z.array(z.string()),
});
export type SectionCoverage = z.infer<typeof SectionCoverage>;

/** One site's sections against the organisation's sources. */
export const SiteCoverageOfSite = z.object({
  origin: z.string(),
  name: z.string().nullable(),
  readAt: z.string(),
  sections: z.array(SectionCoverage),
  /** How many sections are `missing`. */
  missing: z.number().int(),
});
export type SiteCoverageOfSite = z.infer<typeof SiteCoverageOfSite>;

/** GET /v1/admin/site-coverage: each site read (POST …/site-proposals) against the organisation's sources. */
export const SiteCoverage = z.object({ sites: z.array(SiteCoverageOfSite) });
export type SiteCoverage = z.infer<typeof SiteCoverage>;

const Line = (max: number) => Text().pipe(z.string().trim().min(1).max(max));
const OptionalLine = (max: number) => Text().pipe(z.string().trim().max(max)).nullable().optional();

/** An office of the organisation, with its opening hours as people write them. */
export const OrganizationOffice = z.object({
  name: Line(200),
  address: OptionalLine(300),
  /** Opening hours in the organisation's words («lunedì–venerdì 9–12; martedì e giovedì anche 15–17»). */
  hours: OptionalLine(1000),
  phone: OptionalLine(50),
  email: OptionalLine(200),
  url: HttpUrl.nullable().optional(),
  notes: OptionalLine(1000),
});
export type OrganizationOffice = z.infer<typeof OrganizationOffice>;

/**
 * The organisation's own facts, as the people who run it enter them. They become one document, in a source of their
 * own that is added to every assistant when first saved, so that answers find them where the site does not say them.
 * `language`: the language they are written in; the document's own words follow it.
 */
export const OrganizationFacts = z.object({
  name: Line(200),
  address: OptionalLine(300),
  phone: OptionalLine(50),
  email: OptionalLine(200),
  website: HttpUrl.nullable().optional(),
  /** Other ways to reach it, each with its label (certified e-mail, a toll-free number, a chat). */
  contacts: z.array(z.object({ label: Line(80), value: Line(300) })).max(20).default([]),
  offices: z.array(OrganizationOffice).max(50).default([]),
  language: LanguageCode.default("en"),
});
export type OrganizationFacts = z.infer<typeof OrganizationFacts>;

/** Body of PUT /v1/admin/organization-facts; `facts: null` removes them, with their document and source. */
export const OrganizationFactsInput = z.object({
  facts: OrganizationFacts.nullable(),
  /** As read: refused with 409 `changed` when someone saved since (see Revision). */
  revision: z.number().int().min(0).optional(),
});
export type OrganizationFactsInput = z.infer<typeof OrganizationFactsInput>;

export const OrganizationFactsView = z.object({
  facts: OrganizationFacts.nullable(),
  /** The source that holds their document; null without facts. */
  sourceId: z.string().nullable(),
  /** The assistants that search that source. */
  assistantIds: z.array(z.string()),
  revision: z.number().int(),
});
export type OrganizationFactsView = z.infer<typeof OrganizationFactsView>;

/** Body of POST /v1/admin/sources/{id}/list-document. */
export const ListDocumentInput = z.object({ on: z.boolean() });
export type ListDocumentInput = z.infer<typeof ListDocumentInput>;

/**
 * A source's generated list of its pages (title and address of each, grouped by the site's sections), kept as one more
 * document of the source so that a question asking for a whole list finds it. Made again after each read of the source.
 */
export const ListDocumentView = z.object({
  sourceId: z.string(),
  on: z.boolean(),
  /** Its document; null while off, or while the source has no pages. */
  documentId: z.string().nullable(),
  /** Pages in the list, and pages of the source (the list stops at LIST_DOCUMENT_MAX). */
  listed: z.number().int(),
  pages: z.number().int(),
});
export type ListDocumentView = z.infer<typeof ListDocumentView>;

/** The most pages one generated list holds. */
export const LIST_DOCUMENT_MAX = 1000;

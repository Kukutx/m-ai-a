// The Knowledge page's logic: sources in words (C07, C08), the source form as data (what it sends, and the merge after
// someone else saved meanwhile), and verified answers' question lines and import rows.
import { describe, expect, it } from "vitest";
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { answerFor, firstQuestion, mergeLines, rowPlace, skipReason, withoutCitations } from "../src/knowledge/answers";
import { createBody, keepMyChanges, newSourceForm, parseHeaders, patchBody, revisionOf, sourceFormOf, withType } from "../src/pages/knowledge/sourceForm";
import { accessChoice, accessText, nameFromAddress, shortWhen, statusBadge, syncChoices, syncInterval, syncProblem } from "../src/pages/knowledge/sourceWords";

const t = (key: string, ...args: unknown[]) => key.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));
const w = { t, lang: "en" as const };

const source = (over: Partial<KnowledgeSource> = {}): KnowledgeSource =>
  ({
    id: "src_1",
    name: "Help",
    description: null,
    type: "website",
    url: "https://www.example.com/help/",
    access: ["public"],
    maxPages: 200,
    syncIntervalHours: 24,
    status: "succeeded",
    documentCount: 3,
    lastIngestedAt: "2026-12-01T10:00:00Z",
    lastError: null,
    config: null,
    feed: null,
    syncNotes: [],
    shorterList: null,
    createdAt: "2026-11-01T10:00:00Z",
    ...over,
  }) as KnowledgeSource;

describe("sources in words", () => {
  it("says the update interval in words, never in hours of a week (C07)", () => {
    expect(syncInterval(w, 0)).toBe("Manual");
    expect(syncInterval(w, null)).toBe("Manual");
    expect(syncInterval(w, 24)).toBe("Daily");
    expect(syncInterval(w, 168)).toBe("Weekly");
    expect(syncInterval(w, 336)).toBe("Every 2 weeks");
    expect(syncInterval(w, 48)).toBe("Every 2 days");
    expect(syncInterval(w, 6)).toBe("Every 6 hours");
    expect(syncInterval(w, 1)).toBe("Every hour");
  });

  it("says when a source was read as her screen does: today, yesterday, else the day", () => {
    const now = new Date(2026, 11, 15, 18, 0);
    expect(shortWhen("en-GB", new Date(2026, 11, 15, 9, 44).toISOString(), now)).toBe("today, 09:44");
    expect(shortWhen("it", new Date(2026, 11, 14, 23, 5).toISOString(), now)).toBe("ieri, 23:05");
    expect(shortWhen("it", new Date(2026, 11, 11, 10, 0).toISOString(), now)).toBe("11/12/2026");
    expect(shortWhen("it", null, now)).toBe("—");
  });

  it("offers a feed no weekly read, and keeps an interval set elsewhere among the choices", () => {
    expect(syncChoices(w, 24, true).map(([v]) => v)).toEqual([0, 6, 24]);
    expect(syncChoices(w, 24, false).map(([v]) => v)).toEqual([0, 6, 24, 168]);
    expect(syncChoices(w, 72, false).at(-1)).toEqual([72, "Every 3 days"]);
  });

  it("tells who may read a source as one of three choices", () => {
    expect(accessChoice(["public"])).toBe("public");
    expect(accessChoice(["users"])).toBe("users");
    expect(accessChoice(["staff", "hr"])).toBe("groups");
    expect(accessChoice(["public", "staff"])).toBe("groups");
    expect(accessText(t, ["staff", "hr"])).toBe("Access groups: staff, hr");
  });

  it("names a new source after its address", () => {
    expect(nameFromAddress("https://www.example.com/help/")).toBe("example.com/help");
    expect(nameFromAddress("https://docs.example.com")).toBe("docs.example.com");
    expect(nameFromAddress("ftp://example.com/")).toBe("");
    expect(nameFromAddress("example")).toBe("");
  });

  it("shows amber for a sync that kept what it did not reach", () => {
    expect(statusBadge(t, source()).tone).toBe("success");
    expect(statusBadge(t, source({ shorterList: { id: "l1" } as KnowledgeSource["shorterList"] }))).toEqual({ text: "list to accept", tone: "warning" });
    expect(statusBadge(t, source({ syncNotes: [{ code: "page_limit", params: {} }] as KnowledgeSource["syncNotes"] })).text).toBe("updated in part");
    // Pages found gone and removed are not a partial read.
    expect(statusBadge(t, source({ syncNotes: [{ code: "gone_removed", params: {} }] as KnowledgeSource["syncNotes"] })).tone).toBe("success");
    expect(statusBadge(t, source({ status: "failed" })).tone).toBe("attention");
    expect(statusBadge(t, source({ status: "running" })).tone).toBe("warning");
  });

  it("words a failed sync from its code, with what to do and the address (C08)", () => {
    expect(syncProblem(w, { code: "site_unreachable", params: { url: "https://example.com", reason: "timeout" } }, "website")).toEqual({
      said: "The address did not answer in time.",
      todo: "Sync again later; if it keeps happening, ask whoever runs the site.",
      url: "https://example.com",
    });
    // A refusal points at the headers only where the source has them.
    expect(syncProblem(w, { code: "http_status", params: { status: 401, url: "https://api.example.com/x" } }, "api")?.todo).toBe("Check the headers with the API key or token (Edit).");
    expect(syncProblem(w, { code: "http_status", params: { status: 403, url: "https://example.com/" } }, "website")?.todo).toBe("Check that the page is public.");
    expect(syncProblem(w, { code: "http_status", params: { status: 503, url: "https://example.com/" } }, "website")?.said).toBe("The server there answered with error 503.");
    expect(syncProblem(w, { code: "no_pages", params: { failed: 1 } }, "website")?.said).toBe("No page could be read: 1 failed.");
    expect(syncProblem(w, { code: "no_pages", params: { failed: 1200 } }, "website")?.said).toBe("No page could be read: 1,200 failed, for different reasons.");
    expect(syncProblem(w, { code: "no_pages", params: { failed: 0 } }, "website")?.said).toMatch(/no text to keep/);
    expect(syncProblem(w, { code: "list_empty", params: { listedBy: "llms_txt" } }, "sitemap")?.said).toBe("llms.txt listed no pages, so nothing was removed.");
    expect(syncProblem(w, { code: "address_not_allowed", params: { reason: "credentials" } }, "sitemap")?.said).toMatch(/user name and password/);
    expect(syncProblem(w, { code: "address_not_allowed", params: { reason: "protocol" } }, "website")?.url).toBeUndefined();
    expect(syncProblem(w, null, "website")).toBeNull();
    // A code from a newer server: no sentence, so the page shows the technical details only.
    expect(syncProblem(w, { code: "brand_new", params: {} } as never, "website")).toBeNull();
  });
});

describe("the source form", () => {
  it("starts a new source on a website read daily by every visitor", () => {
    const f = newSourceForm();
    expect(f).toMatchObject({ type: "website", access: "public", maxPages: "200", sync: 24 });
    expect(f.feed.nextPath).toBe("next");
  });

  it("caps a feed at 100 items and less than a week between reads", () => {
    const f = withType({ ...newSourceForm(), maxPages: "500", sync: 168 }, "suggestions");
    expect(f.maxPages).toBe("100");
    expect(f.sync).toBe(24);
    expect(withType({ ...newSourceForm(), maxPages: "50", sync: 6 }, "suggestions")).toMatchObject({ maxPages: "50", sync: 6 });
  });

  it("keeps a feed's sizing apart: through a feed and back, a site's pages and sync are as they were typed", () => {
    const drafts = {};
    const site = { ...newSourceForm(), maxPages: "800", sync: 168 };
    const feed = withType(site, "suggestions", drafts);
    expect(feed).toMatchObject({ maxPages: "100", sync: 24 });
    const back = withType({ ...feed, maxPages: "40" }, "website", drafts);
    expect(back).toMatchObject({ maxPages: "800", sync: 168 });
    // And the feed's own sizing comes back with the feed.
    expect(withType(back, "suggestions", drafts)).toMatchObject({ maxPages: "40", sync: 24 });
    // Between two types that are not feeds nothing changes.
    expect(withType(site, "api", drafts)).toMatchObject({ maxPages: "800", sync: 168 });
  });

  it("sends no page limit for a type without pages, and no description for a feed", () => {
    const typed = { ...newSourceForm(), name: "Notes", description: "For staff", maxPages: "99999" };
    expect(createBody({ ...typed, type: "manual" }, undefined)).not.toHaveProperty("maxPages");
    expect(createBody({ ...typed, type: "answers" }, undefined)).not.toHaveProperty("maxPages");
    expect(createBody({ ...typed, type: "website" }, undefined)).toMatchObject({ maxPages: 99999, description: "For staff" });
    expect(createBody({ ...withType(typed, "suggestions"), url: "https://example.com/feed" }, undefined).description).toBeNull();
  });

  it("reads headers only as a JSON object of texts", () => {
    expect(parseHeaders("")).toEqual({ ok: true, value: undefined });
    expect(parseHeaders('{"Authorization":"Bearer x"}')).toEqual({ ok: true, value: { Authorization: "Bearer x" } });
    expect(parseHeaders('{"n":1}')).toEqual({ ok: false });
    expect(parseHeaders("[]")).toEqual({ ok: false });
    expect(parseHeaders("{oops")).toEqual({ ok: false });
  });

  it("sends what each kind of source has", () => {
    const site = { ...newSourceForm(), name: " Help ", url: " https://example.com/help/ ", access: "groups" as const, groups: "staff, hr staff" };
    expect(createBody(site, undefined)).toEqual({
      name: "Help",
      description: null,
      type: "website",
      url: "https://example.com/help/",
      access: ["staff", "hr"],
      maxPages: 200,
      syncIntervalHours: 24,
    });
    // Filled by hand: no address and no interval.
    expect(createBody({ ...newSourceForm(), type: "manual", name: "Files", url: "https://ignored" }, undefined)).toMatchObject({ url: null, syncIntervalHours: null });
    // A feed is public and has no description.
    const feed = createBody({ ...withType(newSourceForm(), "suggestions"), name: "Popular", url: "https://example.com/feed", access: "users" }, { "X-Key": "k" });
    expect(feed.access).toEqual(["public"]);
    expect(feed.feed).toMatchObject({ itemsPath: "items", pagination: { type: "nextUrl", nextPath: "next" }, headers: { "X-Key": "k" } });
    expect(patchBody(sourceFormOf(source({ type: "suggestions", feed: null })), undefined, undefined)).not.toHaveProperty("description");
  });

  it("joins the content fields in the order written and leaves stored headers alone unless typed", () => {
    const f = { ...newSourceForm(), type: "api" as const, name: "News", url: "https://api.example.com/news" };
    f.api = { ...f.api, title: "title", body: "summary, body", pagination: "page", param: "p", size: "50" };
    const body = createBody(f, undefined);
    expect(body.config).toMatchObject({ fields: { title: "title", body: ["summary", "body"] }, pagination: { type: "page", param: "p", size: 50 } });
    expect(body.config).not.toHaveProperty("headers");
  });

  it("sends the revision read once the server gives one, and none before (B7)", () => {
    const s = source();
    expect(revisionOf(s)).toBeUndefined();
    expect(patchBody(sourceFormOf(s), undefined, undefined)).not.toHaveProperty("revision");
    expect(revisionOf({ ...s, revision: 7 })).toBe(7);
    expect(patchBody(sourceFormOf(s), undefined, 7)).toMatchObject({ revision: 7 });
  });

  it("after someone else saved, keeps this person's changes over the saved source and takes the rest (C15)", () => {
    const opened = sourceFormOf(source({ type: "api", config: { itemsPath: "data", fields: { title: "t", body: "b" } } as KnowledgeSource["config"] }));
    const mine = { ...opened, name: "Mine", api: { ...opened.api, title: "headline" } };
    const theirs = { ...opened, description: "Theirs", maxPages: "50", api: { ...opened.api, itemsPath: "items", title: "name" } };
    const merged = keepMyChanges(opened, mine, theirs);
    expect(merged.name).toBe("Mine");
    expect(merged.description).toBe("Theirs");
    expect(merged.maxPages).toBe("50");
    expect(merged.api.itemsPath).toBe("items");
    // Both changed it: this person's value, which they see and can check.
    expect(merged.api.title).toBe("headline");
  });
});

describe("verified answers", () => {
  it("reads question lines as the server stores them", () => {
    expect(firstQuestion("\n  # How do I pay?\nPayment methods")).toBe("How do I pay?");
    expect(withoutCitations("Pay online [1]. Or at the desk [12].")).toBe("Pay online. Or at the desk.");
  });

  it("finds the answer a question already has in any wording, and merges the lines once each", () => {
    const answers = [{ id: "a", question: "How do I pay?\nPayment methods" }];
    expect(answerFor(answers, "payment   METHODS")?.id).toBe("a");
    expect(answerFor(answers, "Opening hours")).toBeUndefined();
    expect(mergeLines("How do I pay?\nPayment methods", "# payment methods\nCan I pay by card?")).toBe("How do I pay?\nPayment methods\nCan I pay by card?");
  });

  it("says where a skipped row is and why", () => {
    expect(rowPlace(w, { row: 4, line: 4 })).toBe("Row 4");
    expect(rowPlace(w, { row: 4, line: 7 })).toBe("Row 4 (line 7 of the file)");
    expect(rowPlace(w, { row: null, line: 9 })).toBe("Line 9 of the file");
    expect(skipReason(w, { code: "answer_too_long", params: { length: 25000, max: 20000 } })).toBe("the answer is too long (25,000 of 20,000 characters)");
    expect(skipReason(w, { code: "question_missing" })).toBe("no question");
    expect(skipReason(w, { code: "duplicate_question", params: { row: 1200 } })).toBe("the same question is in row 1,200, which was imported instead");
    expect(skipReason(w, { code: "extra_columns" })).toMatch(/^more than two columns/);
    expect(skipReason(w, { code: "extra_columns", params: { columns: 3 } })).toBe("a cell past the 3 columns the first row names: remove it, or name its column in the first row");
  });
});

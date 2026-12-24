/**
 * The readiness check per widget (checks.ts, readiness.ts, routes/readiness.ts), the "available until" date
 * of model connections, how their output is marked, and the minors safeguards of the templates. The API
 * part runs against Postgres (TEST_DATABASE_URL; the schema is dropped and recreated).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { marksOutput, ModelConnectionInput, OUTPUT_MARKINGS, type ReadinessItem } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { availabilityOf, dayOf, daysUntil } from "../src/models/expiry.js";
import { AnthropicChat } from "../src/models/anthropic.js";
import { defaultModelsFile, ModelRegistry } from "../src/models/registry.js";
import { applies, checkById, CHECKS, evaluate, fingerprint, MARKING_FROM_TOKENS, setPrivacyReviewMode, type CheckDef, type ReadinessContext } from "../src/readiness/checks.js";
import { confirmProblem, readinessSource } from "../src/readiness/readiness.js";
import { apiScopeKey } from "../src/knowledge/apiSyncState.js";
import type { SourceRow } from "../src/db/store.js";
import { createServices } from "../src/services.js";
import { listTemplates, MINORS_TAG, minorsLine, TEMPLATES, templateFor } from "../src/templates/assistants.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example";

/** A widget that passes every computed check; each test breaks one thing. */
function ready(over: Partial<ReadinessContext> = {}): ReadinessContext {
  return {
    widget: {
      id: "wgt_1",
      allowedOrigins: [ORIGIN],
      privacyUrl: "https://www.comune.example/privacy",
      privacyUrls: {},
      privacyAck: { enabled: false, texts: {}, reaskDays: null },
      features: { history: true, storage: "local", voice: false, attachments: false, feedback: true },
      access: "everyone",
      paused: null,
    },
    assistant: {
      id: "ast_1",
      modelAlias: "standard",
      disclaimer: null,
      disclaimers: {},
      sourceIds: ["src_1"],
      groundedOnly: true,
      handoff: { enabled: true, url: null },
      moderation: true,
      promptInjection: true,
      redactPii: true,
      memory: false,
      clientTools: false,
    },
    dataFlows: { models: ["k-main"], actions: [], mcpServers: [], webhooks: [], weeklyDigest: false },
    template: { id: "public-services", moderation: true, promptInjection: true, redactPii: true },
    tags: new Set(),
    retentionDays: 90,
    sources: [{ id: "src_1", name: "Sito", status: "succeeded", lastIngestedAt: new Date() }],
    languageModel: true,
    writers: [{ id: "mdl_1", name: "Main", connected: true, marking: "upstream", key: "k-main" }],
    writerKeys: ["k-main"],
    firstModel: { key: "k-main", name: "Main" },
    connections: [{ id: "mdl_1", name: "Main", model: "m", enabled: true, availableUntil: null, availability: "ok", daysLeft: null }],
    answerMaxTokens: 4096,
    suites: [{ id: "evs_1", name: "Orari", caseCount: 3, lastRun: { status: "completed", total: 10, passed: 9, createdAt: new Date(), modelAlias: "standard", firstModel: { key: "k-main", name: "Main" } } }],
    operators: 1,
    handoffWebhooks: 0,
    evalPassPercent: 80,
    // One language: the items on texts in other languages do not apply.
    languages: { widget: "it", installation: "en", assistant: null, interfaces: ["it", "en"], assistantVersions: {}, widgetVersions: {} },
    // No suggested questions: their items do not apply.
    suggestions: { lists: [], feed: null },
    installation: { securityContact: true, publicHttps: true },
    ...over,
  };
}
const item = (ctx: ReadinessContext, id: string, confirmations = new Map()): ReadinessItem | undefined => evaluate(ctx, confirmations).find((i) => i.id === id);
const state = (ctx: ReadinessContext, id: string) => {
  const i = item(ctx, id);
  return i ? `${i.state}:${i.reason ?? ""}` : "absent";
};

describe("readiness checks", () => {
  it("passes every computed check on a widget set up completely; the manual one stays open", () => {
    const items = evaluate(ready(), new Map());
    expect(items.filter((i) => i.state === "todo").map((i) => i.id)).toEqual(["privacy_review"]);
    // Tagged checks are left out without the tag.
    expect(items.some((i) => i.id === "minors_safeguards")).toBe(false);
  });

  it("has unique ids, known severities, a fix page and either a rule or a person", () => {
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
    for (const c of CHECKS) {
      expect(["blocking", "advice"]).toContain(c.severity);
      expect(c.page).toMatch(/^[a-z]+$/);
      expect(!!c.manual !== !!c.evaluate).toBe(true);
    }
  });

  it("allowed websites: none, any site, listed", () => {
    expect(state(ready({ widget: { ...ready().widget, id: "w", allowedOrigins: [], privacyUrl: "https://x.example/p" } }), "allowed_websites")).toBe("todo:none");
    expect(state(ready({ widget: { ...ready().widget, id: "w", allowedOrigins: ["*"], privacyUrl: "https://x.example/p" } }), "allowed_websites")).toBe("todo:any_site");
    expect(state(ready({ widget: { ...ready().widget, id: "w", allowedOrigins: ["https://*.example.com"], privacyUrl: "https://x.example/p" } }), "allowed_websites")).toBe("ok:");
    expect(item(ready({ widget: { ...ready().widget, id: "w", allowedOrigins: [], privacyUrl: null } }), "allowed_websites")!.fix).toEqual({ page: "widgets", id: "w" });
  });

  it("model: quotes only is open until confirmed as intended", () => {
    const ctx = ready({ languageModel: false });
    const open = item(ctx, "model")!;
    expect([open.state, open.reason, open.confirmable, open.params]).toEqual(["todo", "quotes_only", true, { alias: "standard" }]);
    const confirmation = { by: "Anna", at: "2026-12-04T10:00:00.000Z", note: "no GPU yet", scope: "widget" as const, fingerprint: fingerprint(checkById("model")!, ctx, "quotes_only") };
    const done = item(ctx, "model", new Map([["model", confirmation]]))!;
    expect([done.state, done.confirmable, done.confirmation]).toEqual(["confirmed", true, { by: "Anna", at: confirmation.at, note: "no GPU yet", scope: "widget", outdated: false }]);
    // A confirmation of a computed, not confirmable check is ignored.
    expect(item(ready({ retentionDays: null }), "retention", new Map([["retention", confirmation]]))!.state).toBe("todo");
  });

  it("official websites: said when no model of the assistant can search them, or its data is kept private", () => {
    // Off: nothing to say.
    expect(state(ready(), "official_sources")).toBe("absent");
    expect(state(ready({ officialSearch: "ready" }), "official_sources")).toBe("ok:");
    const open = item(ready({ officialSearch: "no_search_model" }), "official_sources")!;
    expect([open.state, open.reason, open.severity, open.params, open.fix]).toEqual(["todo", "no_search_model", "advice", { alias: "standard" }, { page: "assistants", id: "ast_1" }]);
    expect(state(ready({ officialSearch: "private" }), "official_sources")).toBe("todo:private");
    // With quotes only the model item says it already.
    expect(state(ready({ officialSearch: "no_search_model", languageModel: false }), "official_sources")).toBe("absent");
  });

  it("actions that may write and run without asking: advice, open until each asks or the list is confirmed", () => {
    expect(state(ready(), "actions_confirm")).toBe("absent");
    const asking = { id: "act_1", title: "Book", method: "POST", url: "https://shop.example/book", confirm: true };
    expect(state(ready({ actions: [asking] }), "actions_confirm")).toBe("ok:");
    const lookup = { id: "act_2", title: "Lookup", method: "POST", url: "https://shop.example/lookup", confirm: false };
    // A GET only reads: it is not on the list, and alone it brings no item.
    const reads = { id: "act_0", title: "Hours", method: "GET", url: "https://shop.example/hours", confirm: false };
    expect(state(ready({ actions: [reads] }), "actions_confirm")).toBe("absent");
    const ctx = ready({ actions: [asking, lookup, reads] });
    const open = item(ctx, "actions_confirm")!;
    expect([open.state, open.reason, open.severity, open.confirmable, open.params, open.fix]).toEqual([
      "todo",
      "not_asking",
      "advice",
      true,
      { actions: [{ id: "act_2", title: "Lookup", method: "POST" }] },
      { page: "actions", id: "act_2" },
    ]);
    // A POST that only reads: the list is confirmed as it is, and opens again when another action joins it.
    const confirmation = { by: "an administrator", at: "2026-12-17T10:00:00.000Z", note: "reads only", scope: "widget" as const, fingerprint: fingerprint(checkById("actions_confirm")!, ctx, "not_asking") };
    expect(item(ctx, "actions_confirm", new Map([["actions_confirm", confirmation]]))!.state).toBe("confirmed");
    const more = ready({ actions: [...ctx.actions!, { id: "act_3", title: "Cancel", method: "DELETE", url: "https://shop.example/cancel", confirm: false }] });
    expect(item(more, "actions_confirm", new Map([["actions_confirm", confirmation]]))!.state).toBe("todo");
    // The same action pointed at another address: confirmed for what it called before, so open again.
    const moved = ready({ actions: [asking, { ...lookup, url: "https://shop.example/orders/delete" }] });
    expect(item(moved, "actions_confirm", new Map([["actions_confirm", confirmation]]))!.state).toBe("todo");
  });

  it("on a channel: the actions that ask first are never performed there, so they are named", () => {
    const channel = (actions: ReadinessContext["actions"]) => ready({ ...(actions ? { actions } : {}), widget: { ...ready().widget, kind: "channel" } });
    const book = { id: "act_1", title: "Book", method: "POST", url: "https://shop.example/book", confirm: true };
    const hours = { id: "act_2", title: "Hours", method: "GET", url: "https://shop.example/hours", confirm: false };
    const own = { id: "act_3", title: "My requests", method: "GET", url: "https://shop.example/mine", confirm: true };
    expect(state(channel(undefined), "actions_channel")).toBe("absent");
    expect(state(channel([hours, { ...book, confirm: false }]), "actions_channel")).toBe("ok:");
    const ctx = channel([hours, book, own]);
    const open = item(ctx, "actions_channel")!;
    expect([open.state, open.reason, open.severity, open.confirmable, open.params, open.fix]).toEqual([
      "todo",
      "cannot_ask",
      "advice",
      true,
      { actions: [{ id: "act_1", title: "Book", method: "POST" }, { id: "act_3", title: "My requests", method: "GET" }] },
      { page: "actions", id: "act_1" },
    ]);
    // Meant for the website: confirmed as it is, and open again when another action joins the list.
    const confirmation = { by: "an administrator", at: "2026-12-17T10:00:00.000Z", note: "for the website", scope: "widget" as const, fingerprint: fingerprint(checkById("actions_channel")!, ctx, "cannot_ask") };
    expect(item(ctx, "actions_channel", new Map([["actions_channel", confirmation]]))!.state).toBe("confirmed");
    expect(item(channel([hours, book, own, { ...book, id: "act_4" }]), "actions_channel", new Map([["actions_channel", confirmation]]))!.state).toBe("todo");
    // Each item in its own place: the website's on a widget, the channel's on a channel.
    expect(state(channel([{ ...book, confirm: false }]), "actions_confirm")).toBe("absent");
    expect(state(ready({ actions: [book] }), "actions_channel")).toBe("absent");
  });

  it("privacy notice and retention", () => {
    expect(state(ready({ widget: { ...ready().widget, id: "w", allowedOrigins: [ORIGIN], privacyUrl: null } }), "privacy_notice")).toBe("todo:missing");
    expect(state(ready({ retentionDays: null }), "retention")).toBe("todo:forever");
    expect(state(ready({ retentionDays: 30 }), "retention")).toBe("ok:");
  });

  it("AI notice: built-in, one that says AI in several languages, or one to confirm", () => {
    const withText = (disclaimer: string | null) => ready({ assistant: { ...ready().assistant, disclaimer } });
    expect(state(withText(null), "ai_disclosure")).toBe("ok:builtin");
    for (const t of ["AI answers can be wrong.", "Risposte generate dall'intelligenza artificiale", "AI 的回答可能有误", "Antworten der KI prüfen"]) expect(state(withText(t), "ai_disclosure")).toBe("ok:says_ai");
    // An automatic process is not an AI: a person reads and confirms such a notice.
    for (const t of ["Check important information.", "Paid support via email", "Stai parlando con un assistente automatico"]) expect(state(withText(t), "ai_disclosure")).toBe("todo:custom_text");
  });

  it("AI notice not shown (theme.aiNotice off, 1.0.56): the widget's AI tag says it, no warning; only the words of a notice that shows count", () => {
    const off = (disclaimer: string | null, disclaimers: Record<string, string> = {}, widget: Partial<ReadinessContext["widget"]> = { noticeOff: true }) =>
      ready({ widget: { ...ready().widget, ...widget }, assistant: { ...ready().assistant, disclaimer, disclaimers } });
    for (const text of [null, "Le risposte possono contenere errori.", "Risposte generate dall'intelligenza artificiale"]) expect(state(off(text), "ai_disclosure")).toBe("ok:tag");
    expect(state(off("AI answers can be wrong.", { it: "Le risposte possono contenere errori." }), "ai_disclosure")).toBe("ok:tag");
    // Shown again: its words count again.
    expect(state(off("Le risposte possono contenere errori.", {}, {}), "ai_disclosure")).toBe("todo:custom_text");
    // A channel opens every conversation with the notice, whatever its widget's theme says.
    expect(state(off("Le risposte possono contenere errori.", {}, { noticeOff: true, kind: "channel" }), "ai_disclosure")).toBe("todo:custom_text");
  });

  it("sources: none, failed, never synced, not needed", () => {
    const src = (status: string, at: Date | null) => [{ id: "s", name: "Sito", status, lastIngestedAt: at }];
    expect(state(ready({ sources: [] }), "sources")).toBe("todo:none");
    expect(state(ready({ sources: [], assistant: { ...ready().assistant, groundedOnly: false } }), "sources")).toBe("ok:none_needed");
    expect(item(ready({ sources: src("failed", new Date()) }), "sources")!.params).toEqual({ sources: ["Sito"] });
    expect(state(ready({ sources: src("failed", new Date()) }), "sources")).toBe("todo:failed");
    expect(state(ready({ sources: src("running", null) }), "sources")).toBe("todo:not_synced");
    expect(state(ready({ sources: src("running", new Date()) }), "sources")).toBe("ok:");
  });

  it("sources: one read in part or with a shorter list to accept is advice naming it; a failed one stays blocking", () => {
    const src = (name: string, over: object = {}) => ({ id: name, name, status: "succeeded", lastIngestedAt: new Date(), ...over });
    const partial = item(ready({ sources: [src("Sito", { readInPart: true }), src("Mappa", { listRefused: true }), src("FAQ")] }), "sources")!;
    expect([partial.state, partial.reason, partial.severity, partial.params]).toEqual(["todo", "partial", "advice", { partial: ["Sito"], refused: ["Mappa"] }]);
    const refused = item(ready({ sources: [src("Mappa", { listRefused: true })] }), "sources")!;
    expect([refused.state, refused.reason, refused.severity, refused.params]).toEqual(["todo", "list_refused", "advice", { partial: [], refused: ["Mappa"] }]);
    // Advice does not make the widget not ready: the same blocking items as a widget read in full.
    const blocking = (ctx: ReadinessContext) => evaluate(ctx, new Map()).filter((i) => i.state === "todo" && i.severity === "blocking").map((i) => i.id);
    expect(blocking(ready({ sources: [src("Sito", { readInPart: true })] }))).toEqual(blocking(ready()));
    const failed = item(ready({ sources: [src("Sito", { readInPart: true }), src("Vecchio", { status: "failed" })] }), "sources")!;
    expect([failed.reason, failed.severity]).toEqual(["failed", "blocking"]);
    expect(state(ready({ sources: [src("Sito", { readInPart: false, listRefused: false })] }), "sources")).toBe("ok:");
  });

  it("sources: read in part and a refused list are read from the source's last sync, as Knowledge shows them", () => {
    const row = (type: string, status: string, syncState: (scope: string) => object | null) => {
      const r = { id: "s", name: "Sito", type, status, last_ingested_at: new Date(), url: "https://www.comune.example/", config: {}, max_pages: 3 };
      return { ...r, sync_state: syncState(apiScopeKey(r)) } as unknown as SourceRow;
    };
    const notes = (...codes: string[]) => (scope: string) => ({ partial: { scope, notes: codes.map((code) => (code === "page_limit" ? { code, params: { limit: 3 } } : { code, params: { count: 2 } })) } });
    const refused = (scope: string) => ({ refused: { scope, digest: "d", items: 2, lastComplete: 9, toRemove: 7, held: false, titles: [] } });
    expect(readinessSource(row("website", "succeeded", notes("page_limit")))).toMatchObject({ readInPart: true, listRefused: false });
    // The pages found gone that a read removed are not a part left unread.
    expect(readinessSource(row("website", "succeeded", notes("gone_removed")))).toMatchObject({ readInPart: false });
    // Read with other settings since: those notes no longer hold.
    expect(readinessSource(row("website", "succeeded", () => ({ partial: { scope: "other", notes: [{ code: "page_limit", params: { limit: 3 } }] } })))).toMatchObject({ readInPart: false });
    expect(readinessSource(row("sitemap", "succeeded", refused))).toMatchObject({ readInPart: false, listRefused: true });
    // A failed sync is said as failed (blocking), not as a list to accept.
    expect(readinessSource(row("sitemap", "failed", refused))).toMatchObject({ listRefused: false });
    expect(readinessSource(row("website", "succeeded", () => null))).toMatchObject({ readInPart: false, listRefused: false });
  });

  it("safeguards follow the template; without a template the check does not apply", () => {
    const off = ready({ assistant: { ...ready().assistant, moderation: false, redactPii: false } });
    expect(item(off, "safeguards")!.params).toEqual({ missing: ["moderation", "redactPii"], template: "public-services" });
    expect(state(ready({ template: null }), "safeguards")).toBe("absent");
    expect(state(ready({ template: { id: "developer-docs" } }), "safeguards")).toBe("absent");
  });

  it("handoff: someone must receive the requests", () => {
    const h = (url: string | null, operators: number, webhooks: number, enabled = true) =>
      state(ready({ assistant: { ...ready().assistant, handoff: { enabled, url } }, operators, handoffWebhooks: webhooks }), "handoff");
    expect(h(null, 0, 0)).toBe("todo:nobody");
    expect(h("https://x.example/contact", 0, 0)).toBe("ok:contact_page");
    expect(h(null, 2, 0)).toBe("ok:operators");
    expect(h(null, 0, 1)).toBe("ok:webhook");
    expect(h(null, 0, 0, false)).toBe("absent");
  });

  it("model end dates: advice before the day, blocking after it", () => {
    const conn = (availability: "ok" | "expiring" | "expired", daysLeft: number | null, enabled = true) => ({ ...ready().connections[0]!, availability, daysLeft, availableUntil: "2027-01-01", enabled });
    expect(state(ready({ connections: [conn("ok", 200)] }), "model_expiry")).toBe("ok:");
    const soon = item(ready({ connections: [conn("expiring", 10)] }), "model_expiry")!;
    expect([soon.state, soon.reason, soon.severity, soon.fix]).toEqual(["todo", "expiring", "advice", { page: "models", id: "mdl_1" }]);
    const gone = item(ready({ connections: [conn("expiring", 10), conn("expired", -3)] }), "model_expiry")!;
    expect([gone.reason, gone.severity]).toEqual(["expired", "blocking"]);
    expect((gone.params.models as { daysLeft: number }[]).map((m) => m.daysLeft)).toEqual([-3, 10]);
    expect(state(ready({ connections: [conn("expired", -3, false)] }), "model_expiry")).toBe("ok:");
  });

  it("security contact (1.0.55): advice while the installation names none, or its address is not https", () => {
    const sec = (securityContact: boolean, publicHttps: boolean) => item(ready({ installation: { securityContact, publicHttps } }), "security_contact")!;
    expect(state(ready(), "security_contact")).toBe("ok:");
    const none = sec(false, true);
    expect([none.state, none.reason, none.severity, none.fix]).toEqual(["todo", "not_set", "advice", { page: "settings", id: null }]);
    // Without a contact, that comes first: the file is not served at all.
    expect(sec(false, false).reason).toBe("not_set");
    expect([sec(true, false).state, sec(true, false).reason]).toEqual(["todo", "not_https"]);
  });

  it("output marking: advice when a model that may answer marks nothing or nobody stated it, failovers and server models too", () => {
    const main = { id: "mdl_1", name: "Main", connected: true, marking: "upstream" as string | null };
    const marking = (...writers: (typeof main)[]) => ready({ writers });
    expect(state(marking(main), "output_marking")).toBe("ok:");
    expect(state(marking({ ...main, marking: "vllm-gumbel" }), "output_marking")).toBe("ok:");
    expect(state(marking({ ...main, marking: "none" }), "output_marking")).toBe("todo:none");
    expect(state(marking({ ...main, marking: null }), "output_marking")).toBe("todo:not_stated");
    expect(item(marking({ ...main, marking: null }), "output_marking")!.severity).toBe("advice");
    // A failover counts: it writes answers when the first one fails.
    const server = { id: "ollama", name: "llama3.2", connected: false, marking: null };
    const both = item(marking(main, server), "output_marking")!;
    expect([both.reason, both.params.models, both.fix]).toEqual(["not_stated", [{ id: "ollama", name: "llama3.2", marking: null, connected: false }], { page: "models", id: null }]);
    expect(state(marking(main, { ...server, marking: "vllm-gumbel" }), "output_marking")).toBe("ok:");
    // Only "none" is said to be none; a model that marks nothing among others that are not stated is still "none".
    expect(state(marking({ ...main, marking: "none" }, server), "output_marking")).toBe("todo:none");
    expect(item(marking({ ...main, marking: null }, server), "output_marking")!.fix).toEqual({ page: "models", id: "mdl_1" });
    // Quotes only writes no answer of its own: nothing to mark; nor would answers capped at the threshold.
    expect(state(ready({ languageModel: false, writers: [] }), "output_marking")).toBe("absent");
    expect(state(ready({ answerMaxTokens: MARKING_FROM_TOKENS, writers: [{ ...main, marking: null }] }), "output_marking")).toBe("absent");
    expect(state(ready({ answerMaxTokens: MARKING_FROM_TOKENS + 1, writers: [{ ...main, marking: null }] }), "output_marking")).toBe("todo:not_stated");
  });

  it("quality tests: missing, never run, running, failed, below the share, another model or alias than at the run", () => {
    const suite = (lastRun: ReadinessContext["suites"][number]["lastRun"], caseCount = 3) => ready({ suites: [{ id: "evs_1", name: "Orari", caseCount, lastRun }] });
    const main = { key: "k-main", name: "Main" };
    const run = (status: string, passed: number, total = 10, createdAt = new Date(), modelAlias: string | null = "standard", firstModel: { key: string; name: string | null } | null = main) => ({ status, passed, total, createdAt, modelAlias, firstModel });
    expect(state(ready({ suites: [] }), "quality_tests")).toBe("todo:no_suite");
    expect(state(suite(null, 0), "quality_tests")).toBe("todo:no_suite");
    expect(state(suite(null), "quality_tests")).toBe("todo:never_run");
    expect(state(suite(run("running", 0)), "quality_tests")).toBe("todo:running");
    expect(state(suite(run("failed", 0)), "quality_tests")).toBe("todo:run_failed");
    expect(state(suite(run("completed", 7)), "quality_tests")).toBe("todo:below");
    expect(item(suite(run("completed", 7)), "quality_tests")!.params).toEqual({ suite: "Orari", passed: 7, total: 10, percent: 70, threshold: 80 });
    expect(state(suite(run("completed", 8)), "quality_tests")).toBe("ok:");
    // Every question of the run was deleted since, and others added.
    expect(state(suite(run("completed", 0, 0)), "quality_tests")).toBe("todo:never_run");
    // The pass mark is inclusive: 80 of 100 passes, 79 does not.
    expect(state(suite(run("completed", 80, 100)), "quality_tests")).toBe("ok:");
    expect(state(suite(run("completed", 79, 100)), "quality_tests")).toBe("todo:below");
    // Another model answers first than at the run: the results say nothing about it.
    const changed = ready({ firstModel: { key: "k-other", name: "Riserva" } });
    expect(state(changed, "quality_tests")).toBe("todo:model_changed");
    expect(item(changed, "quality_tests")!.fix).toEqual({ page: "evals", id: "evs_1" });
    expect(item(changed, "quality_tests")!.params).toEqual({ suite: "Orari", model: "Riserva", from: "Main" });
    // Quotes only now (null name), or nothing at all.
    expect(item(ready({ firstModel: { key: "k-quotes", name: null } }), "quality_tests")!.params).toEqual({ suite: "Orari", model: null, from: "Main" });
    expect(state(ready({ firstModel: null }), "quality_tests")).toBe("todo:model_changed");
    // A failover after it may change: the model tried first is the same.
    const failover = ready({ writers: [ready().writers[0]!, { id: "mdl_2", name: "Riserva", connected: true, marking: "upstream", key: "k-2" }] });
    expect(state(failover, "quality_tests")).toBe("ok:");
    // A run before 1.0.43 did not record it: run it again once.
    expect(state(suite(run("completed", 10, 10, new Date(), "standard", null)), "quality_tests")).toBe("todo:model_not_recorded");
    // The assistant answers with another alias than at the run; unknown at the run (version gone) counts as unchanged.
    const alias = item(suite(run("completed", 10, 10, new Date(), "fast")), "quality_tests")!;
    expect([alias.state, alias.reason, alias.params]).toEqual(["todo", "alias_changed", { suite: "Orari", from: "fast", to: "standard" }]);
    expect(state(suite(run("completed", 10, 10, new Date(), null)), "quality_tests")).toBe("ok:");
  });

  it("manual items: decided by a person only, with who and when; tagged ones only for their audience", () => {
    const minors = ready({ tags: new Set([MINORS_TAG]) });
    const m = item(minors, "minors_safeguards")!;
    expect([m.state, m.manual, m.severity, m.tags]).toEqual(["todo", true, "advice", ["minors"]]);
    const c = { by: "DPO office", at: "2026-12-04T10:00:00.000Z", note: "opinion 12/2026", scope: "widget" as const, fingerprint: fingerprint(checkById("privacy_review")!, minors, null) };
    expect(item(minors, "privacy_review", new Map([["privacy_review", c]]))).toMatchObject({ state: "confirmed", confirmation: { by: "DPO office", note: "opinion 12/2026", outdated: false } });
    expect(confirmProblem("privacy_review")).toBeNull();
    expect(confirmProblem("model")).toBeNull();
    expect(confirmProblem("retention")).toBe("not_confirmable");
    expect(confirmProblem("nope")).toBe("unknown_check");
  });

  it("the DPO's review is for later: last, not counted, and confirmed once whatever changes after it, or again in place (1.0.57)", () => {
    const open = evaluate(ready({ retentionDays: null }), new Map());
    expect(open.at(-1)).toMatchObject({ id: "privacy_review", state: "todo", severity: "advice", later: true, manual: true });
    // After what is done, too: nothing else is for later.
    expect(open.filter((i) => i.later).map((i) => i.id)).toEqual(["privacy_review"]);
    expect(open.at(-2)!.state).toBe("ok");
    const c = { by: "DPO office", at: "2026-12-04T10:00:00.000Z", note: "opinion 12/2026", scope: "widget" as const, fingerprint: fingerprint(checkById("privacy_review")!, ready(), null) };
    const confirmed = new Map([["privacy_review", c]]);
    const w = ready().widget;
    // Files to a person, voice, another site: a switch never asks for it again; what was confirmed says it has changed,
    // and carries what a confirmation given now would cover, so that it can be updated in place.
    for (const x of [{ features: { ...w.features, attachmentsToPerson: true } }, { features: { ...w.features, voice: true } }, { allowedOrigins: [ORIGIN, "https://www.altro-ente.example"] }]) {
      const ctx = ready({ widget: { ...w, ...x } });
      const now = evaluate(ctx, confirmed);
      const covers = fingerprint(checkById("privacy_review")!, ctx, null);
      expect(now.at(-1), JSON.stringify(x)).toMatchObject({ id: "privacy_review", state: "confirmed", later: true, fingerprint: covers, confirmation: { by: "DPO office", note: "opinion 12/2026", outdated: true } });
      expect(now.filter((i) => i.state === "todo"), JSON.stringify(x)).toEqual([]);
    }
    expect(item(ready(), "privacy_review", confirmed)).toMatchObject({ state: "confirmed", fingerprint: null, confirmation: { outdated: false } });
    // One from before fingerprints does not say what it covered: no change is claimed, and there is nothing to update.
    const legacy = new Map([["privacy_review", { ...c, fingerprint: null }]]);
    expect(item(ready(), "privacy_review", legacy)).toMatchObject({ state: "confirmed", later: true, fingerprint: null, confirmation: { by: "DPO office", outdated: false } });
    // An installation that wants it before going live: an ordinary item, first while open, and open again on a change.
    setPrivacyReviewMode("block");
    try {
      const first = evaluate(ready(), new Map())[0]!;
      expect(first).toMatchObject({ id: "privacy_review", state: "todo", severity: "blocking" });
      expect(first).not.toHaveProperty("later");
      expect(item(ready({ widget: { ...w, features: { ...w.features, voice: true } } }), "privacy_review", confirmed)).toMatchObject({ state: "todo", severity: "blocking", confirmation: { outdated: true } });
      expect(item(ready(), "privacy_review", legacy)).toMatchObject({ state: "todo", severity: "blocking", confirmation: { outdated: true } });
    } finally {
      setPrivacyReviewMode("advice");
    }
  });

  it("what the DPO's review covers: files to a person count only while they are on (1.0.50)", () => {
    const check = checkById("privacy_review")!;
    const on = (attachmentsToPerson?: boolean) => {
      const ctx = ready();
      return { ...ctx, widget: { ...ctx.widget, features: { ...ctx.widget.features, attachments: true, ...(attachmentsToPerson === undefined ? {} : { attachmentsToPerson }) } } };
    };
    const c = { by: "DPO office", at: "2026-12-04T10:00:00.000Z", note: null, scope: "widget" as const, fingerprint: fingerprint(check, on(), null) };
    expect(fingerprint(check, on(false), null)).toBe(c.fingerprint);
    expect(item(on(false), "privacy_review", new Map([["privacy_review", c]]))).toMatchObject({ state: "confirmed", confirmation: { outdated: false } });
    expect(fingerprint(check, on(true), null)).not.toBe(c.fingerprint);
    expect(item(on(true), "privacy_review", new Map([["privacy_review", c]]))?.confirmation).toMatchObject({ outdated: true });
  });

  it("orders open blocking items first, then open advice, then the rest, then what is for later; a new check is one entry", () => {
    const ctx = ready({ retentionDays: null, suites: [] });
    const ranks = ["blocking", "advice", "done", "later"];
    const order = evaluate(ctx, new Map()).map((i) => (i.later ? "later" : i.state === "todo" ? i.severity : "done"));
    expect(new Set(order)).toEqual(new Set(ranks));
    expect(order).toEqual([...order].sort((a, b) => ranks.indexOf(a) - ranks.indexOf(b)));
    const extra: CheckDef = { id: "sector_rule", severity: "advice", tags: ["health"], page: "assistants", evaluate: () => ({ state: "todo", reason: "x" }) };
    expect(applies(extra, ctx)).toBe(false);
    expect(evaluate(ready({ tags: new Set(["health"]) }), new Map(), [...CHECKS, extra]).some((i) => i.id === "sector_rule")).toBe(true);
  });
});

describe("model end dates", () => {
  it("counts whole days in UTC and warns from the set number of days", () => {
    const now = new Date("2026-12-04T23:30:00Z");
    expect(daysUntil("2026-12-04", now)).toBe(0);
    expect(daysUntil("2027-02-02", now)).toBe(60);
    expect(availabilityOf("2027-02-02", 60, now)).toEqual({ availability: "expiring", daysLeft: 60 });
    expect(availabilityOf("2027-02-03", 60, now)).toEqual({ availability: "ok", daysLeft: 61 });
    expect(availabilityOf("2026-12-04", 0, now)).toEqual({ availability: "expiring", daysLeft: 0 });
    expect(availabilityOf("2026-12-03", 60, now)).toEqual({ availability: "expired", daysLeft: -1 });
    expect(availabilityOf(null, 60, now)).toEqual({ availability: "ok", daysLeft: null });
    expect(dayOf(new Date("2027-06-30T00:00:00Z"))).toBe("2027-06-30");
  });

  it("validates the date and the marking label", () => {
    const base = { name: "M", provider: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m" };
    expect(ModelConnectionInput.parse({ ...base, availableUntil: "2027-06-30", outputMarking: "vllm-gumbel" })).toMatchObject({ availableUntil: "2027-06-30", outputMarking: "vllm-gumbel" });
    expect(ModelConnectionInput.parse(base)).toMatchObject({ availableUntil: null, outputMarking: null });
    for (const bad of ["2027-02-30", "30/06/2027", "2027-6-30"]) expect(ModelConnectionInput.safeParse({ ...base, availableUntil: bad }).success).toBe(false);
    // One list of methods: anything else is refused, so a typo never counts as marked.
    for (const bad of ["Upstream", "a b", "", "my-watermark"]) expect(ModelConnectionInput.safeParse({ ...base, outputMarking: bad }).success).toBe(false);
    expect(OUTPUT_MARKINGS.map((m) => m.id)).toEqual(["upstream", "vllm-gumbel", "none"]);
    expect(OUTPUT_MARKINGS.filter((m) => !marksOutput(m.id)).map((m) => m.id)).toEqual(["none"]);
    expect([marksOutput(null), marksOutput("unknown-later-method")]).toEqual([false, false]);
  });

  it("lets the server's own models state their marking, in models.json or per provider", () => {
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", ANTHROPIC_API_KEY: "k", ANTHROPIC_OUTPUT_MARKING: "upstream", OLLAMA_BASE_URL: "http://ollama:11434" });
    const file = defaultModelsFile(cfg);
    const marking = (id: string) => (file.deployments.find((d) => d.id === id) as { outputMarking?: string } | undefined)?.outputMarking;
    expect([marking("anthropic"), marking("anthropic-fast"), marking("ollama")]).toEqual(["upstream", "upstream", undefined]);
    expect(() => loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", OLLAMA_OUTPUT_MARKING: "watermarked" })).toThrow();
    const registry = new ModelRegistry({
      deployments: [
        { id: "claude", provider: "anthropic", model: "claude-x", apiKey: "k", outputMarking: "upstream" },
        { id: "local", provider: "openai-compatible", model: "llama", baseUrl: "http://10.0.0.5:8000/v1", requiresKey: false, vision: false },
        { id: "nokey", provider: "anthropic", model: "claude-y", outputMarking: "upstream" },
        { id: "extractive", provider: "builtin-extractive" },
      ],
      aliases: { standard: ["claude", "nokey", "local", "extractive"] },
    });
    // In the order tried; one without its key never answers; the quotes-only mode writes nothing.
    expect(registry.writers("standard").map(({ key: _k, ...w }) => w)).toEqual([
      { id: "claude", model: "claude-x", connected: false, outputMarking: "upstream" },
      { id: "local", model: "llama", connected: false, outputMarking: null },
    ]);
    // An alias nobody defines answers with standard.
    expect(registry.writers("other").map((w) => w.id)).toEqual(["claude", "local"]);
    // A console connection comes first, for its tenant only; its marking is the connection's (read from the database).
    registry.setTenantDeployments("ten_1", [{ model: new AnthropicChat({ id: "mdl_1", model: "claude-z", apiKey: "k" }), aliases: ["standard"] }]);
    expect(registry.forTenant("ten_1").writers("standard").map(({ key: _k, ...w }) => w)).toEqual([
      { id: "mdl_1", model: "claude-z", connected: true, outputMarking: null },
      { id: "claude", model: "claude-x", connected: false, outputMarking: "upstream" },
      { id: "local", model: "llama", connected: false, outputMarking: null },
    ]);
    expect(registry.forTenant("ten_2").writers("standard").map((w) => w.id)).toEqual(["claude", "local"]);
  });

});

describe("templates for sites minors use", () => {
  it("public services turns moderation on and tags its audience; the line follows the instructions' language", () => {
    for (const locale of ["en", "it", "zh"] as const) {
      const t = listTemplates(locale).find((x) => x.id === "public-services")!;
      expect(t.assistant).toMatchObject({ moderation: true, promptInjection: true, redactPii: true });
      expect(t.tags).toEqual([MINORS_TAG]);
    }
    expect(listTemplates("it").find((x) => x.id === "public-services")!.assistant.instructions).toContain("minorenni");
    expect(listTemplates("en").find((x) => x.id === "public-services")!.assistant.instructions).toContain("Some visitors may be minors");
    // zh has no instructions of its own: the English ones, with the English line.
    expect(listTemplates("zh").find((x) => x.id === "public-services")!.assistant.instructions).toContain("Some visitors may be minors");
    expect(listTemplates("en").find((x) => x.id === "customer-support")!.assistant.instructions).not.toContain("minors");
  });

  it("help lines are content: the line names them when a template has them, never a number of its own", () => {
    for (const lang of ["en", "it"] as const) expect(minorsLine(lang)).not.toMatch(/\d/);
    expect(minorsLine("en", "Child line 0000")).toContain("these help lines: Child line 0000.");
    // A language without a line of its own gets the English one.
    expect(minorsLine("zh")).toBe(minorsLine("en"));
    const def = TEMPLATES.find((t) => t.id === "public-services")!;
    const withLines = { ...def, text: { ...def.text, it: { ...def.text.it, helpLines: "Linea di aiuto 0000" } } };
    expect(templateFor(withLines, "it").assistant.instructions).toContain("Linea di aiuto 0000");
    expect(templateFor(def, "it").assistant.instructions).not.toContain("Linea di aiuto");
  });
});

describe.skipIf(!DB)("readiness API (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let adminKey: string;
  let viewer: string;

  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const admin = async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await call(adminKey, method, path, body);
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body;
  };
  const itemOf = (r: { items: ReadinessItem[] }, id: string) => r.items.find((i) => i.id === id);
  /** Confirms the item as the panel does: with the fingerprint and revision of what it shows. */
  const confirm = async (widgetId: string, check: string, note: string | null = null) => {
    const shown = itemOf(await admin("GET", `/widgets/${widgetId}/readiness`), check);
    return admin("POST", `/widgets/${widgetId}/readiness/confirm`, { check, note, fingerprint: shown?.fingerprint ?? "none", revision: shown?.revision ?? 0 });
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", MODEL_EXPIRY_WARNING_DAYS: "30" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], fast: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const user = await createUser(sql, tenantId, { email: "viewer@comune.example", name: "Viewer", role: "viewer" });
    viewer = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
  });
  afterAll(async () => {
    await s?.close?.();
    await sql?.end();
  });

  it("checks a widget, follows each fix, and records manual confirmations with who and when", async () => {
    const tpl = listTemplates("it").find((t) => t.id === "public-services")!;
    expect((await call(adminKey, "POST", "/assistants", { name: "X", templateId: "no-such-template" })).body.error.message).toMatch(/unknown template/);
    const src = await admin("POST", "/sources", { name: "Servizi", type: "manual" }, 201);
    const a = await admin("POST", "/assistants", { name: "Sportello", sourceIds: [src.id], templateId: tpl.id, disclaimer: tpl.assistant.disclaimer, handoff: tpl.assistant.handoff }, 201);
    expect(a.templateId).toBe("public-services");
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Sito" }, 201)).widget;

    let r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(r.ready).toBe(false);
    const open = r.items.filter((i: ReadinessItem) => i.state === "todo").map((i: ReadinessItem) => `${i.id}:${i.reason ?? ""}`);
    expect(open).toEqual(
      expect.arrayContaining(["allowed_websites:none", "model:quotes_only", "privacy_notice:missing", "sources:not_synced", "retention:forever", "safeguards:off", "handoff:nobody", "privacy_review:", "minors_safeguards:", "quality_tests:no_suite", "security_contact:not_set"]),
    );
    expect(itemOf(r, "ai_disclosure")!.state).toBe("ok");
    // Quotes only writes no answers of its own: nothing to mark.
    expect(itemOf(r, "output_marking")).toBeUndefined();

    // The fixes.
    await admin("PATCH", `/widgets/${w.id}`, { allowedOrigins: [ORIGIN], theme: { privacyUrl: "https://www.comune.example/privacy" } });
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Carta d'identità", content: "La carta d'identità si richiede all'anagrafe." });
    await admin("PATCH", "/settings", { retentionDays: 180 });
    await admin("PATCH", `/assistants/${a.id}`, { redactPii: true, guardrails: { moderation: true, promptInjection: true }, handoff: { ...tpl.assistant.handoff, url: "https://www.comune.example/contatti" } });
    const suite = await admin("POST", "/evals", { name: "Orari", assistantId: a.id }, 201);
    const cases = await admin("POST", `/evals/${suite.id}/cases`, { cases: [{ question: "Come rinnovo la carta?" }] }, 201);
    const caseId = (cases.items ?? cases)[0].id;
    const runAt = new Date(Date.now() - 60_000);
    const firstNow = () => sql.json(s.models.forTenant(tenantId).firstModel("standard") as never);
    // It ran with two questions and passed both; one was deleted since, with its result.
    await sql`INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, status, total, created_at, first_model) VALUES ('evr_t1', ${tenantId}, ${suite.id}, ${a.id}, 1, 'completed', 2, ${runAt}, ${firstNow()})`;
    await sql`INSERT INTO eval_results (run_id, case_id, question, answer, outcome, passed, score) VALUES ('evr_t1', ${caseId}, 'q', 'a', 'answer', true, 1)`;
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    for (const id of ["allowed_websites", "privacy_notice", "sources", "retention", "safeguards", "handoff", "quality_tests"]) expect(itemOf(r, id)!.state, id).toBe("ok");

    // Another model alias than at the run: the results are out of date until the suite runs again.
    await admin("PATCH", `/assistants/${a.id}`, { modelAlias: "fast" });
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(itemOf(r, "quality_tests")).toMatchObject({ state: "todo", reason: "alias_changed", params: { suite: "Orari", from: "standard", to: "fast" }, fix: { page: "evals", id: suite.id } });
    await admin("PATCH", `/assistants/${a.id}`, { modelAlias: "standard" });
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "quality_tests")!.state).toBe("ok");

    // Computed items are not confirmed by hand; unknown ones are refused.
    expect((await call(adminKey, "POST", `/widgets/${w.id}/readiness/confirm`, { check: "retention", fingerprint: "x", revision: 0 })).body.error.details.reason).toBe("not_confirmable");
    expect((await call(adminKey, "POST", `/widgets/${w.id}/readiness/confirm`, { check: "nope", fingerprint: "x", revision: 0 })).body.error.details.reason).toBe("unknown_check");
    expect((await call(viewer, "POST", `/widgets/${w.id}/readiness/confirm`, { check: "privacy_review", fingerprint: "x", revision: 0 })).status).toBe(403);
    expect((await call(adminKey, "POST", "/widgets/wgt_missing/readiness/confirm", { check: "privacy_review", fingerprint: "x", revision: 0 })).status).toBe(404);

    const c = await confirm(w.id, "privacy_review", "Parere DPO del 3/12");
    expect(c).toMatchObject({ by: "test", note: "Parere DPO del 3/12", scope: "widget" });
    await confirm(w.id, "model", "solo citazioni per ora");
    await confirm(w.id, "minors_safeguards");
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(itemOf(r, "privacy_review")).toMatchObject({ state: "confirmed", confirmation: { by: "test", note: "Parere DPO del 3/12" } });
    expect(itemOf(r, "model")!.state).toBe("confirmed");
    expect(r.ready).toBe(true);
    expect(r.open.blocking).toBe(0);
    // A viewer reads it.
    expect((await call(viewer, "GET", `/widgets/${w.id}/readiness`)).body.ready).toBe(true);
    expect((await call(viewer, "GET", `/readiness?assistantId=${a.id}`)).body.items.map((x: { widgetId: string }) => x.widgetId)).toEqual([w.id]);

    // The audit log names the check.
    const log = await admin("GET", "/audit-log?action=readiness");
    expect(log.items[0]).toMatchObject({ action: "readiness.confirm", target: { type: "readiness", id: w.id }, changes: { check: "minors_safeguards" } });

    // Withdrawn: open again; a second withdraw finds nothing.
    const revision = itemOf(r, "privacy_review")!.revision;
    await admin("POST", `/widgets/${w.id}/readiness/withdraw`, { check: "privacy_review", revision }, 204);
    await admin("POST", `/widgets/${w.id}/readiness/withdraw`, { check: "privacy_review", revision }, 404);
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    // For later by default (1.0.57): open, it neither holds the widget back nor counts as advice to consider;
    // READINESS_PRIVACY_REVIEW=block makes it blocking.
    expect([itemOf(r, "privacy_review")!.state, itemOf(r, "privacy_review")!.severity, itemOf(r, "privacy_review")!.later, r.ready]).toEqual(["todo", "advice", true, true]);
    const advice = (x: { items: ReadinessItem[] }) => x.items.filter((i) => i.state === "todo" && i.severity === "advice").map((i) => i.id);
    expect(advice(r)).toContain("privacy_review");
    expect(r.open).toEqual({ blocking: 0, advice: advice(r).length - 1 });
    setPrivacyReviewMode("block");
    try {
      r = await admin("GET", `/widgets/${w.id}/readiness`);
      expect([itemOf(r, "privacy_review")!.state, itemOf(r, "privacy_review")!.severity, r.ready]).toEqual(["todo", "blocking", false]);
      expect(r.open.blocking).toBe(1);
    } finally {
      setPrivacyReviewMode("advice");
    }

    // Confirmed, then a switch it covers is turned on: not asked again, and what the console shows says it has changed.
    await confirm(w.id, "privacy_review", "Parere DPO del 10/12");
    await admin("PATCH", `/widgets/${w.id}`, { features: { ...w.features, attachments: true, attachmentsToPerson: true } });
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(itemOf(r, "privacy_review")).toMatchObject({ state: "confirmed", later: true, confirmation: { note: "Parere DPO del 10/12", outdated: true } });
    expect(r.open).toEqual({ blocking: 0, advice: advice(r).length });

    // Confirmed again in place, as it is now: who, when and the note are replaced. The same guards as for an open item:
    // what was read (fingerprint) and which confirmation was there (revision).
    const read = itemOf(r, "privacy_review")!;
    const send = (body: Record<string, unknown>) => call(adminKey, "POST", `/widgets/${w.id}/readiness/confirm`, { check: "privacy_review", fingerprint: read.fingerprint, revision: read.revision, ...body });
    const refused = async (body: Record<string, unknown>) => {
      const x = await send(body);
      return [x.status, x.body.error.details];
    };
    expect(await refused({ fingerprint: "what another tab showed" })).toEqual([409, { reason: "changed", state: "confirmed" }]);
    expect(await refused({ revision: read.revision - 1 })).toEqual([409, { reason: "changed", state: "confirmed" }]);
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "privacy_review")).toEqual(read);
    expect((await call(viewer, "POST", `/widgets/${w.id}/readiness/confirm`, { check: "privacy_review", fingerprint: read.fingerprint, revision: read.revision })).status).toBe(403);
    const again = await send({ note: "Parere DPO del 20/12" });
    expect([again.status, again.body]).toEqual([200, expect.objectContaining({ by: "test", note: "Parere DPO del 20/12", outdated: false })]);
    const updated = itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "privacy_review")!;
    expect(updated).toMatchObject({ state: "confirmed", fingerprint: null, revision: read.revision + 1, confirmation: { note: "Parere DPO del 20/12", outdated: false } });
    expect(Date.parse(updated.confirmation!.at)).toBeGreaterThan(Date.parse(read.confirmation!.at));
    // Up to date: nothing to confirm, also for the person who read it before (someone else updated it meanwhile).
    expect(await refused({ note: "troppo tardi" })).toEqual([409, { reason: "not_open", state: "confirmed" }]);
    expect(await refused({ revision: updated.revision })).toEqual([409, { reason: "not_open", state: "confirmed" }]);
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "privacy_review")).toEqual(updated);

    // One stored before 1.0.43, without what it covered: kept, and no change is claimed for it.
    await sql`UPDATE readiness_confirmations SET fingerprint = NULL WHERE widget_id = ${w.id} AND check_id = 'privacy_review'`;
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "privacy_review")).toMatchObject({ state: "confirmed", fingerprint: null, confirmation: { note: "Parere DPO del 20/12", outdated: false } });

    // Deleting the widget forgets its confirmations.
    await admin("DELETE", `/widgets/${w.id}`, undefined, 204);
    expect((await sql`SELECT 1 FROM readiness_confirmations WHERE widget_id = ${w.id}`).length).toBe(0);
  });

  it("dates model connections, warns in the overview and the readiness check, and sees another model answering first", async () => {
    const a = await admin("POST", "/assistants", { name: "Supporto", modelAlias: "standard" }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Supporto", allowedOrigins: [ORIGIN] }, 201)).widget;
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const far = await admin("POST", "/model-connections", { name: "Lontano", provider: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m1", availableUntil: day(200), outputMarking: "upstream" }, 201);
    expect(far).toMatchObject({ availableUntil: day(200), availability: "ok", outputMarking: "upstream" });
    const near = await admin("POST", "/model-connections", { name: "Vicino", provider: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m2", availableUntil: day(10) }, 201);
    // MODEL_EXPIRY_WARNING_DAYS=30 in this test.
    expect(near).toMatchObject({ availability: "expiring", daysLeft: 10, outputMarking: null });

    let ov = await admin("GET", "/overview?days=7&tz=UTC");
    expect(ov.attention.expiringModels.map((m: { name: string }) => m.name)).toEqual(["Vicino"]);
    await admin("PATCH", `/model-connections/${near.id}`, { availableUntil: day(-2) });
    ov = await admin("GET", "/overview?days=7&tz=UTC");
    expect(ov.attention.expiringModels[0]).toMatchObject({ name: "Vicino", availability: "expired", daysLeft: -2 });

    await s.connections.refresh();
    let r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(itemOf(r, "model_expiry")).toMatchObject({ state: "todo", reason: "expired", severity: "blocking" });
    expect(itemOf(r, "output_marking")).toMatchObject({ state: "todo", reason: "not_stated", severity: "advice" });
    expect(itemOf(r, "model")!.state).toBe("ok");

    // A run with the model that answers first now holds; renaming it, dating it or a new key changes nothing.
    const suite = await admin("POST", "/evals", { name: "Supporto", assistantId: a.id }, 201);
    const cases = await admin("POST", `/evals/${suite.id}/cases`, { cases: [{ question: "Come accedo?" }] }, 201);
    const first = s.models.forTenant(tenantId).firstModel("standard")!;
    expect(first).toMatchObject({ id: far.id, model: "m1" });
    await sql`INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, status, total, created_at, first_model) VALUES ('evr_t2', ${tenantId}, ${suite.id}, ${a.id}, 1, 'completed', 1, ${new Date(Date.now() - 3_600_000)}, ${sql.json(first as never)})`;
    await sql`INSERT INTO eval_results (run_id, case_id, question, answer, outcome, passed, score) VALUES ('evr_t2', ${(cases.items ?? cases)[0].id}, 'q', 'a', 'answer', true, 1)`;
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "quality_tests")!.state).toBe("ok");
    await admin("PATCH", `/model-connections/${far.id}`, { name: "Lontano 2", availableUntil: null, model: "m1", apiKey: "sk-test-new-key-0123456789" });
    await s.connections.refresh();
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "quality_tests")!.state).toBe("ok");
    // Another model on the same connection: the run is out of date; the check names the model; nothing runs on its own.
    await admin("PATCH", `/model-connections/${far.id}`, { model: "m3", outputMarking: "none" });
    await s.connections.refresh();
    r = await admin("GET", `/widgets/${w.id}/readiness`);
    expect(itemOf(r, "output_marking")!.reason).toBe("none");
    expect(itemOf(r, "quality_tests")).toMatchObject({ state: "todo", reason: "model_changed", params: { suite: "Supporto", model: "Lontano 2", from: "Lontano 2" } });
    expect((await sql`SELECT 1 FROM eval_runs WHERE suite_id = ${suite.id}`).length).toBe(1);

    // The values offered, from the one list; others are refused.
    expect((await admin("GET", "/model-connections/output-markings")).items).toEqual([
      { id: "upstream", marks: true },
      { id: "vllm-gumbel", marks: true },
      { id: "none", marks: false },
    ]);
    expect((await call(adminKey, "PATCH", `/model-connections/${far.id}`, { outputMarking: "watermarked" })).status).toBe(400);
    await admin("PATCH", `/model-connections/${far.id}`, { outputMarking: "vllm-gumbel" });
    await admin("PATCH", `/model-connections/${near.id}`, { outputMarking: "upstream" });
    await s.connections.refresh();
    expect(itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "output_marking")!.state).toBe("ok");
  });

  it("forgets the confirmations of an assistant's widgets when the assistant is deleted", async () => {
    const a = await admin("POST", "/assistants", { name: "Da eliminare" }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Da eliminare" }, 201)).widget;
    const other = await admin("POST", "/assistants", { name: "Resta" }, 201);
    const kept = (await admin("POST", "/widgets", { assistantId: other.id, name: "Resta" }, 201)).widget;
    await confirm(w.id, "privacy_review", "ok");
    await confirm(kept.id, "privacy_review", "ok");
    await admin("DELETE", `/assistants/${a.id}`, undefined, 204);
    expect((await sql`SELECT widget_id FROM readiness_confirmations WHERE tenant_id = ${tenantId}`).map((x) => x.widget_id)).toEqual([kept.id]);
  });

  it("compares the safeguards with the template a later save names, and with none once it is taken away", async () => {
    const a = await admin("POST", "/assistants", { name: "Senza modello" }, 201);
    const w = (await admin("POST", "/widgets", { assistantId: a.id, name: "Senza modello" }, 201)).widget;
    const safeguards = async () => itemOf(await admin("GET", `/widgets/${w.id}/readiness`), "safeguards");
    // Made without a template: nothing to compare with.
    expect(await safeguards()).toBeUndefined();
    expect((await admin("PATCH", `/assistants/${a.id}`, { templateId: "public-services" })).templateId).toBe("public-services");
    expect(await safeguards()).toMatchObject({ state: "todo", reason: "off", params: { template: "public-services" } });
    await admin("PATCH", `/assistants/${a.id}`, { templateId: "education" });
    expect(await safeguards()).toMatchObject({ state: "todo", reason: "off", params: { missing: ["moderation"], template: "education" } });
    // A save without templateId keeps it; null takes it away.
    await admin("PATCH", `/assistants/${a.id}`, { name: "Sportello" });
    expect((await safeguards())!.params).toMatchObject({ template: "education" });
    await admin("PATCH", `/assistants/${a.id}`, { templateId: null });
    expect(await safeguards()).toBeUndefined();
  });

  it("names the assistant's own actions, as saved: on a widget those that do not ask, on a channel those that do", async () => {
    const action = async (name: string, more: Record<string, unknown>) =>
      (await admin("POST", "/actions", { name, title: name, description: `${name}.`, url: "https://www.comune.example/api", ...more }, 201)).id as string;
    // A new action that writes, with nothing said about asking.
    const book = await action("book", {});
    const search = await action("search", { method: "POST", confirm: false });
    const off = await action("off", { method: "POST", confirm: false, enabled: false });
    await action("of_another_assistant", { method: "POST", confirm: false });
    const a = await admin("POST", "/assistants", { name: "Azioni", actionIds: [book, search, off] }, 201);
    const site = (await admin("POST", "/widgets", { assistantId: a.id, name: "Azioni" }, 201)).widget;
    const chat = (await admin("POST", "/widgets", { assistantId: a.id, name: "Azioni in chat", kind: "channel" }, 201)).widget;
    const on = async (id: string) => {
      const r = await admin("GET", `/widgets/${id}/readiness`);
      return ["actions_confirm", "actions_channel"].map((check) => itemOf(r, check)?.params ?? null);
    };
    expect(await on(site.id)).toEqual([{ actions: [{ id: search, title: "search", method: "POST" }] }, null]);
    expect(await on(chat.id)).toEqual([null, { actions: [{ id: book, title: "book", method: "POST" }] }]);
  });

  it("lists the new routes in the OpenAPI document", async () => {
    const doc = await (await app.request("/openapi.json")).json();
    for (const p of ["/v1/admin/readiness", "/v1/admin/widgets/{id}/readiness", "/v1/admin/widgets/{id}/readiness/confirm", "/v1/admin/widgets/{id}/readiness/withdraw"]) expect(doc.paths[p], p).toBeTruthy();
  });
});

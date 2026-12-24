// The Overview's figures and words: the change against the previous period, what needs a person (one line per kind of
// problem, C18), the health report's alerts, and the getting-started steps.
import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { CapacityAlertCode, McpServerErrorCode, SETUP_STEPS, type CapacityAlert, type McpServer, type Overview, type WidgetReadiness } from "@m-ai-a/protocol";
import { format, makeT } from "@m-ai-a/ui/i18n";
import { formats } from "../src/format";
import { CATALOGS } from "../src/i18n";
import { classicHref } from "../src/links";
import { alertText, theirsToDo } from "../src/pages/overview/alertText";
import { attentionLines, channelsOnly, delta, helpful, helpfulDelta, helpfulText, rate, unansweredText, withAnswerText } from "../src/pages/overview/figures";
import { channelOffText } from "../src/words";
import { setupSteps, whole } from "../src/pages/overview/SetupCard";
import { ACCOUNT_PAGE, GROUPS, closedToSupport } from "../src/shell/nav";

const en = (text: string, ...args: unknown[]) => format(text, args);
const w = { t: en, lang: "en" as const };
const f = formats("en");
const plural = (n: number, one: string, other: string) => en(n === 1 ? one : other, n);

describe("the change against the previous period", () => {
  it("compares counts in percent and shares in points, with the direction that is better", () => {
    expect(delta(w, 120, 100, 7)).toEqual({ change: "+20%", text: "vs previous 7 days", tone: "neutral", arrow: "up" });
    expect(delta(w, 0.9, 0.85, 30, { points: true, better: 1 })).toEqual({ change: "+5 pts", text: "better than the previous 30 days", tone: "better", arrow: "up" });
    expect(delta(w, 0.2, 0.25, 7, { points: true, better: 1 })).toMatchObject({ change: "−5 pts", text: "worse than the previous 7 days", tone: "worse", arrow: "down" });
    // Fewer handed to a person is better.
    expect(delta(w, 0.08, 0.09, 7, { points: true, better: -1 })).toEqual({ change: "−1 pt", text: "better than the previous 7 days", tone: "better", arrow: "down" });
    expect(delta(w, 0.5, 0.5, 7, { points: true, better: 1 })).toEqual({ change: "±0 pts", text: "vs previous 7 days", tone: "neutral", arrow: "level" });
  });

  it("says when there is nothing to compare with", () => {
    expect(delta(w, null, 0.5, 7, { points: true })).toEqual({ change: null, text: "no data for the previous 7 days", tone: "neutral", arrow: null });
    expect(delta(w, 5, 0, 90)).toEqual({ change: null, text: "none in the previous 90 days", tone: "neutral", arrow: null });
    expect(delta(w, 0, 0, 90)).toEqual({ change: null, text: "same as the previous 90 days", tone: "neutral", arrow: null });
  });

  it("reads shares only where there is a whole", () => {
    expect(rate(3, 0)).toBeNull();
    expect(rate(1, 4)).toBe(0.25);
    expect(helpful({ feedbackUp: 0, feedbackDown: 0 })).toBeNull();
    expect(helpful({ feedbackUp: 9, feedbackDown: 3 })).toBe(0.75);
  });

  it("counts a few ratings instead of sharing them out, and calls them neither better nor worse", () => {
    const [few, enough, none] = [{ feedbackUp: 8, feedbackDown: 1 }, { feedbackUp: 8, feedbackDown: 2 }, { feedbackUp: 0, feedbackDown: 0 }];
    expect(helpful(few)).toBeNull();
    expect(helpfulText(w, f, few)).toBe("8 of 9");
    expect(helpfulText({ t: makeT("it", CATALOGS) }, formats("it"), { feedbackUp: 1, feedbackDown: 0 })).toBe("1 su 1");
    expect(helpfulText(w, f, enough)).toBe("80%");
    expect(helpfulText(w, f, none)).toBe("—");
    const nothing = { change: null, text: "too few ratings to compare", tone: "neutral", arrow: null };
    expect(helpfulDelta(w, few, enough, 7)).toEqual(nothing);
    expect(helpfulDelta(w, enough, few, 7)).toEqual(nothing);
    expect(helpfulDelta(w, enough, none, 7)).toMatchObject({ change: null, text: "no data for the previous 7 days" });
    expect(helpfulDelta(w, enough, { feedbackUp: 5, feedbackDown: 5 }, 7)).toMatchObject({ change: "+30 pts", tone: "better" });
  });

  it("says a part of a whole in the number the whole takes, with the language's way of writing numbers", () => {
    const italian = { t: makeT("it", CATALOGS), lang: "it" as const };
    const fi = formats("it");
    expect(withAnswerText(w, f, 0, 1)).toBe("0 of 1 conversation with an answer");
    expect(withAnswerText(w, f, 1234, 12345)).toBe("1,234 of 12,345 conversations with an answer");
    expect(withAnswerText(italian, fi, 1, 1)).toBe("1 su 1 conversazione con una risposta");
    expect(withAnswerText(italian, fi, 1, 12345)).toBe("1 su 12.345 conversazioni con una risposta");
    expect(unansweredText(w, f, 1, 1)).toBe("1 of 1 question without an answer");
    expect(unansweredText(w, f, 1, 4)).toBe("1 of 4 questions without an answer");
    expect(unansweredText(italian, fi, 0, 1)).toBe("0 su 1 domanda senza risposta");
    expect(unansweredText(italian, fi, 12345, 23456)).toBe("12.345 su 23.456 domande senza risposta");
  });
});

const quiet: Overview["attention"] = { waitingHandoffs: 0, knowledgeGaps: 0, downvoted: 0, failedAnswers: 0, failedSources: [], failedMcpServers: [] };
const every = () => true;
const lineWords = {
  ...w,
  pauseText: (p: { at: string; by: string | null }) => `paused ${p.at} by ${p.by}`,
  channelOffText: (p: { at: string; by: string | null; mode: string }) => `off ${p.at} by ${p.by} (${p.mode})`,
  day: (iso: string) => `day ${iso}`,
};
const notReady = (id: string, blocking: number): WidgetReadiness => ({
  widgetId: id,
  widgetName: `Widget ${id}`,
  assistantId: "a1",
  assistantName: "Help",
  ready: false,
  open: { blocking, advice: 0 },
  items: [],
  checkedAt: "2026-12-15T10:00:00Z",
});

describe("what needs a person", () => {
  it("is empty when all is well", () => {
    expect(attentionLines(lineWords, f, { attention: quiet, notReady: [], toApprove: [], alerts: [], can: every, days: 7 })).toEqual([]);
  });

  it("gives one line per kind of problem, however many things it has (C18)", () => {
    const lines = attentionLines(lineWords, f, {
      attention: {
        ...quiet,
        waitingHandoffs: 3,
        knowledgeGaps: 1,
        failedSources: [
          { id: "s1", name: "Site", error: "timeout" },
          { id: "s2", name: "Forms", error: null },
          { id: "s3", name: "News", error: null },
          { id: "s4", name: "FAQ", error: null },
          { id: "s5", name: "Help", error: null },
        ],
        pausedWidgets: [
          { id: "w1", name: "Main", pausedAt: "2026-12-15T09:00:00Z", pausedBy: "Anna", mode: "notice" },
          { id: "w2", name: "Test", pausedAt: "2026-12-15T09:30:00Z", pausedBy: null, mode: "hide" },
        ],
      },
      notReady: [notReady("w3", 2), notReady("w4", 1)],
      toApprove: [],
      alerts: [],
      can: every,
      days: 30,
    });
    expect(lines.map((l) => [l.kind, l.count, l.text])).toEqual([
      ["waiting", 3, "3 visitors waiting for a person"],
      ["gaps", 1, "1 question without an answer: write the answer"],
      ["sources", 5, "Knowledge sync failed: Site, Forms, News and 2 more"],
      ["paused", 2, "Widgets paused: Main and Test"],
      ["readiness", 2, "2 widgets not ready (3 items to complete)"],
    ]);
    const byKind = Object.fromEntries(lines.map((l) => [l.kind, l]));
    expect(byKind.gaps!.link).toEqual({ pageId: "insights", query: { days: 30 } });
    // Several things: the list page, without one item's details.
    expect(byKind.sources!.link).toEqual({ pageId: "knowledge", open: undefined });
    expect(byKind.sources!.technical).toBeNull();
    expect(byKind.paused!.detail).toBeNull();
    // The readiness line opens the lists of the widgets not ready, not a page.
    expect(byKind.readiness!.link).toBeNull();
    expect(byKind.readiness!.readiness!.map((r) => r.widgetId)).toEqual(["w3", "w4"]);
  });

  it("opens the one thing when there is one, with what the server said", () => {
    const lines = attentionLines(lineWords, f, {
      attention: {
        ...quiet,
        failedSources: [{ id: "s1", name: "Site", error: "HTTP 503" }],
        pausedWidgets: [{ id: "w1", name: "Main", pausedAt: "2026-12-15T09:00:00Z", pausedBy: "Anna", mode: "notice" }],
        expiringModels: [{ id: "m1", name: "Cloud", model: "x", availableUntil: "2026-12-31", daysLeft: 16, availability: "expiring" }],
      } as Overview["attention"],
      notReady: [notReady("w3", 1)],
      toApprove: [{ id: "x1", title: "Tickets", enabled: true, pendingTools: 1 } as McpServer],
      alerts: [],
      can: every,
      days: 7,
    });
    const byKind = Object.fromEntries(lines.map((l) => [l.kind, l]));
    expect(byKind.sources).toMatchObject({ text: "Knowledge sync failed: Site", link: { pageId: "knowledge", open: "s1" }, technical: "HTTP 503" });
    expect(byKind.paused).toMatchObject({ text: "Widget paused: Main", link: { pageId: "widgets", open: "w1" }, detail: "paused 2026-12-15T09:00:00Z by Anna" });
    expect(byKind.models).toMatchObject({ text: "AI model available until day 2026-12-31: Cloud", link: { pageId: "models" } });
    expect(byKind.tools).toMatchObject({ count: 1, text: "1 tool to approve on Tickets", link: { pageId: "mcp", query: { tools: "x1" } } });
    expect(byKind.readiness!.text).toBe("1 widget not ready (1 item to complete)");
  });

  it("says why the one MCP server does not connect, by the server's code, in words; several: their names only", () => {
    const line = (...codes: (McpServerErrorCode | null | undefined)[]) =>
      attentionLines(lineWords, f, {
        attention: { ...quiet, failedMcpServers: codes.map((code, i) => ({ id: `x${i}`, name: `Desk ${i}`, error: "fetch failed", ...(code === undefined ? {} : { code }) })) },
        notReady: [], toApprove: [], alerts: [], can: every, days: 7,
      }).find((l) => l.kind === "mcp")!;
    expect(line("timeout")).toMatchObject({ text: "MCP server not reachable: Desk 0", detail: "The server there did not answer in time.", technical: "fetch failed" });
    expect(line("secret_unreadable").detail).toBe("Headers not readable: enter them again.");
    // Every code has words of its own; without one (an older server, or not known) the general sentence.
    const general = "The server could not be reached, or it did not answer as an MCP server.";
    for (const none of [null, undefined]) expect(line(none).detail).toBe(general);
    const said = McpServerErrorCode.options.map((code) => line(code).detail);
    expect(new Set([...said, general]).size).toBe(McpServerErrorCode.options.length + 1);
    expect(line("timeout", "tls")).toMatchObject({ detail: null, technical: null });
  });

  it("says that nobody would be told of a request, opening the people's page; nothing when somebody would, or when it is not said", () => {
    const lines = (nobodyAlerted?: boolean) => attentionLines(lineWords, f, { attention: { ...quiet, ...(nobodyAlerted === undefined ? {} : { nobodyAlerted }) }, notReady: [], toApprove: [], alerts: [], can: every, days: 7 });
    expect(lines(true)).toMatchObject([{ kind: "alerts", count: "!", text: "With the console closed, nobody gets alerts of new requests", link: { pageId: "team" } }]);
    expect([lines(false), lines()]).toEqual([[], []]);
  });

  it("says that nobody has an account of their own, to who may create one", () => {
    const lines = (noAccount: boolean, can: (perm: string) => boolean = every) => attentionLines(lineWords, f, { attention: quiet, noAccount, notReady: [], toApprove: [], alerts: [], can, days: 7 });
    expect(lines(true)).toMatchObject([{ kind: "account", count: "!", text: "Create your account", link: { pageId: "team" }, detail: "Sign in with your own e-mail; the admin key stays for emergencies." }]);
    expect([lines(false), lines(true, (perm) => perm !== "security:manage")]).toEqual([[], []]);
  });

  it("gives channels lines of their own, opening Messaging: off, and not ready (with their own dialog's words)", () => {
    const channel = (id: string, blocking: number): WidgetReadiness => ({ ...notReady(id, blocking), widgetName: `Channel ${id}`, widgetKind: "channel" });
    const site = (id: string, blocking: number): WidgetReadiness => ({ ...notReady(id, blocking), widgetKind: "website" });
    const pausedAt = "2026-12-15T09:00:00Z";
    const one = attentionLines(lineWords, f, {
      attention: {
        ...quiet,
        pausedWidgets: [
          { id: "w1", name: "Main", kind: "website", pausedAt, pausedBy: "Anna", mode: "notice" },
          { id: "c1", name: "Bot", kind: "channel", pausedAt, pausedBy: null, mode: "hide" },
        ],
      },
      notReady: [site("w3", 2), channel("c2", 1)],
      toApprove: [],
      alerts: [],
      can: every,
      days: 7,
    });
    expect(one.map((l) => [l.kind, l.count, l.text, l.link])).toEqual([
      ["paused", 1, "Widget paused: Main", { pageId: "widgets", open: "w1" }],
      ["channels-off", 1, "Channel off: Bot", { pageId: "channels", open: "c1" }],
      ["readiness", 1, "1 widget not ready (2 items to complete)", null],
      ["channels-readiness", 1, "1 channel not ready (1 item to complete)", null],
    ]);
    const byKind = Object.fromEntries(one.map((l) => [l.kind, l]));
    expect(byKind["channels-off"]!.detail).toBe(`off ${pausedAt} by null (hide)`);
    expect(byKind.readiness!.readiness!.map((r) => r.widgetId)).toEqual(["w3"]);
    expect(byKind["channels-readiness"]!.readiness!.map((r) => r.widgetId)).toEqual(["c2"]);
    expect([channelsOnly(byKind.readiness!.readiness!), channelsOnly(byKind["channels-readiness"]!.readiness!), channelsOnly([site("w9", 1), channel("c9", 1)]), channelsOnly([])]).toEqual([false, true, false, false]);
    // Several channels: Messaging itself, their names in the line.
    const many = attentionLines(lineWords, f, {
      attention: { ...quiet, pausedWidgets: ["c1", "c2"].map((id) => ({ id, name: `Bot ${id}`, kind: "channel" as const, pausedAt, pausedBy: null, mode: "notice" as const })) },
      notReady: [channel("c3", 2), channel("c4", 1)],
      toApprove: [],
      alerts: [],
      can: every,
      days: 7,
    });
    expect(many.map((l) => [l.text, l.link, l.detail ?? null])).toEqual([
      ["Channels off: Bot c1 and Bot c2", { pageId: "channels", open: undefined }, null],
      ["2 channels not ready (3 items to complete)", null, null],
    ]);
  });

  it("says when a channel is off and what people who write get, with or without who switched it off", () => {
    const words = { t: en, plural, lang: "en" as const };
    expect(channelOffText(words, { at: "2026-12-15T09:00:00Z", by: "Anna", mode: "notice" })).toMatch(/^Off since .+ by Anna\. People who write are told that the assistant is paused\.$/);
    expect(channelOffText(words, { at: "2026-12-15T09:00:00Z", by: null, mode: "hide" })).toMatch(/^Off since [^]+?\. People who write get no reply\.$/);
    expect(channelOffText(words, { at: "2026-12-15T09:00:00Z", by: null, mode: "hide" })).not.toContain(" by ");
  });

  it("lists a failed source once: not again when the health report explains it", () => {
    const failed: CapacityAlert = { code: "source_sync_failed", severity: "critical", params: { source: "Site", error: "x", documents: 4 }, target: { type: "source", id: "s1", name: "Site" } };
    const input = { attention: { ...quiet, failedSources: [{ id: "s1", name: "Site", error: "x" }, { id: "s2", name: "Forms", error: null }] }, notReady: [], toApprove: [], can: every, days: 7 };
    expect(attentionLines(lineWords, f, { ...input, alerts: [failed] }).map((l) => l.text)).toEqual(["Knowledge sync failed: Forms"]);
    // Without the health report (an older server, or it failed) both stay.
    expect(attentionLines(lineWords, f, { ...input, alerts: null }).map((l) => l.text)).toEqual(["Knowledge sync failed: Site and Forms"]);
  });

  it("keeps out what the role cannot open: no waiting line, counts without a link", () => {
    const lines = attentionLines(lineWords, f, {
      attention: { ...quiet, waitingHandoffs: 2, knowledgeGaps: 4, downvoted: 1, failedAnswers: 2 },
      notReady: [],
      toApprove: [],
      alerts: [],
      can: (p) => p !== "conversations:read",
      days: 7,
    });
    expect(lines.map((l) => [l.text, l.link])).toEqual([
      ["4 questions without an answer", null],
      ["1 answer rated not helpful", null],
      ["2 answers failed with an error", null],
    ]);
  });

  it("is complete in Italian", () => {
    const it_ = { t: makeT("it", CATALOGS), lang: "it" as const, pauseText: () => "", channelOffText: () => "", day: (iso: string) => iso };
    const lines = attentionLines(it_, formats("it"), {
      attention: { ...quiet, waitingHandoffs: 1, failedAnswers: 2 },
      notReady: [notReady("w3", 2), notReady("w4", 1)],
      toApprove: [],
      alerts: [],
      can: every,
      days: 7,
    });
    expect(lines.map((l) => l.text)).toEqual(["1 visitatore in attesa di un operatore", "2 risposte non riuscite per un errore", "2 widget non pronti (3 punti da completare)"]);
    const channels = attentionLines(it_, formats("it"), {
      attention: { ...quiet, pausedWidgets: [{ id: "c1", name: "Bot", kind: "channel", pausedAt: "2026-12-15T09:00:00Z", pausedBy: null, mode: "notice" }] },
      notReady: [{ ...notReady("c1", 2), widgetKind: "channel" }],
      toApprove: [],
      alerts: [],
      can: every,
      days: 7,
    });
    expect(channels.map((l) => l.text)).toEqual(["Canale spento: Bot", "1 canale non pronto (2 punti da completare)"]);
    const words = { t: makeT("it", CATALOGS), plural, lang: "it" as const };
    expect(channelOffText(words, { at: "2026-12-15T09:00:00Z", by: null, mode: "hide" })).toMatch(/^Spento dal .+\. Chi scrive non riceve risposta\.$/);
  });
});

it("what needs a person, in the provider's support access: a page it does not open is named only to the customer's own people", () => {
  const input = { attention: { ...quiet, nobodyAlerted: true, expiringModels: [{ name: "Main", availability: "limited", availableUntil: "2026-12-31" }] as never }, notReady: [], toApprove: [], alerts: [], can: every, days: 7 as const };
  const details = (support: boolean) => attentionLines(lineWords, f, { ...input, support }).map((l) => l.detail);
  expect(details(false)).toEqual(["Those who answer can turn them on from their device; or check the office e-mail in Operator hours.", "Connect the next model before that date, then run the quality tests."]);
  expect(details(true)).toEqual(details(false).map((said) => `For the customer's own people: ${said}`));
});

describe("the health report's alerts", () => {
  it("words every alert code the server sends, with what to do", () => {
    for (const code of CapacityAlertCode.options) {
      const words = alertText({ ...w, plural }, f, { code, severity: "warning", params: {}, target: null }, 7);
      expect(words.title, code).not.toBe(code);
      expect(words.action, code).not.toBe("");
    }
  });

  it("sends the provider's support access to no page it does not open: what is done there is the customer's own people's", () => {
    const closed = [...GROUPS.flatMap((g) => g.pages), ACCOUNT_PAGE].filter(closedToSupport).map((p) => p.title);
    expect(closed).toEqual(expect.arrayContaining(["AI models", "Settings", "Webhooks"]));
    const kinds = ["model_connection", "widget", "action", "mcp_server", "source", "webhook", "sso", "console_user", "other"];
    for (const code of CapacityAlertCode.options)
      for (const params of [{}, { fix: "address" }, ...kinds.map((kind) => ({ kind, names: "A", count: 1 }))] as Record<string, string | number | null>[]) {
        const words = alertText({ ...w, plural }, f, { code, severity: "warning", params, target: null }, 7);
        const sends = closed.some((title) => new RegExp(`\\b${title}\\b`).test(words.action));
        if (sends || (words.link && closed.includes(words.link.label))) expect(theirsToDo(code, words.link), `${code} ${JSON.stringify(params)}: ${words.action}`).toBe(true);
      }
    // What it can do itself, and what whoever manages the server does, is said as before.
    expect(theirsToDo("source_sync_failed", { pageId: "knowledge", label: "Knowledge", perm: "config:read" })).toBe(false);
    expect(theirsToDo("vector_index_invalid", null)).toBe(false);
  });

  it("says what happened with the server's values, and where it is done", () => {
    const fallbacks = alertText({ ...w, plural }, f, { code: "model_fallbacks", severity: "critical", params: { percent: 12, count: 30, total: 250, deployment: "main", cause: "credit" }, target: null }, 7);
    expect(fallbacks.title).toBe("12% of answers needed a backup (30 of 250)");
    expect(fallbacks.meaning).toContain("(the account has no credit left)");
    expect(fallbacks.link).toEqual({ pageId: "models", label: "AI models", perm: "config:read" });
    const failed = alertText({ ...w, plural }, f, { code: "source_sync_failed", severity: "critical", params: { source: "Site", error: "HTTP 503", documents: 0 }, target: null }, 7);
    expect(failed).toMatchObject({ title: "The knowledge source \"Site\" could not be updated", technical: "HTTP 503", link: { pageId: "knowledge" } });
    expect(failed.meaning).toBe("No page has been read: the assistant has no content from this source.");
    // What only whoever manages the server can do says so, and the setting they look for is folded, not in the sentence.
    const unreadable = alertText({ ...w, plural }, f, { code: "secret_unreadable", severity: "critical", params: { kind: "sso", names: "", count: 1 }, target: null }, 7);
    expect(unreadable.technical).toBe("SECRET_KEY, SECRET_KEY_PREVIOUS");
    expect(`${unreadable.title} ${unreadable.meaning} ${unreadable.action}`).not.toMatch(/SECRET_KEY/);
    const refused = (fix: string) => alertText({ ...w, plural }, f, { code: "model_unreachable", severity: "warning", params: { deployment: "internal", fix }, target: null }, 7);
    expect(refused("allow").technical).toBe("OUTBOUND_ALLOW_PRIVATE_NETWORKS=true");
    expect(refused("allow").action).not.toMatch(/OUTBOUND/);
    // An address never called: no setting helps, so none is named.
    expect(refused("address").technical).toBeNull();
    // A model type by the name people see; one the installation added, as it is called there.
    const none = (alias: string) => alertText({ ...w, plural }, f, { code: "alias_missing", severity: "warning", params: { alias, assistants: "Desk", count: 1 }, target: null }, 7).title;
    expect(none("fast")).toBe("No model serves the type \"Fast\": its assistants use the models of the type \"Standard\"");
    expect(none("support")).toContain("the type \"support\"");
    // Done outside the console: no link.
    expect(alertText({ ...w, plural }, f, { code: "storage_high", severity: "warning", params: { percent: 100, used: 1, cap: 1 }, target: null }, 7).link).toBeNull();
  });
});

describe("getting started", () => {
  const all = (done: boolean) => setupSteps({ steps: SETUP_STEPS.map((id) => ({ id, done })) });

  it("has words and a page for every step the server names, in its order", () => {
    expect(all(false).map((s) => [s.title, s.to?.pageId])).toEqual([
      ["Create your account", "team"],
      ["Connect an AI model", "models"],
      ["Add your knowledge", "knowledge"],
      ["Set up an assistant", "assistants"],
      ["Allow your website", "widgets"],
      ["Link the privacy notice", "widgets"],
      ["Invite who answers", "team"],
      ["Get the first questions", "widgets"],
    ]);
    expect(all(false).every((s) => s.line)).toBe(true);
    // One a newer server names and this console does not know is left out, not shown without words.
    expect(setupSteps({ steps: [{ id: "later" as never, done: false }] })).toEqual([]);
  });

  it("says of a step done only what is still to do outside the console: the code in the site's pages", () => {
    expect(all(true).filter((s) => s.line).map((s) => [s.id, s.line])).toEqual([["website", "Address allowed. Now paste the code into the pages."]]);
  });

  it("opens the widget a step is about, the privacy notice at its field", () => {
    const [site, privacy] = setupSteps({ steps: [{ id: "website", done: true, widgetId: "wgt_1" }, { id: "privacy", done: false, widgetId: "wgt_2" }] });
    expect(classicHref(site!.to!)).toBe("/admin/#/widgets?open=wgt_1");
    expect(classicHref(privacy!.to!)).toBe("/admin/#/widgets?open=wgt_2&section=texts&field=privacyUrl");
    // One with items open in its check: the check.
    const [unready] = setupSteps({ steps: [{ id: "website", done: true, widgetId: "wgt_1", left: 4 }] });
    expect(classicHref(unready!.to!)).toBe("/admin/#/widgets?readiness=wgt_1");
  });

  it("keeps a web address in a hint whole, so a narrow screen breaks the line around it", () => {
    const parts = whole("Add your site (for example https://www.example.com/a/b) to a widget, or http://x.test");
    const kept = parts.filter(isValidElement) as ReactElement<{ className: string; dir: string; children: string }>[];
    expect(kept.map((k) => k.props.children)).toEqual(["https://www.example.com/a/b", "http://x.test"]);
    for (const k of kept) expect([k.props.className, k.props.dir]).toEqual(["whitespace-nowrap", "ltr"]);
    expect(parts.filter((x) => typeof x === "string").join("|")).toBe("Add your site (for example |) to a widget, or |");
    expect(whole("No address here.")).toEqual(["No address here."]);
  });
});

// @vitest-environment happy-dom
// Conversations: which attachments are drawn as pictures and when they are read and let go, how a wait for a person,
// an answer's state and a visitor's file name are said, which run's details belong to which message, and how a deleted
// conversation leaves every list while Load more still reaches the older ones; which replies "Correct this answer" is
// on, with which question and answer.
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminConversation, Insights, Message, RunTrace } from "@m-ai-a/protocol";
import { I18nProvider, makeT } from "@m-ai-a/ui/i18n";
import { CATALOGS } from "../src/i18n";
import { blob, isPicture } from "../src/session/api";
import { Attachments } from "../src/pages/conversations/Attachments";
import { tracesByMessage } from "../src/pages/conversations/Transcript";
import { forgetConversation, withoutConversation, type ConversationPage } from "../src/pages/conversations/ConversationsPage";
import { formats } from "../src/format";
import { activitySince, answerState, attachmentName, correction, handedOver, loadedText, offeredPerson, ratedCorrection, waitState } from "../src/pages/conversations/conversationText";
import { actionName } from "../src/words";

const t = (k: string, ...a: unknown[]) => k.replace(/\{(\d)\}/g, (_, i: string) => String(a[Number(i)]));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("pictures behind the sign-in", () => {
  it("draws only raster images: png, jpeg, gif and webp; anything else, SVG included, is a download", () => {
    for (const type of ["image/png", "image/jpeg", "image/gif", "image/webp", "IMAGE/PNG", "image/jpeg; charset=binary"]) expect(isPicture(type), type).toBe(true);
    for (const type of ["image/svg+xml", "image/svg+xml; charset=utf-8", "text/html", "application/pdf", "image/png-x", "", null]) expect(isPicture(type), String(type)).toBe(false);
  });

  it("gives back the bytes of a raster image and nothing for any other answer", async () => {
    const answer = (type: string) => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": type } });
    vi.stubGlobal("fetch", vi.fn(async () => answer("image/webp")));
    expect((await blob("/v1/admin/conversations/c/attachments/a"))?.size).toBe(3);
    vi.stubGlobal("fetch", vi.fn(async () => answer("image/svg+xml")));
    expect(await blob("/v1/admin/conversations/c/attachments/a")).toBeNull();
  });
});

describe("a visitor's attachments", () => {
  /** IntersectionObserver as a browser has it, with a way to bring the observed into view. */
  let inView: () => void;
  beforeEach(() => {
    const observers: { cb: IntersectionObserverCallback; els: Element[] }[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private entry: { cb: IntersectionObserverCallback; els: Element[] };
        constructor(cb: IntersectionObserverCallback) {
          this.entry = { cb, els: [] };
          observers.push(this.entry);
        }
        observe(el: Element) {
          this.entry.els.push(el);
        }
        disconnect() {
          this.entry.els = [];
        }
        unobserve() {}
        takeRecords() {
          return [];
        }
      },
    );
    inView = () => {
      for (const o of observers) if (o.els.length) o.cb(o.els.map((target) => ({ target, isIntersecting: true }) as IntersectionObserverEntry), {} as IntersectionObserver);
    };
  });

  const show = (mediaType: string) =>
    render(
      <I18nProvider initial="en" catalogs={CATALOGS}>
        <Attachments conversationId="conv_1" attachments={[{ id: "att_1", name: "meter.png", mediaType: mediaType as "image/png", size: 2048 }]} />
      </I18nProvider>,
    );

  it("reads a picture only once it comes into view, and lets its copy go when it leaves the page", async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } }));
    vi.stubGlobal("fetch", fetch);
    const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picture-1");
    const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const view = show("image/png");
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => inView());
    const open = await screen.findByRole("button", { name: "Open meter.png" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe("/v1/admin/conversations/conv_1/attachments/att_1");
    expect(open.querySelector("img")?.getAttribute("src")).toBe("blob:picture-1");
    expect(made).toHaveBeenCalledTimes(1);
    expect(revoked).not.toHaveBeenCalled();
    view.unmount();
    expect(revoked).toHaveBeenCalledWith("blob:picture-1");
  });

  it("offers a picture the server does not answer as a raster image as a file to download, never drawn", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } })));
    const made = vi.spyOn(URL, "createObjectURL");
    show("image/png");
    await act(async () => inView());
    expect(await screen.findByRole("button", { name: /^Download meter\.png / })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(made).not.toHaveBeenCalled();
  });

  it("never reads a file until it is asked for", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    show("application/pdf");
    await act(async () => inView());
    expect(screen.getByRole("button", { name: /^Download meter\.pdf / })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("conversations in words", () => {
  const conv = (over: Partial<AdminConversation>): AdminConversation =>
    ({ id: "c", assistantId: "a", widgetId: "w", subjectId: "s", subjectKind: "anonymous", title: null, messageCount: 1, createdAt: "", updatedAt: "", ...over }) as AdminConversation;

  it("says how many loaded conversations the period shows, in the number the loaded ones take", () => {
    const italian = { t: makeT("it", CATALOGS), lang: "it" as const };
    expect(loadedText(italian, formats("it"), 0, 1)).toBe("0 di 1 conversazione caricata.");
    expect(loadedText(italian, formats("it"), 1234, 12345)).toBe("1234 delle 12.345 conversazioni caricate.");
    expect(loadedText({ t, lang: "en" }, formats("en"), 1, 1)).toBe("1 of 1 loaded conversation.");
  });

  it("says how long a visitor has waited and when the wait ends, else how it ended", () => {
    const now = Date.parse("2026-12-16T10:30:00Z");
    const waiting = conv({ waitingSince: "2026-12-16T10:18:00Z", handoffAskedAt: "2026-12-16T10:20:00Z", handoffExpiresAt: "2026-12-16T10:35:00Z", mode: "assistant" });
    expect(waitState({ t, lang: "en" }, waiting, now)).toMatch(/^waiting for 10 min · ends at .+ if nobody joins$/);
    expect(waitState({ t, lang: "en" }, conv({ waitingSince: "2026-12-16T10:18:00Z" }), now)).toBe("waiting for 12 min");
    expect(waitState({ t, lang: "en" }, conv({ handoffEnded: "expired", handoffWaitedSeconds: 30 }), now)).toBe("Nobody joined in time · waited less than a minute");
    expect(waitState({ t, lang: "en" }, conv({ handoffEnded: "cancelled", handoffWaitedSeconds: 300 }), now)).toBe("Cancelled by the visitor · waited 5 min");
    expect(waitState({ t, lang: "en" }, conv({}), now)).toBe("");
  });

  it("tells a stop by the widget's pause from the visitor's", () => {
    expect(answerState(t, "cancelled", { error: { code: "widget_paused", message: null } } as RunTrace)).toBe("stopped by the pause");
    expect(answerState(t, "cancelled", undefined)).toBe("stopped");
    expect(answerState(t, "failed", undefined)).toBe("error");
  });

  it("names a visitor's file as the server serves it: no marks that reverse the text, the stored type's extension", () => {
    expect(attachmentName({ name: "Fattura_‮fdp.exe", mediaType: "application/pdf" })).toBe("Fattura_fdp.pdf");
    expect(attachmentName({ name: "foto.JPEG", mediaType: "image/jpeg" })).toBe("foto.JPEG");
    expect(attachmentName({ name: "a/b\\c.txt.", mediaType: "text/plain" })).toBe("a_b_c.txt");
    expect(attachmentName({ name: null, mediaType: "image/png" })).toBe("");
  });

  it("counts the last activity from midnight for Today, else whole days back", () => {
    const now = new Date(2026, 11, 16, 15, 0);
    expect(activitySince(0, now)).toBe(0);
    expect(activitySince(1, now)).toBe(new Date(2026, 11, 16).getTime());
    expect(activitySince(7, now)).toBe(now.getTime() - 7 * 86_400_000);
  });

  it("puts a run's details on its answer, or on its question when it ended without one", () => {
    const run = (over: Partial<RunTrace>) => ({ runId: "r", status: "completed", questionMessageId: "q", answerMessageId: null, ...over }) as RunTrace;
    const map = tracesByMessage([run({ runId: "1", answerMessageId: "a1" }), run({ runId: "2", questionMessageId: "q2", status: "cancelled" }), run({ runId: "3", questionMessageId: "q3", status: "running" })]);
    expect([...map].map(([k, v]) => `${k}:${v.runId}`)).toEqual(["a1:1", "q2:2"]);
  });

  it("knows an answer that only handed over, and an offer of a person", () => {
    const m = (over: Partial<Message>) => ({ role: "assistant", content: "", status: "complete", author: null, ...over }) as Message;
    expect(handedOver(m({}), { handoff: true } as RunTrace)).toBe(true);
    expect(handedOver(m({ content: "Here is the answer" }), { handoff: true } as RunTrace)).toBe(false);
    expect(handedOver(m({ author: { type: "human", name: "Maria" } }), { handoff: true } as RunTrace)).toBe(false);
    expect(offeredPerson(m({ handoffProposed: true }))).toBe(true);
  });
});

describe("Correct this answer on a reply (views/answers.js correctButton)", () => {
  let n = 0;
  const m = (role: Message["role"], content: string, over: Partial<Message> = {}) =>
    ({ id: `m${++n}`, conversationId: "conv_1", role, content, status: "complete", author: null, citations: [], feedback: null, ...over }) as Message;
  /** The dialog's start with no assistant given, in this test's conversation. */
  const start = (question: string, answer = "") => ({ question, answer, assistantId: null, conversationId: "conv_1" });
  const cited = [{ index: 1, title: "Opening hours" }] as Message["citations"];
  const at = (messages: Message[], target: Message, trace?: RunTrace) => correction(t, messages, messages.indexOf(target), trace);

  it("is on an assistant's own reply that completed, and on nothing else", () => {
    const asked = m("user", "When is the office open?");
    const reply = m("assistant", "From 9 to 12.");
    const team = m("assistant", "I checked: from 9.", { author: { type: "human", name: "Maria" } });
    const streaming = m("assistant", "From 9", { status: "streaming" });
    const failed = m("assistant", "", { status: "failed" });
    const stopped = m("assistant", "From", { status: "cancelled" });
    const all = [asked, reply, team, streaming, failed, stopped];
    expect(at(all, reply)).toEqual(start("When is the office open?"));
    for (const x of [asked, team, streaming, failed, stopped]) expect(at(all, x), x.content).toBeNull();
    expect(correction(t, all, 99, undefined)).toBeNull();
  });

  it("is not on a reply that only handed over to a person, nor on an offer of a person", () => {
    const asked = m("user", "Can I talk to someone?");
    const handoff = m("assistant", "");
    const offer = m("assistant", "Would you like to talk to a person?", { handoffProposed: true });
    const all = [asked, handoff, offer];
    expect(at(all, handoff, { handoff: true } as RunTrace)).toBeNull();
    expect(at(all, offer)).toBeNull();
    // An empty reply whose run did not hand over is still a reply to correct.
    expect(at(all, handoff, { handoff: false } as RunTrace)).toEqual(start("Can I talk to someone?"));
  });

  it("starts from the visitor's message nearest before the reply, past a person's of the team; none: an empty question", () => {
    const first = m("user", "Where is the library?");
    const a1 = m("assistant", "In Via Roma.");
    const second = m("user", "And when does it open?");
    const team = m("assistant", "Let me check.", { author: { type: "human", name: "Maria" } });
    const a2 = m("assistant", "At 9.");
    const all = [first, a1, second, team, a2];
    expect(at(all, a1)?.question).toBe("Where is the library?");
    expect(at(all, a2)?.question).toBe("And when does it open?");
    // A reply with no visitor's message before it (a greeting) keeps the button, with no question.
    const greeting = m("assistant", "Hello, how can I help?");
    expect(at([greeting, first], greeting)).toEqual(start(""));
  });

  it("offers the reply as the answer only when it cites the knowledge, without its citation marks", () => {
    const asked = m("user", "When is the office open?");
    const sourced = m("assistant", "From 9 to 12 [1], Monday to Friday [2].", { citations: cited });
    const found = m("assistant", "I found nothing about this in my sources.");
    expect(at([asked, sourced], sourced)?.answer).toBe("From 9 to 12, Monday to Friday.");
    expect(at([asked, found], found)?.answer).toBe("");
  });

  it("puts the visitor's masked data in words, and leaves the rest of the question as written (the server masks it)", () => {
    const asked = m("user", "Write to [email] or call [phone], or mario@example.com");
    const reply = m("assistant", "Done.");
    const it_ = makeT("it", CATALOGS);
    expect(correction(it_, [asked, reply], 1, undefined)?.question).toBe("Write to [e-mail oscurata] or call [numero di telefono oscurato], or mario@example.com");
  });

  it("names each reply's button with its question, cut to 80 characters", () => {
    expect(actionName("Correct this answer", "When is the office open?")).toBe("Correct this answer: When is the office open?");
    expect(actionName("Correct this answer", "")).toBe("Correct this answer");
    const long = actionName("Correct this answer", "x".repeat(120));
    expect(long).toBe(`Correct this answer: ${"x".repeat(79)}…`);
  });

  it("counts and cuts the question by the characters people see, never inside an emoji or a flag", () => {
    // 78 letters, a thumb with its skin tone (4 UTF-16 units), then more: cut after the whole thumb.
    expect(actionName("Correct this answer", `${"x".repeat(78)}👍🏽${"y".repeat(10)}`)).toBe(`Correct this answer: ${"x".repeat(78)}👍🏽…`);
    // 80 flags are 80 characters (320 UTF-16 units): nothing to cut.
    const flags = "🇮🇹".repeat(80);
    expect(actionName("Correct this answer", flags)).toBe(`Correct this answer: ${flags}`);
    // An accented letter written as a letter and its mark stays whole.
    expect(actionName("Correct this answer", `${"x".repeat(78)}e\u0301${"y".repeat(5)}`)).toBe(`Correct this answer: ${"x".repeat(78)}e\u0301…`);
  });

  it("gives the dialog this conversation and its assistant, which «Used by» then ticks", () => {
    const asked = m("user", "When is the office open?");
    const reply = m("assistant", "From 9 to 12.");
    expect(correction(t, [asked, reply], 1, undefined, "ast_1")).toEqual({ ...start("When is the office open?"), assistantId: "ast_1" });
  });
});

describe("Correct this answer on a reply rated not helpful (Insights), by the same rules", () => {
  type Rated = Insights["downvoted"][number];
  const rated = (over: Partial<Rated> = {}): Rated => ({
    messageId: "msg_1",
    conversationId: "conv_1",
    assistantId: "ast_1",
    question: "When is the office open?",
    answer: "From 9 to 12 [1].",
    comment: null,
    createdAt: "2026-12-16T09:00:00.000Z",
    complete: true,
    byPerson: false,
    cited: true,
    handoff: false,
    handoffProposed: false,
    ...over,
  });

  it("starts from the reply without its marks when it cites, with its conversation and assistant", () => {
    expect(ratedCorrection(t, rated())).toEqual({ question: "When is the office open?", answer: "From 9 to 12.", assistantId: "ast_1", conversationId: "conv_1" });
  });

  it("leaves the Answer empty when the reply cites nothing, as in Conversations", () => {
    expect(ratedCorrection(t, rated({ cited: false, answer: "I found nothing about this." }))?.answer).toBe("");
  });

  it("has no button where Conversations shows none", () => {
    expect(ratedCorrection(t, rated({ byPerson: true }))).toBeNull();
    expect(ratedCorrection(t, rated({ complete: false }))).toBeNull();
    expect(ratedCorrection(t, rated({ handoffProposed: true }))).toBeNull();
    expect(ratedCorrection(t, rated({ answer: " ", handoff: true }))).toBeNull();
    expect(ratedCorrection(t, rated({ question: "" }))).toBeNull();
    // A reply with text whose run also handed over is still an answer to correct; so is an empty one that did not.
    expect(ratedCorrection(t, rated({ handoff: true }))).not.toBeNull();
    expect(ratedCorrection(t, rated({ answer: "", cited: false }))).not.toBeNull();
  });

  it("puts the visitor's masked data in words", () => {
    expect(ratedCorrection(makeT("it", CATALOGS), rated({ question: "Write to [email]" }))?.question).toBe("Write to [e-mail oscurata]");
  });
});

describe("a deleted conversation", () => {
  const row = (id: string) => ({ id }) as AdminConversation;
  /** Pages of conversations by id, each page's cursor its last one (as the server answers), the last page's none. */
  const loaded = (...pages: string[][]) => ({
    pages: pages.map((ids, i): ConversationPage => ({ items: ids.map(row), nextCursor: i < pages.length - 1 || ids.length === 3 ? ids.at(-1)! : null })),
    pageParams: [null, ...pages.slice(0, -1).map((ids) => ids.at(-1)!)],
  });
  const ids = (d: { pages: ConversationPage[] }) => d.pages.map((p) => p.items.map((c) => c.id));

  it("leaves the list, and a page that ended on it goes on from the last one still above it", () => {
    // One page of three loaded, its cursor the third: Load more must go on from the second.
    const one = withoutConversation(loaded(["a", "b", "c"]), "c");
    expect(ids(one)).toEqual([["a", "b"]]);
    expect(one.pages[0]!.nextCursor).toBe("b");
    // Two pages loaded: the first's cursor, and the second page's parameter with it, move up.
    const two = withoutConversation(loaded(["a", "b", "c"], ["d", "e"]), "c");
    expect(ids(two)).toEqual([["a", "b"], ["d", "e"]]);
    expect(two.pages[0]!.nextCursor).toBe("b");
    expect(two.pageParams).toEqual([null, "b"]);
    // A page left empty: the cursor comes from the page before.
    const empty = withoutConversation({ pages: [{ items: [row("a")], nextCursor: "a" }, { items: [row("b")], nextCursor: "b" }, { items: [row("c")], nextCursor: null }], pageParams: [null, "a", "b"] }, "b");
    expect(empty.pages[1]!.nextCursor).toBe("a");
    expect(empty.pageParams).toEqual([null, "a", "a"]);
    // Another row: the cursors stay.
    expect(withoutConversation(loaded(["a", "b", "c"]), "b").pages[0]!.nextCursor).toBe("c");
    // Nothing left above the cursor: it stays, for the list to be read again.
    expect(withoutConversation({ pages: [{ items: [row("a")], nextCursor: "a" }], pageParams: [null] }, "a")).toEqual({ pages: [{ items: [], nextCursor: "a" }], pageParams: [null] });
  });

  it("leaves every filter's list kept, and has a list read again when it cannot go on without it", () => {
    const client = new QueryClient();
    const all = ["t", "me", "conversations", { site: "", assistant: "", q: "" }];
    const searched = ["t", "me", "conversations", { site: "", assistant: "", q: "visitor" }];
    const alone = ["t", "me", "conversations", { site: "w2", assistant: "", q: "" }];
    const other = ["t", "me", "conversation", "b", "messages"];
    client.setQueryData(all, loaded(["a", "b", "c"]));
    client.setQueryData(searched, loaded(["b"]));
    client.setQueryData(alone, { pages: [{ items: [row("b")], nextCursor: "b" }], pageParams: [null] });
    client.setQueryData(other, [{ id: "m1" }]);
    forgetConversation(client, (...parts) => ["t", "me", ...parts], "b");
    expect(ids(client.getQueryData(all)!)).toEqual([["a", "c"]]);
    expect(ids(client.getQueryData(searched)!)).toEqual([[]]);
    expect(client.getQueryState(all)!.isInvalidated).toBe(false);
    expect(client.getQueryState(searched)!.isInvalidated).toBe(false);
    expect(client.getQueryState(alone)!.isInvalidated).toBe(true);
    expect(client.getQueryData(other)).toEqual([{ id: "m1" }]);
  });
});

// The list of conversations takes in its first page read again: the rows loaded with «Load more» stay, none is missing and
// none is twice, a deleted one does not come back; an open conversation keeps its older messages.
import { expect, it } from "vitest";
import type { AdminConversation, AdminMessageList, Message } from "@m-ai-a/protocol";
import { freshIn, inPlace, joined, meets, placed, rowsOf, type ConversationPage, type Loaded } from "../src/pages/conversations/listKeeps";
import { underWay, withOlder } from "../src/pages/conversations/useLiveTranscript";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
/** A conversation named by when it was last active. */
const row = (id: string, minute: number, more: Partial<AdminConversation> = {}) => ({ id, updatedAt: at(minute), title: id, ...more }) as AdminConversation;
const page = (items: AdminConversation[], nextCursor: string | null = null): ConversationPage => ({ items, nextCursor });
const list = (...pages: ConversationPage[]): Loaded => ({ pages, pageParams: pages.map((_, i) => (i ? pages[i - 1]!.nextCursor : null)) });
const ids = (data: Loaded) => rowsOf(data).map((c) => c.id).join("");
const NONE = new Set<string>();

const three = () => list(page([row("d", 40), row("c", 30)], "30.c"), page([row("b", 20), row("a", 10)], "10.a"));

it("what is new comes in at the top, what moved goes there, and the others stay with their «Load more»", () => {
  const now = placed(three(), page([row("e", 50), row("b", 45), row("d", 40)], "40.d"), true, NONE);
  expect(ids(now)).toBe("ebdca");
  expect(now.pages.at(-1)!.nextCursor).toBe("10.a");
  expect(freshIn(three(), page([row("e", 50), row("b", 45)], "45.b"), NONE).map((c) => c.id)).toEqual(["e"]);
});

it("one deleted elsewhere leaves, the older one that took its place on the page is not new", () => {
  const short = list(page([row("d", 40), row("c", 30)], "30.c"));
  const read = page([row("d", 40), row("b", 20)], "20.b");
  expect(freshIn(short, read, NONE)).toEqual([]);
  const now = placed(short, read, true, NONE);
  expect(ids(now)).toBe("db");
  expect(now.pages.at(-1)!.nextCursor).toBe("20.b");
});

it("one deleted here does not come back with a page asked for before", () => {
  const read = page([row("x", 60), row("d", 40), row("c", 30)], "30.c");
  expect(ids(placed(three(), read, true, new Set(["x"])))).toBe("dcba");
  expect(freshIn(three(), read, new Set(["x"]))).toEqual([]);
});

it("knows whether something is missing between the page and the list, and starts the list again there", () => {
  const top = { id: "d", updatedAt: at(40) };
  expect(meets(page([row("e", 50), row("d", 40)], "40.d"), top)).toBe(true);
  expect(meets(page([row("f", 60), row("e", 50)], "50.e"), top)).toBe(false);
  // The first one of the list changed since: that it is on the page says nothing.
  expect(meets(page([row("d", 60), row("e", 50)], "50.e"), top)).toBe(false);
  expect(meets(page([row("f", 60)]), top)).toBe(true);
  expect(meets(page([], null), null)).toBe(true);
  const now = placed(three(), page([row("f", 60), row("e", 50)], "50.e"), false, NONE);
  expect(ids(now)).toBe("fe");
  expect(now.pages.at(-1)!.nextCursor).toBe("50.e");
  expect(joined(page([row("f", 60)], "60.f"), page([row("f", 60), row("e", 50)], "50.e")).items.map((c) => c.id)).toEqual(["f", "e"]);
});

it("a row changes in its place, and an answer with nothing new changes nothing at all", () => {
  const data = three();
  const taken = row("c", 30, { mode: "human" } as Partial<AdminConversation>);
  const now = inPlace(data, [row("e", 50), taken]);
  expect(ids(now)).toBe("dcba");
  expect(rowsOf(now)[1]).toBe(taken);
  expect(rowsOf(now)[0]).toBe(rowsOf(data)[0]);
  expect(inPlace(data, [row("d", 40)])).toBe(data);
  expect(placed(data, page([row("d", 40), row("c", 30)], "30.c"), true, NONE)).toBe(data);
});

it("a long list keeps as many pages as it takes to read it whole again", () => {
  const long = list(...[0, 1, 2].map((p) => page(Array.from({ length: 50 }, (_, i) => row(`r${p * 50 + i}`, 500 - p * 50 - i)), `cursor${p}`)));
  const now = placed(long, page([row("new", 600), ...long.pages[0]!.items.slice(0, 49)], "x"), true, NONE);
  expect(rowsOf(now)).toHaveLength(151);
  expect(now.pages).toHaveLength(4);
  expect(now.pageParams).toHaveLength(4);
  expect(now.pages.at(-1)!.nextCursor).toBe("cursor2");
});

const message = (id: string, minute: number, more: Partial<Message> = {}) => ({ id, role: "user", status: "complete", createdAt: at(minute), ...more }) as Message;
const said = (items: Message[], nextCursor: string | null = null, more = {}): AdminMessageList => ({ items, nextCursor, ...more });

it("a conversation longer than one reading keeps the older messages it shows, with what was corrected in them", () => {
  const was = said([message("1", 1), message("2", 2), message("3", 3)], "1", { corrections: [{ messageId: "1", at: at(1) }, { messageId: "3", at: at(3) }] });
  const now = withOlder(was, said([message("2", 2), message("3", 3), message("4", 4)], "2", { corrections: [{ messageId: "3", at: at(5) }] }));
  expect(now.items.map((m) => m.id)).toEqual(["1", "2", "3", "4"]);
  expect(now.corrections?.map((x) => [x.messageId, x.at])).toEqual([["1", at(1)], ["3", at(5)]]);
  const whole = said([message("2", 2)]);
  expect(withOlder(was, whole)).toBe(whole);
});

it("is under way while an answer is written, and for two minutes after the last message", () => {
  const now = Date.parse(at(10));
  expect(underWay(said([message("1", 9)]), now)).toBe(true);
  expect(underWay(said([message("1", 5)]), now)).toBe(false);
  expect(underWay(said([message("1", 5, { role: "assistant", status: "streaming" })]), now)).toBe(true);
  expect(underWay(said([]), now)).toBe(false);
});

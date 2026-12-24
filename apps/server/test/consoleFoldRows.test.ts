// @vitest-environment happy-dom
/**
 * Lists on a phone (1.0.56, static/admin/lib/foldRows.js): what a closed row says (its name, its state, one value), what a
 * tap opens, rows with nothing to open, a list drawn again by its view, and the table given back as it was on a wider
 * screen. Built with the console's own helpers, in English; the layout is proven in a browser (e2e/rows-phone.spec.js).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, beforeEach, expect, it } from "vitest";

let ui: any;
let page: HTMLElement;
let pages = 0;
const PAST = "2026-01-20T10:08:00Z";
const turn = () => new Promise((r) => setTimeout(r, 15));

/** The browser window `width` px wide (happy-dom tells matchMedia's listeners on `resize`). */
async function wide(width: number) {
  window.dispatchEvent(new Event("resize"));
  (window as any).happyDOM.setViewport({ width, height: 844 });
  window.dispatchEvent(new Event("resize"));
  await turn();
}

/** Another page of the console, without a list of its own. */
async function goTo(hash: string) {
  location.hash = hash;
  window.dispatchEvent(new Event("hashchange"));
  await turn();
}

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  (window as any).happyDOM.setViewport({ width: 390, height: 844 });
  ui = await import("../static/admin/lib/ui.js");
  const { foldRows } = await import("../static/admin/lib/foldRows.js");
  foldRows();
});
beforeEach(async () => {
  await wide(390);
  await goTo(`#/list-${++pages}`);
  page = ui.h("section", { class: "page" });
  document.body.replaceChildren(page);
});

const badge = (tone: string, text: string) => ui.h("span", { class: `badge ${tone}`.trim(), text });
const button = (text: string) => ui.h("button", { class: "btn", type: "button", text });
const td = (label: string, ...kids: any[]) => ui.h("td", { "data-label": label }, ...kids);
const actions = (...kids: any[]) => ui.h("td", { class: "row" }, ...kids);
const tr = (...cells: any[]) => ui.h("tr", {}, cells);

/** A list drawn by a view: `heads` null for a table without headings. */
async function draw(heads: string[] | null, ...rows: any[]) {
  const table = ui.h("table", { class: "stacked" }, heads ? ui.headRow(...heads) : null, ui.h("tbody", {}, rows));
  page.append(ui.h("div", { class: "card" }, ui.h("h2", { text: "The list" }), table));
  await turn();
  return table as HTMLTableElement;
}
const head = (row: Element) => row.querySelector<HTMLElement>(".row-head")!;
const said = (row: Element) => head(row).textContent;
const closed = (row: HTMLTableRowElement) => [...row.cells].filter((c) => !c.matches(".row-name,.row-said")).map((c) => c.dataset.label ?? "");

const person = (name = "Anna", role = "Viewer", status = badge("ok", "active")) =>
  tr(
    td("Person", ui.h("strong", { text: name }), ui.h("div", { class: "small muted" }, ui.address("a@example.com")), badge("", "you")),
    td("Role", ui.h("select", {}, ui.h("option", { text: "Viewer", selected: role === "Viewer" }), ui.h("option", { text: "Owner", selected: role === "Owner" }))),
    td("Status", status),
    td("Sign-in", "Password"),
    td("Last sign-in", ui.fmtDate(PAST)),
    actions(button("Reset password")),
  );
const PEOPLE = ["Person", "Role", "Status", "Sign-in", "Last sign-in", ""];

it("says a row's name, its state, its marks and its role; the rest opens under it", async () => {
  const table = await draw(PEOPLE, person());
  const row = table.querySelector<HTMLTableRowElement>("tbody tr")!;
  expect(said(row)).toBe("Anna active you Viewer");
  expect(row.dataset.row).toBe("Anna");
  expect(head(row).tagName).toBe("BUTTON");
  expect(head(row).getAttribute("type")).toBe("button");
  // What the console finds it by when it puts the focus back on a page drawn again.
  expect(head(row).dataset.focusKey).toBe("row");
  expect(head(row).getAttribute("aria-expanded")).toBe("false");
  // The state is said once: its cell does not open again; everything else does, after the head.
  expect(closed(row)).toEqual(["Role", "Sign-in", "Last sign-in", ""]);
  expect(row.cells[0]!.firstElementChild).toBe(head(row));
  head(row).click();
  expect(row.matches(".row-fold.open")).toBe(true);
  expect(head(row).getAttribute("aria-expanded")).toBe("true");
  head(row).click();
  expect(row.matches(".open")).toBe(false);
  expect(head(row).getAttribute("aria-expanded")).toBe("false");
});

it("says first what is wrong, then what is switched off, then what waits, and in words what no badge says", async () => {
  const table = await draw(
    ["Action", "Rules", "Status", ""],
    tr(td("Action", ui.h("strong", { text: "Look up" })), td("Rules", badge("warn", "asks first"), ui.h("div", { class: "small bad", text: "Headers not readable." })), td("Status", badge("ok", "on")), actions(button("Edit"))),
    tr(td("Action", ui.h("strong", { text: "Send" })), td("Rules", badge("warn", "asks first"), badge("", "disabled")), td("Status", badge("ok", "on")), actions(button("Edit"))),
    tr(td("Action", ui.h("strong", { text: "Book" })), td("Rules", badge("bad", "refused")), td("Status", badge("warn", "waits")), actions(button("Edit"))),
    tr(td("Action", ui.h("strong", { text: "Look for" })), td("Rules", "none"), td("Status", ui.h("div", { class: "bad", text: "It did not answer." }), badge("", "signed-in only")), actions(button("Edit"))),
  );
  const [look, send, book, search] = table.querySelectorAll("tbody tr");
  expect(said(look!)).toBe("Look up on asks first Headers not readable.");
  expect(head(look!).querySelector(".row-head-trouble.bad")?.textContent).toBe("Headers not readable.");
  expect(said(send!)).toBe("Send disabled");
  expect(said(book!)).toBe("Book refused");
  expect(said(search!)).toBe("Look for It did not answer.");
});

it("does not say again in what a row opens what its head says: the cell goes, or its mark where the cell says more", async () => {
  const line = (...kids: any[]) => ui.h("div", {}, ...kids);
  const table = await draw(
    ["Name", "Channel", "Tools", "Status", "Steps", "Last run", ""],
    tr(
      td("Name", ui.h("strong", { text: "One" }), ui.h("div", { class: "small bad", text: "Not delivered: 2" })),
      td("Channel", line("Telegram"), line(badge("ok", "on"))),
      td("Tools", line("look_up", badge("warn", "runs without asking")), line("book")),
      td("Status", badge("ok", "connected"), line("Checked yesterday")),
      td("Steps", "3 steps"),
      td("Last run", "never"),
      actions(button("Edit")),
    ),
    tr(td("Name", ui.h("strong", { text: "Two" })), td("Channel", line("Telegram"), line("@office")), td("Tools", "runs ", badge("warn", "without asking")), td("Status", badge("ok", "ready"), line("Checked today")), td("Steps", ui.fmtDate(PAST)), td("Last run", "never"), actions(button("Edit"))),
    tr(td("Name", ui.h("strong", { text: "Telegram" })), td("Channel", line("Telegram")), td("Tools", line("book")), td("Status", badge("ok", "ready"), ui.h("div", { style: "display:none", text: "Last update: 14:49" })), td("Steps", "—"), td("Last run", "never"), actions(button("Edit"))),
    tr(td("Name", ui.h("strong", { text: "Three" })), td("Channel", "—"), td("Tools", line("book")), td("Status", ui.h("div", { class: "bad" }, "It did not answer.", ui.h("details", {}, ui.h("summary", { text: "Technical details" }), "Error 502"))), td("Steps", "—"), td("Last run", "never"), actions(button("Edit"))),
  );
  const [one, two, named, three] = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
  /** What a row opens, as a person reads it: without what is hidden once it is said in the head. */
  const opens = (row: HTMLTableRowElement) => {
    const copy = row.cloneNode(true) as HTMLTableRowElement;
    for (const x of copy.querySelectorAll(".row-said,.row-head")) x.remove();
    return [...copy.cells].map((c) => c.textContent).filter(Boolean);
  };
  expect(said(one!)).toBe("One on runs without asking Telegram · 3 steps Not delivered: 2");
  // The mark of a tool stays with its tool.
  expect(opens(one!)).toEqual(["look_upruns without askingbook", "connectedChecked yesterday", "never", "Edit"]);
  expect(said(two!)).toBe(`Two ready without asking Telegram · Steps: ${ui.fmtDate(PAST).split(",")[0]}`);
  // So does one in a sentence.
  expect(opens(two!)).toEqual(["@office", "runs without asking", "Checked today", ui.fmtDate(PAST), "never", "Edit"]);
  // A row called as its channel says it once.
  expect(said(named!)).toBe("Telegram ready");
  // What its status says on wider screens only leaves no name without a value here.
  expect(opens(named!)).toEqual(["book", "never", "Edit"]);
  // What is wrong stays where its technical details are.
  expect(said(three!)).toBe("Three It did not answer.");
  expect(opens(three!)).toEqual(["book", "It did not answer.Technical detailsError 502", "never", "Edit"]);
});

it("says one value where people look for it: a figure with its name, else the day", async () => {
  const table = await draw(
    ["Test set", "Assistant", "Questions", "Last run", "Score", ""],
    tr(td("Test set", ui.h("strong", { text: "Offices" })), td("Assistant", "A"), td("Questions", "12"), td("Last run", badge("ok", "done")), td("Score", "92 %"), actions(button("Open"))),
    tr(td("Test set", ui.h("strong", { text: "New" })), td("Assistant", "A"), td("Questions", "3"), td("Last run", ui.h("span", { text: "never" })), td("Score", "—"), actions(button("Open"))),
  );
  const [ran, never] = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
  expect(said(ran!)).toBe("Offices done Score: 92 %");
  expect(said(never!)).toBe("New Questions: 3");
  // A column without a value has nothing to open.
  expect(closed(never!)).not.toContain("Score");

  // Of a date without its column's name on a phone, the day (the hour today); the whole date opens with the rest.
  const log = await draw(["When", "Action", "What", ""], tr(ui.h("td", { text: ui.fmtDate(PAST) }), td("Action", badge("", "Signed in")), td("What", "Anna"), actions(button("Details"))));
  const [entry] = log.querySelectorAll<HTMLTableRowElement>("tbody tr");
  expect(said(entry!)).toBe(`Signed in Anna · ${ui.fmtDate(PAST).split(",")[0]}`);
  expect(closed(entry!)).toEqual(["", ""]);

  // «Until» says which time it is; an access in use says so first.
  const access = await draw(["Who and why", "Until", "In the console now", ""], tr(td("Who and why", ui.h("strong", { text: "Anna" })), td("Until", ui.fmtDate(PAST)), td("In the console now", "Yes"), actions(button("Revoke"))));
  expect(said(access.querySelector("tbody tr")!)).toBe(`Anna In the console now · Until: ${ui.fmtDate(PAST).split(",")[0]}`);
  // A time never stands alone: today's says «Today», any other column's its name.
  const now = await draw(["When", "Action", ""], tr(td("When", ui.fmtDate(new Date())), td("Action", badge("", "Signed in")), actions(button("Details"))));
  expect(said(now.querySelector("tbody tr")!)).toMatch(/^Signed in Today, \d{1,2}:\d{2}/);
  const files = await draw(["Name", "Updated", ""], tr(td("Name", ui.h("strong", { text: "Hours" })), td("Updated", ui.fmtDate(new Date())), actions(button("Edit"))));
  expect(said(files.querySelector("tbody tr")!)).toMatch(/^Hours Updated: \d{1,2}:\d{2}/);
  expect(closed(files.querySelector("tbody tr")!)).toContain("Updated");
  // Where the day or the hour is enough, the row does not open the date a second time; a dash still has nothing to say.
  const updated = (at: string | null) => tr(td("Name", ui.h("strong", { text: "Site" })), ui.h("td", { "data-label": "Updated", "data-once": "", text: ui.fmtDate(at) }), td("Access", "Everyone"), actions(button("Edit")));
  const sites = await draw(["Name", "Updated", "Access", ""], updated(PAST), updated(null));
  const [read, unread] = sites.querySelectorAll<HTMLTableRowElement>("tbody tr");
  expect(said(read!)).toBe(`Site Updated: ${ui.fmtDate(PAST).split(",")[0]}`);
  expect(closed(read!)).toEqual(["Access", ""]);
  expect(said(unread!)).toBe("Site");
  // Beside a state that says what the moment is of («Up to date 20 Jan»), without the column's name; the whole moment, with it, among the values (data-bare).
  const bare = await draw(["Name", "Status", "Updated", ""], tr(td("Name", ui.h("strong", { text: "Site" })), td("Status", badge("ok", "up to date")), ui.h("td", { "data-label": "Updated", "data-bare": "" }, ui.shortWhen(PAST)), actions(button("Edit"))));
  const kept = bare.querySelector<HTMLTableRowElement>("tbody tr")!;
  expect(said(kept)).toBe(`Site up to date ${kept.querySelector(".when-short")!.textContent}`);
  expect(closed(kept)).toContain("Updated");

  const { shortDate } = await import("../static/admin/lib/foldRows.js");
  expect(shortDate(ui.fmtDate(PAST))).not.toMatch(/:/);
  expect(ui.fmtDate(PAST).startsWith(shortDate(ui.fmtDate(PAST)))).toBe(true);
  expect(shortDate(ui.fmtDate(new Date()))).toMatch(/^\d{1,2}:\d{2}/);
  expect(shortDate("never")).toBe("never");
});

it("says what follows a name on its line whole, on a line of its own", async () => {
  const line = () => ui.h("div", {}, ui.h("strong", { text: "Anna" }), ui.h("span", { text: " · Configuration and conversations · Every site" }));
  const table = await draw(["Who and why", "Status", ""], tr(td("Who and why", ui.h("div", {}, line(), ui.h("div", { text: "Reason: a test" }))), td("Status", "Ended"), actions(button("Revoke"))));
  const row = table.querySelector<HTMLTableRowElement>("tbody tr")!;
  expect(head(row).querySelector(".row-head-name")!.textContent).toBe("Anna");
  expect(head(row).querySelector(".row-head-tail")!.textContent).toBe("Configuration and conversations · Every site");
  // Drawn again after another change, it is still there, and not a second time in what the row opens.
  row.cells[1]!.textContent = "Active";
  await turn();
  expect(said(row)).toBe("Anna Configuration and conversations · Every site Active");
  expect([...row.querySelectorAll("td span")].filter((x) => x.textContent!.startsWith(" · ") && !x.matches(".row-said"))).toEqual([]);
});

it("says what waits before a neutral mark, and a mark with its column's name in one piece", async () => {
  const table = await draw(["Name", "Status", "Allowed websites", ""], tr(td("Name", ui.h("strong", { text: "One" })), td("Status", badge("", "draft"), badge("warn", "to check")), td("Allowed websites", badge("ok", "2")), actions(button("Edit"))), tr(td("Name", ui.h("strong", { text: "Two" })), td("Status", badge("ok", "live")), td("Allowed websites", badge("warn", "none")), actions(button("Edit"))));
  const [one, two] = table.querySelectorAll("tbody tr");
  expect(head(one!).querySelector(".row-head-line")!.firstElementChild!.textContent).toBe("to check");
  expect(said(two!)).toBe("Two live Allowed websites: none");
  expect(head(two!).querySelector(".row-head-mark")!.textContent).toBe("Allowed websites: none");
});

it("says in red what is used up, in a list folded inside the page's own details too", async () => {
  page = ui.h("details", { open: true });
  document.body.replaceChildren(page);
  const table = await draw(["Widget", "Used today", "At this pace", "Last 7 days, on average"], tr(td("Widget", ui.h("strong", { text: "Example website" })), td("Used today", "512 of 500 (102%)"), td("At this pace", ui.h("span", { class: "bad", text: "Used up until 22:00" })), td("Last 7 days, on average", "420")));
  expect(head(table.querySelector("tbody tr")!).querySelector(".row-head-trouble.bad")!.textContent).toBe("Used up until 22:00");
});

it("knows a row by the id its view gives it: another list of the page never shows another row open", async () => {
  const entry = (id: string | null, name: string) => {
    const row = person(name);
    if (id) row.dataset.id = id;
    return row;
  };
  const isOpen = (table: Element) => [...table.querySelectorAll("tbody tr")].map((r) => r.matches(".open"));
  const first = await draw(PEOPLE, entry("a", "Created"), entry("b", "Created"), entry("c", "Created"));
  head(first.querySelectorAll("tbody tr")[1]!).click();
  // Filtered, then with one more entry: the same one is open, wherever it stands.
  page.replaceChildren();
  expect(isOpen(await draw(PEOPLE, entry("a", "Created"), entry("c", "Created")))).toEqual([false, false]);
  page.replaceChildren();
  expect(isOpen(await draw(PEOPLE, entry("d", "Created"), entry("a", "Created"), entry("b", "Created")))).toEqual([false, false, true]);
  // The name a row is found by, when the console puts the focus back, is its own.
  expect([...page.querySelectorAll<HTMLElement>("tbody tr")].map((r) => r.dataset.row)).toEqual(["d", "a", "b"]);
  // Without an id, a row closes once the rows are others.
  page.replaceChildren();
  await goTo("#/without-ids");
  head((await draw(PEOPLE, entry(null, "Created"), entry(null, "Created"))).querySelectorAll("tbody tr")[1]!).click();
  page.replaceChildren();
  expect(isOpen(await draw(PEOPLE, entry(null, "Changed"), entry(null, "Created")))).toEqual([false, false]);
});

it("opens a row in which something waits for the person, once, and says it on a line of its own", async () => {
  const waiting = () => {
    const row = tr(td("Address", ui.h("strong", { text: "a@example.com" })), td("Who and why", "Anna"), td("State", ui.h("span", { "data-waits": "", text: "The link goes on Monday" })), actions(button("Cancel")));
    row.dataset.id = "one";
    return row;
  };
  const heads = ["Address", "Who and why", "State", ""];
  const table = await draw(heads, waiting(), tr(td("Address", ui.h("strong", { text: "b@example.com" })), td("Who and why", "Bruno"), td("State", "Link sent"), actions(button("Cancel"))));
  const [one, two] = table.querySelectorAll("tbody tr");
  expect([one, two].map((r) => r!.matches(".open"))).toEqual([true, false]);
  expect(head(one!).querySelector(".row-head-trouble.warn")!.textContent).toBe("The link goes on Monday");
  expect(head(one!).querySelector(".row-head-line")).toBeNull();
  head(one!).click();
  page.replaceChildren();
  expect((await draw(heads, waiting())).querySelector(".open")).toBeNull();
  // Someone at work here now: with what it means, not «In the console now» a second time.
  const access = await draw(["Who and why", "In the console now", ""], tr(td("Who and why", ui.h("strong", { text: "Anna" })), td("In the console now", ui.h("span", { "data-waits": "Anna can make changes", text: "Yes" })), actions(button("Revoke"))));
  expect(said(access.querySelector("tbody tr")!)).toBe("Anna Anna can make changes");
});

it("keeps a dialog's open rows apart from the page's", async () => {
  const same = () => {
    const row = person();
    row.dataset.id = "one";
    return row;
  };
  const list = await draw(PEOPLE, same());
  head(list.querySelector("tbody tr")!).click();
  const dialog = ui.h("dialog", {}, ui.h("table", { class: "stacked" }, ui.headRow(...PEOPLE), ui.h("tbody", {}, same())));
  document.body.append(dialog);
  await turn();
  expect(dialog.querySelector(".open")).toBeNull();
  head(dialog.querySelector("tbody tr")!).click();
  head(list.querySelector("tbody tr")!).click();
  dialog.querySelector("td")!.append(" ");
  await turn();
  expect(dialog.querySelectorAll(".open").length).toBe(1);
});

it("moves nothing for a person who asked for less motion", async () => {
  const table = await draw(PEOPLE, person());
  const row = table.querySelector<HTMLTableRowElement>("tbody tr")!;
  let moved = 0;
  for (const cell of row.cells) (cell as any).animate = () => void moved++;
  head(row).click();
  expect(moved).toBeGreaterThan(0);
  head(row).click();
  moved = 0;
  const asked = globalThis.matchMedia;
  globalThis.matchMedia = ((query: string) => (query.includes("prefers-reduced-motion") ? { matches: true } : asked.call(window, query))) as any;
  try {
    head(row).click();
  } finally {
    globalThis.matchMedia = asked;
  }
  expect(row.matches(".open")).toBe(true);
  expect(moved).toBe(0);
});

it("reads again only the rows that changed", async () => {
  const table = await draw(PEOPLE, ...Array.from({ length: 5 }, (_, i) => person(`Person ${i}`)));
  const rows = [...table.querySelectorAll<HTMLTableRowElement>("tbody tr")];
  const read: number[] = [];
  rows.forEach((row, i) => {
    const cells = row.cells;
    Object.defineProperty(row, "cells", { get: () => (read.push(i), cells) });
  });
  rows[3]!.cells[2]!.replaceChildren(badge("bad", "disabled"));
  read.length = 0;
  await turn();
  expect([...new Set(read)]).toEqual([3]);
  expect(said(rows[3]!)).toContain("disabled");
  // One more row, read alone.
  read.length = 0;
  table.querySelector("tbody")!.append(person("New"));
  await turn();
  expect(read).toEqual([]);
  expect(table.querySelectorAll("button.row-head").length).toBe(6);
});

it("keeps the focus when the phone is turned: a row that would hide it opens, a name hands it over", async () => {
  await wide(844);
  const table = await draw(PEOPLE, person("Anna"), person("Bruno"));
  const [first, second] = table.querySelectorAll<HTMLTableRowElement>("tbody tr");
  second!.querySelector("select")!.focus();
  await wide(390);
  expect(second!.matches(".open")).toBe(true);
  expect(first!.matches(".open")).toBe(false);
  expect(document.activeElement).toBe(second!.querySelector("select"));
  head(first!).focus();
  await wide(844);
  expect(document.activeElement).toBe(first!.cells[0]);
  await wide(390);
  expect(document.activeElement).toBe(head(first!));
  expect(first!.matches(".open")).toBe(false);
  expect(first!.cells[0]!.hasAttribute("tabindex")).toBe(false);
});

it("says how often a document is cited, in few words, and keeps when it last was among the row's values", async () => {
  const cited = (short: string, last: string) => ui.h("td", { "data-label": "Cited", "data-short": short }, ui.h("div", { text: short }), ui.h("div", { text: last }));
  const row = (name: string, cell: any) => tr(td("Title", ui.h("strong", { text: name })), cell, td("Updated", "12/3/2026, 9:15"), actions(button("Read")));
  const table = await draw(["Title", "Cited", "Updated", ""], row("Fees", cited("in 18 answers", "last on 23/12/2026")), row("News", cited("never", "added on 1/12/2026")));
  const [fees, news] = table.querySelectorAll("tbody tr");
  expect(said(fees!)).toBe("Fees Cited: in 18 answers");
  expect(said(news!)).toBe("News Cited: never");
  expect(fees!.cells[1]!.matches(".row-said")).toBe(false);
});

it("leaves a row whole when it is a name and one more fact, and «nothing yet» as it is", async () => {
  const table = await draw(null, tr(ui.h("td", { text: "Off topic" }), ui.h("td", { class: "small", text: "3×" })), tr(ui.h("td", { colspan: "2", class: "muted", text: "Nothing yet." })));
  const [row, none] = table.querySelectorAll("tbody tr");
  expect(row!.matches(".row-plain")).toBe(true);
  expect(head(row!).tagName).toBe("DIV");
  expect(said(row!)).toBe("Off topic 3×");
  expect(none!.outerHTML).toBe('<tr><td colspan="2" class="muted">Nothing yet.</td></tr>');
});

it("keeps an action beside the name only when it is the one icon of every row", async () => {
  const row = (name: string, ...acts: any[]) => tr(td("Title", name), td("Passages", "4"), td("Language", "it"), actions(...acts));
  const icons = await draw(["Title", "Passages", "Language", ""], row("One", ui.rowAction("trash", "Delete")), row("Two", ui.rowAction("trash", "Delete")));
  expect([...icons.querySelectorAll("tbody tr")].map((r) => r.lastElementChild!.matches(".row-beside"))).toEqual([true, true]);
  const mixed = await draw(["Title", "Passages", "Language", ""], row("One", ui.rowAction("trash", "Delete")), row("Two", ui.rowAction("pencil", "Edit"), ui.rowAction("trash", "Delete")));
  expect(mixed.querySelectorAll(".row-beside").length).toBe(0);
});

it("says a name that is a link in the head and opens the link, by its address, first", async () => {
  const table = await draw(["Title", "Passages", ""], tr(ui.h("td", {}, ui.h("a", { href: "https://www.example.com/doc?a=1", target: "_blank", rel: "noopener noreferrer", text: "Opening hours" })), td("Passages", "4"), actions(ui.rowAction("trash", "Delete"))));
  const row = table.querySelector("tbody tr")!;
  expect(head(row).matches("button")).toBe(true);
  expect(head(row).querySelector("a")).toBeNull();
  const own = head(row).nextElementSibling as HTMLAnchorElement;
  expect([own.tagName, own.getAttribute("href"), own.target, own.rel, own.textContent]).toEqual(["A", "https://www.example.com/doc?a=1", "_blank", "noopener noreferrer", "www.example.com/doc?a=1"]);
  expect(row.querySelector("a:not(.row-head-link)")!.matches(".row-said")).toBe(true);
});

it("follows what its view changes: a new value, a role chosen in the row, the state of a cell drawn again", async () => {
  const table = await draw(PEOPLE, person());
  const row = table.querySelector<HTMLTableRowElement>("tbody tr")!;
  head(row).click();
  const same = head(row);
  const select = row.querySelector("select")!;
  select.selectedIndex = 1;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await turn();
  expect(said(row)).toBe("Anna active you Owner");
  row.cells[2]!.replaceChildren(badge("bad", "disabled"));
  await turn();
  expect(said(row)).toBe("Anna disabled you Owner");
  // The head is the same button, still open: the person's focus and place stay.
  expect(head(row)).toBe(same);
  expect(row.matches(".open")).toBe(true);
  row.cells[0]!.replaceChildren(ui.h("strong", { text: "Anna B." }));
  await turn();
  expect(said(row)).toBe("Anna B. disabled Owner");
  expect(row.querySelectorAll(".row-head").length).toBe(1);
  // It goes by its new name, and is given back with nothing of the old one.
  expect(row.dataset.row).toBe("Anna B.");
  await wide(1200);
  expect(row.cells[0]!.innerHTML).toBe("<strong>Anna B.</strong>");
  expect(row.hasAttribute("data-row")).toBe(false);
});

it("changes nothing when nothing changed", async () => {
  const table = await draw(PEOPLE, person(), person("Bruno", "Owner", badge("warn", "invited")));
  let writes = 0;
  const seen = new MutationObserver((records) => (writes += records.length));
  seen.observe(table, { childList: true, characterData: true, subtree: true });
  const before = table.outerHTML;
  // Another change of the same page, twice.
  for (const _ of [1, 2]) {
    table.querySelector("tbody")!.append(ui.h("tr", {}, ui.h("td", { colspan: "6", text: "One more" })));
    await turn();
    table.querySelector("tbody tr:last-child")!.remove();
    await turn();
  }
  expect(table.outerHTML).toBe(before);
  expect(writes).toBe(4);
  seen.disconnect();
});

it("keeps open what a person opened when the list is drawn again, and forgets it on another page", async () => {
  const names = () => [person("Anna"), person("Bruno"), person("Anna")];
  const first = await draw(PEOPLE, ...names());
  head(first.querySelectorAll("tbody tr")[2]!).click();
  page.replaceChildren();
  const again = await draw(PEOPLE, ...names());
  // The second Anna, not the first.
  expect([...again.querySelectorAll("tbody tr")].map((r) => r.matches(".open"))).toEqual([false, false, true]);
  expect(head(again.querySelectorAll("tbody tr")[2]!).getAttribute("aria-expanded")).toBe("true");
  // The same page for another period keeps them; another page, even one without lists, forgets them.
  const here = location.hash;
  await goTo(`${here}?days=7`);
  page.replaceChildren();
  expect((await draw(PEOPLE, ...names())).querySelectorAll(".open").length).toBe(1);
  await goTo("#/other");
  await goTo(here);
  page.replaceChildren();
  const back = await draw(PEOPLE, ...names());
  expect(back.querySelectorAll(".open").length).toBe(0);
});

it("gives the table back as its view drew it on a wider screen, and folds it again on a phone", async () => {
  await wide(1200);
  const table = await draw(PEOPLE, person(), person("Bruno", "Owner", badge("bad", "disabled")));
  const drawn = table.outerHTML;
  expect(drawn).not.toContain("row-head");
  await wide(390);
  expect(table.querySelectorAll("button.row-head").length).toBe(2);
  head(table.querySelector("tbody tr")!).click();
  await wide(1200);
  expect(table.outerHTML.replaceAll(' class=""', "")).toBe(drawn);
  // The views' own nodes, with their listeners, not copies.
  expect(table.querySelector("tbody strong")!.parentElement).toBe(table.querySelector("tbody td"));
  await wide(390);
  expect(table.querySelector("tbody tr")!.matches(".open")).toBe(true);
});

it("leaves comparisons, Conversations' rows and printed pages alone", async () => {
  for (const cls of ["stacked cmp", "stacked cv-list", ""]) page.append(ui.h("table", { class: cls }, ui.headRow(...PEOPLE), ui.h("tbody", {}, person())));
  await turn();
  expect(page.querySelectorAll(".row-head").length).toBe(0);
  expect(readFileSync(join(import.meta.dirname, "../static/admin/lib/foldRows.js"), "utf8")).toContain('"screen and (max-width:760px)"');
});

it("knows its columns by the names the views give them", () => {
  const dir = join(import.meta.dirname, "../static/admin");
  const source = readFileSync(join(dir, "lib/foldRows.js"), "utf8");
  const kinds = source.slice(source.indexOf("const columnKinds"), source.indexOf("});", source.indexOf("const columnKinds")));
  const names = [...new Set([...kinds.matchAll(/tx\("([^"]+)"\)/g)].map((m) => m[1]!))];
  expect(names.length).toBeGreaterThan(20);
  const views = ["views", "lib"].flatMap((d) => readdirSync(join(dir, d)).filter((f) => f.endsWith(".js") && f !== "foldRows.js").map((f) => readFileSync(join(dir, d, f), "utf8"))).join("\n");
  expect(names.filter((name) => !views.includes(`"${name}"`))).toEqual([]);
});

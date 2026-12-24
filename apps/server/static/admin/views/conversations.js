import { allowed } from "../lib/auth.js";
import { LANG, numberText, plural, tx } from "../lib/i18n.js";
import { address as addressOf, announce, api, ask, busy, confirmAction, deleteItem, errorText, fmtDate, fmtDateText, fmtDateTwoLines, fmtDuration, fmtElapsed, fmtNumber, fmtShortWhen, h, headRow, maskedText, menuButton, modal, notice, requestFile, rowMenu, safely, showError, ApiError, opener, srOnly } from "../lib/ui.js";
import { correctButton, csvFile, handedOver, offeredPerson } from "./answers.js";
import { saveFile } from "./evals.js";
import { holderName, isMine, noteCard, notesOf, readsNotes } from "./inboxNotes.js";
import { GUARDRAIL_LABELS } from "./insights.js";
import { sourcePagesDialog } from "./sourcePages.js";
import { channelTexts, deliveryLine, eventLine, personLabel, personText } from "./channels.js";
import { besideTitle, filterAddress, filterField, filterPanel, onTyped } from "../lib/filters.js";
import { fromText, siteDot, sourceSelects, sources, urlFilters } from "../lib/sites.js";
import { HAND_LOOK, handAt, keepCurrent } from "../lib/live.js";
import { answerNode, loadMarkdown } from "../lib/markdown.js";
import { shortNotice } from "../lib/readiness.js";

/** Visitor kinds and answer states as the API names them. */
const SUBJECT_KINDS = { user: tx("signed in"), anonymous: tx("anonymous") };
/** Who wrote a question, on any channel: a person on a channel by name or number, else signed in or anonymous (no id). */
export const asker = (c) => (c.channel ? personLabel(c.channel) : c.subjectKind === "user" ? tx("Signed-in person") : tx("Anonymous person"));
const MESSAGE_STATUS = { streaming: tx("in progress"), failed: tx("error"), cancelled: tx("stopped") };
/** An answer's (or a run's) state; one stopped by a pause of the widget (its run's code) says so, apart from one the visitor stopped. */
const answerState = (status, t) => (status === "cancelled" && t?.error?.code === "widget_paused" ? tx("stopped by the pause") : (MESSAGE_STATUS[status] ?? status));

/**
 * How the latest request for a person ended (1.0.47; closed by the team, with when and by whom, since 1.0.55), in words;
 * null otherwise. `when` writes the moment: the date and time in full, or shorter in a list.
 */
export const endedText = (c, when = fmtDate) =>
  c.handoffEnded === "resolved"
    ? c.handoffResolvedAt
      ? c.handoffResolvedBy
        ? tx("Resolved by {0}: {1}", c.handoffResolvedBy, when(c.handoffResolvedAt))
        : tx("Resolved: {0}", when(c.handoffResolvedAt))
      : tx("Resolved request")
    : (({ expired: tx("Nobody joined in time"), cancelled: tx("Cancelled by the person") })[c.handoffEnded] ?? null);
/** The badge of a request: done when resolved; plain when the visitor cancelled (their own choice); a warning otherwise. */
export const endedBadge = (c) => (c.handoffEnded === "resolved" ? "badge ok" : c.handoffEnded === "cancelled" ? "badge" : "badge warn");
/** A request's state in the list: how it ended, else who handles it, else that it waits for a person. */
const requestText = (c) =>
  endedText(c) ?? (c.mode === "human" ? (c.assignee?.name ? tx("Handled by {0}", c.assignee.name) : tx("Handled by someone on the team")) : tx("Handoff requested"));

/**
 * How long the visitor waited for the latest request that ended (1.0.47); null while waiting or when not known. While
 * somebody has it, after how long they took it: the visitor may be waiting again, and that is another wait (answerWait).
 */
export const waitedText = (c) => {
  if (typeof c.handoffWaitedSeconds !== "number") return null;
  const waited = c.handoffWaitedSeconds < 60 ? tx("less than a minute") : fmtElapsed(c.handoffWaitedSeconds * 1000);
  return c.mode === "human" ? tx("taken over after {0}", waited) : tx("waited {0}", waited);
};

/**
 * Since when a request has waited: while the visitor waits with a limit, since they asked (1.0.47, also when they asked
 * again after a hand-back); else since it is in the queue (the request, or the last hand-back: handed back, it waits for
 * the team, not the visitor).
 */
export const waitedSince = (c) => (!c.handoffEnded && c.handoffExpiresAt && c.handoffAskedAt) || c.waitingSince;

/** The wait of the latest request in words (1.0.47): how long so far and when it ends, else how it ended and how long it took. */
export function waitState(c) {
  if (c.waitingSince && c.mode !== "human") {
    const ends = c.handoffExpiresAt ? tx("ends at {0} if nobody joins", new Date(c.handoffExpiresAt).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" })) : null;
    return [tx("waiting for {0}", fmtElapsed(Date.now() - Date.parse(waitedSince(c)))), ends].filter(Boolean).join(" · ");
  }
  // Taken over (1.0.55): who handles it, then after how long.
  const by = c.mode === "human" ? (c.assignee?.name ? tx("handled by {0}", isMine(c) ? c.assignee.name : holderName(c)) : tx("handled by someone on the team")) : null;
  return [by, endedText(c), waitedText(c)].filter(Boolean).join(" · ");
}
/** The Inbox's view of an open request (waiting, or taken over and not ended); null for none or one that ended. */
const inboxTab = (c) => (c.waitingSince && c.mode !== "human" ? "waiting" : c.mode === "human" && !c.handoffEnded ? "active" : null);
/** Periods of the "Last activity" filter, in days (1 = since midnight). */
const PERIODS = () => [["", tx("Any time")], ["1", tx("Today")], ["7", tx("Last 7 days")], ["30", tx("Last 30 days")]];
const DAY = 86_400_000;

/** The wait before what is typed in the search is looked for: one, also across a list drawn again meanwhile. */
let typing;

export async function conversations(main) {
  // Read-only roles get no buttons that would be refused.
  const canDelete = allowed("conversations:delete");
  const table = h("tbody");
  const more = h("button", { class: "btn", type: "button", text: tx("Load more"), hidden: true });
  let cursor = null;
  /** Conversations in the list, each with its table row (a deleted one's row is no longer in the table). */
  let loaded = [];
  // What the page shows is asked for from here on.
  const from = Date.now();
  // Site, assistant and search (1.0.51) go to the server, in the URL, so a filtered list can be shared and reloaded;
  // the period filters what is loaded.
  const f = urlFilters();
  // The period is in the URL too (1.0.59), so another filter, which draws the page again, keeps it.
  const days = PERIODS().some(([v]) => v === f.params.get("days")) ? f.params.get("days") : "";
  const src = await sources();
  const address = (change) => filterAddress("conversations", { site: f.site, assistant: f.assistant, q: "", days: period.value }, { q: search.value.trim(), ...change });
  const go = (change) => {
    // What is typed goes with it.
    clearTimeout(typing);
    search.dataset.again = search.value;
    location.hash = address(change);
  };
  // The words searched are part of the address: who goes on typing does so in the page drawn with them (admin.js keepAgain).
  const search = h("input", { type: "search", value: f.q, placeholder: tx("Search titles and people"), "data-again": f.q || true });
  onTyped(search, {
    soon: () => {
      clearTimeout(typing);
      // Looked for already: Android's keyboard also ends a word it only took up again, when the search is left (Back).
      if (search.value === search.dataset.again) return;
      // Who went to another page meanwhile is not brought back; a list drawn again meanwhile still gets the words.
      typing = setTimeout(() => location.hash.startsWith("#/conversations") && go({}), 500);
    },
    now: () => go({}),
    stop: () => clearTimeout(typing),
  });
  // A period filters what is loaded: nothing is read again, so the address follows without a new page. Not while another
  // list is being read or words wait to be searched: then the page drawn next has them all.
  const choosePeriod = () => {
    const page = main.closest(".page");
    if (page.dataset.route !== location.hash || page.parentElement.querySelector(":scope>.pending") || search.value.trim() !== f.q) return go({ days: period.value });
    filtersControl.stays();
    history.replaceState(history.state, "", address({ days: period.value }));
    page.dataset.route = location.hash;
    filter();
  };
  const period = h(
    "select",
    { onchange: choosePeriod },
    PERIODS().map(([v, t]) => h("option", { value: v, text: t, selected: v === days })),
  );
  const status = h("span", { class: "small muted", "aria-live": "polite" });
  const emptyCell = h("td", { colspan: 5, class: "muted" });
  const empty = h("tr", {}, emptyCell);
  const filter = () => {
    const days = Number(period.value);
    const since = days === 1 ? new Date().setHours(0, 0, 0, 0) : days ? Date.now() - days * DAY : 0;
    // In the table, not «in the page»: the first rows are counted before the page is drawn.
    const rows = loaded.filter((x) => table.contains(x.row));
    let shown = 0;
    for (const { c, row } of rows) {
      row.hidden = !(!since || Date.parse(c.updatedAt) >= since);
      if (!row.hidden) shown++;
    }
    empty.hidden = shown > 0;
    emptyCell.textContent = rows.length || f.query ? tx("No conversation matches.") : tx("No conversations yet.");
    const text = !days
      ? ""
      : `${tx("Conversations shown: {0} of {1}", fmtNumber(shown), fmtNumber(rows.length))}${cursor ? ` ${tx("Use Load more to search older ones.")}` : ""}`;
    // Said again to a screen reader only when it changes.
    if (status.textContent !== text) status.textContent = text;
  };
  /** A deleted row left: when it was the last of those loaded and there are more, these are read at once. */
  const afterDelete = async () => {
    if (!cursor || loaded.some((x) => table.contains(x.row))) return filter();
    more.hidden = true;
    await load().finally(() => (more.hidden = !cursor));
  };
  const row = (x, c = x.c) =>
    h(
      "tr",
      {
        // The whole row opens the conversation, as its highlight on hover says (its title is the button for the keyboard);
        // a click on a button or a menu in it does what that one does.
        onclick: (e) => {
          if (e.target.closest("button, a, input, select, textarea, [popover], [role=menu]") || getSelection()?.toString()) return;
          transcript(x.c);
        },
      },
      h(
        "td",
        { "data-label": tx("Conversation") },
        // The request's state stands on the title's first line, or under a title that takes the whole width.
        h(
          "div",
          { class: "cv-title" },
          h("button", { class: "btn cell-btn", type: "button", title: c.title ? maskedText(c.title).slice(0, 500) : undefined, onclick: () => transcript(x.c) }, h("span", { class: "clamp", dir: "auto", text: c.title ? maskedText(c.title) : tx("(untitled)") })),
          c.requestNumber ? [" ", h("span", { class: "cv-no small muted", text: numberText(c.requestNumber) })] : null,
          c.handoffRequestedAt ? [" ", h("span", { class: endedText(c) || c.mode !== "human" ? endedBadge(c) : "badge", text: requestText(c) })] : null,
        ),
        // A person on a channel by name and number (to those who may reply), not by the conversation's inner id.
        c.channel
          ? h("div", { class: "small muted ellipsis", dir: "auto", text: personText(c.channel) })
          : h("div", { class: "small muted ellipsis cv-who", title: c.subjectId, dir: "ltr" }, SUBJECT_KINDS[c.subjectKind] ?? c.subjectKind, h("span", { class: "cv-id" }, " · ", h("span", { class: "mono", text: c.subjectId }))),
      ),
      // The channel's name in two lines at most, whole on hover (a narrow column would stack it word by word).
      h("td", { "data-label": tx("Channel") }, fromText(src, c) ? channelLine(c.widgetId, fromText(src, c)) : null),
      // The count alone under its column's name; in a phone's one line under the title, with its word.
      h("td", { "data-label": tx("Messages") }, h("span", { class: "cv-count", text: fmtNumber(c.messageCount) }), h("span", { class: "cv-count-words", text: plural(c.messageCount, tx("{0} message", fmtNumber(c.messageCount)), tx("{0} messages", fmtNumber(c.messageCount))) })),
      // The date may leave its time to the next line, only in a narrow card (look.css).
      h("td", { class: "small", "data-label": tx("Last activity") }, h("span", { class: "cv-when", text: fmtDateTwoLines(c.updatedAt) }), h("span", { class: "cv-when-short", text: fmtShortWhen(c.updatedAt) })),
      h(
        "td",
        { class: "row" },
        // Delete behind «⋯», asking first; once the row is gone the focus goes to the next one (else the previous, else the first, else the search).
        canDelete
          ? rowMenu(tx("More actions for {0}", c.title ? maskedText(c.title).slice(0, 80) : tx("(untitled)")), [
              {
                glyph: "trash",
                label: tx("Delete"),
                danger: true,
                run: (more) => {
                  const tr = more.closest("tr");
                  return busy(more, async () => {
                    if (!(await confirmAction(ask(tx("Delete the conversation \"{0}\"? Its messages and files are deleted permanently."), c.title ? shortNotice(maskedText(c.title)) : tx("(untitled)")), tx("Delete")))) return;
                    try {
                      await deleteItem(`/conversations/${c.id}`);
                      deleted.add(c.id);
                      const next = [tr.nextElementSibling, tr.previousElementSibling].find((x) => x && !x.hidden && x.querySelector(".cell-btn"));
                      tr.remove();
                      await afterDelete();
                      (next?.querySelector(".cell-btn") ?? table.querySelector("tr:not([hidden]) .cell-btn") ?? search).focus();
                    } catch (err) {
                      showError(errorText(err));
                    }
                  });
                },
              },
            ])
          : null,
      ),
    );
  const readPage = (after, background = null, limit = 50) => api("GET", `/conversations?limit=${limit}${f.query ? `&${f.query}` : ""}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`, undefined, { background });
  /** A conversation with its row. */
  const entry = (c) => {
    const x = { c };
    x.row = row(x);
    return x;
  };
  const load = async () => {
    let added = 0;
    // Past the ones already here: one that changed since goes to the top, and the next ones are asked for from there.
    for (let i = 0; i < 5 && !added; i++) {
      const after = cursor;
      const page = await readPage(after);
      // The list started again meanwhile (comeIn): from its end, then.
      if (cursor !== after) continue;
      if (!after) top = page.items[0] ?? null;
      for (const c of page.items) {
        if (deleted.has(c.id) || loaded.some((x) => x.c.id === c.id)) continue;
        const x = entry(c);
        loaded.push(x);
        table.append(x.row);
        added++;
      }
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    more.hidden = !cursor;
    filter();
  };
  /** The newest one when the list was last put in place: the list is whole from it down. Null: there was none. */
  let top = null;
  /** Deleted here: a list asked for before does not bring them back. */
  const deleted = new Set();
  more.onclick = safely(load);

  // ---- the list keeps up by itself (1.0.58, lib/live.js)
  /** The first page as last read, with what is not in the list yet or stands elsewhere in it. `meets`: nothing is missing between it and the list. */
  let latest = null;
  /** Whether a first page reaches down to where the list is whole. One of the list on it says nothing: it may have changed since. */
  const meets = ({ items, nextCursor }) => !nextCursor || (!!top && (Date.parse(items.at(-1).updatedAt) < Date.parse(top.updatedAt) || items.some((c) => c.id === top.id && c.updatedAt === top.updatedAt)));
  const newPill = h("button", { class: "btn cv-new", type: "button", hidden: true, onclick: () => comeIn(true) });
  /** Those of the first page not in the list (not one as old as its last, in the place of one deleted). */
  const newOnes = () => {
    const last = Math.min(...loaded.map((x) => Date.parse(x.c.updatedAt)));
    return latest.items.filter((c) => !deleted.has(c.id) && !loaded.some((x) => x.c.id === c.id) && (last === Infinity || Date.parse(c.updatedAt) > last));
  };
  /** Those as recent as the first page and not on it: deleted, or no longer one the filters show. */
  const goneOnes = () => {
    const ids = new Set(latest.items.map((c) => c.id));
    const since = latest.nextCursor ? Date.parse(latest.items.at(-1).updatedAt) : -Infinity;
    return loaded.filter((x) => table.contains(x.row) && !ids.has(x.c.id) && Date.parse(x.c.updatedAt) > since);
  };
  let looking = null;
  /** Someone is at a row: the rows stay where they are. At the top of the list, with nobody at one, they may move. */
  const atRows = () => {
    const chosen = getSelection();
    return (
      !!document.querySelector("dialog[open]") ||
      table.getBoundingClientRect().top < 0 ||
      handAt(table) ||
      (!!chosen && !chosen.isCollapsed && table.contains(chosen.anchorNode)) ||
      !!table.querySelector('[aria-expanded="true"]')
    );
  };
  /** What changed in a conversation already in the list, in its row and in its place; the focus stays. */
  const update = (x, c) => {
    if (JSON.stringify(x.c) === JSON.stringify(c)) return;
    const titled = x.c.title !== c.title;
    x.c = c;
    const next = row(x);
    [...x.row.cells].forEach((cell, i) => {
      // The row's own menu is the same, unless its name changed.
      if (cell.isEqualNode(next.cells[i]) || (cell.matches(".row") && (!titled || cell.contains(document.activeElement)))) return;
      const focused = cell.contains(document.activeElement);
      cell.replaceChildren(...next.cells[i].childNodes);
      if (focused) cell.querySelector("button")?.focus({ preventScroll: true });
    });
  };
  /** The latest first page takes its place at the top; until it may (atRows), a button says how many are new. `asked`: pressed. */
  const comeIn = (asked) => {
    clearTimeout(looking);
    if (!latest || !table.isConnected) return;
    const fresh = newOnes();
    const lost = goneOnes();
    for (const x of loaded) {
      x.row.classList.toggle("is-gone", lost.includes(x));
      if (lost.includes(x)) x.row.title = tx("No longer in this list");
      else x.row.removeAttribute("title");
    }
    if (asked !== true && atRows()) {
      const n = fresh.length;
      const said = `${fmtNumber(n)}${latest.meets ? "" : "+"}`;
      if (n && newPill.hidden) announce(plural(n, tx("{0} new conversation in this list.", said), tx("{0} new conversations in this list.", said)));
      newPill.hidden = !n;
      // Under the page's own heading, which stays at the top while one scrolls (not on a phone).
      const head = main.closest(".page")?.querySelector(".page-head");
      newPill.parentElement.style.setProperty("--head-h", head && getComputedStyle(head).position === "sticky" ? `${head.offsetHeight}px` : "0px");
      if (n) newPill.textContent = plural(n, tx("{0} new conversation ↑", said), tx("{0} new conversations ↑", said));
      // As soon as nobody is at a row any more.
      looking = setTimeout(comeIn, HAND_LOOK);
      return;
    }
    const here = new Map(loaded.filter((x) => table.contains(x.row)).map((x) => [x.c.id, x]));
    const first = latest.items.filter((c) => !deleted.has(c.id)).map((c) => here.get(c.id) ?? entry(c));
    for (const x of lost) x.row.remove();
    // The others after them; not when some between were never read: the list starts again from here, and «Load more» goes on.
    const others = [...here.values()].filter((x) => !first.includes(x) && table.contains(x.row));
    if (!latest.meets) for (const x of others) x.row.remove();
    loaded = latest.meets ? [...first, ...others] : first;
    let at = table.firstElementChild;
    for (const { row: tr } of loaded) {
      if (tr === at) at = at.nextElementSibling;
      else table.insertBefore(tr, at);
    }
    // The older ones go on from the end of what was read: from the first page's when nothing older than it is here. A cursor
    // is a place in the list, so it holds also when the row it came with is gone or has moved.
    if (!latest.meets || !others.length) cursor = latest.nextCursor;
    top = latest.items[0] ?? null;
    more.hidden = !cursor;
    latest = null;
    newPill.hidden = true;
    showTools();
    filter();
    const rows = first.filter((x) => fresh.includes(x.c)).map((x) => x.row);
    for (const tr of rows) {
      tr.classList.add("cv-fresh");
      tr.addEventListener("animationend", () => tr.classList.remove("cv-fresh"), { once: true });
    }
    if (asked !== true) return;
    scrollTo({ top: 0 });
    (rows[0]?.querySelector(".cell-btn") ?? search).focus({ preventScroll: true });
  };
  const readAgain = async ({ current, signal }) => {
    let page = await readPage(null, { signal });
    // More came than a page holds, as in a tab nobody saw for hours: once more, for up to 200 of them.
    if (!meets(page)) {
      const { items, nextCursor } = await readPage(page.nextCursor, { signal }, 200);
      const ids = new Set(page.items.map((c) => c.id));
      page = { items: [...page.items, ...items.filter((c) => !ids.has(c.id))], nextCursor };
    }
    if (!current()) return false;
    latest = { ...page, meets: meets(page) };
    for (const x of loaded) {
      const c = page.items.find((y) => y.id === x.c.id);
      if (c) update(x, c);
    }
    comeIn();
    filter();
  };
  const exportBusy = (fn) => (e) => busy(e.currentTarget, () => fn().catch((err) => showError(err.status !== undefined ? errorText(err) : err.message)));
  const exportNdjson = () => download("/conversations/export?days=30", "conversations.ndjson");
  // On a phone (admin.css), as in the Inbox: the search and «Filters» beside it, with the channel, the assistant and the
  // period inside, and at the end of the title's line one «Export» with the formats inside; the list starts on the first
  // screen. Wider screens keep everything on the toolbar's row.
  const filtersBox = h(
    "div",
    { class: "filter-panel cv-filters" },
    ...sourceSelects(src, f, go, { channels: true }),
    filterField(tx("Last activity"), period),
    // Always there, unseen while nothing is on (admin.css .cv-clear): a mark on a wide screen, words in the phone's panel.
    h(
      "button",
      { class: `btn ghost cv-clear${f.query || days ? "" : " idle"}`, type: "button", title: tx("Clear filters"), onclick: () => ((search.value = ""), filtersControl.cleared(), go({ site: "", assistant: "", days: "" })) },
      h("span", { class: "cv-clear-x", "aria-hidden": "true", text: "×" }),
      h("span", { class: "cv-clear-text", text: tx("Clear filters") }),
    ),
  );
  const filtersOn = () => [f.site, f.assistant, period.value].filter(Boolean).length;
  const filtersControl = filterPanel(filtersBox, { page: "conversations", count: filtersOn() });
  period.addEventListener("change", () => {
    filtersControl.setCount(filtersOn());
    filtersBox.querySelector(".cv-clear").classList.toggle("idle", !(f.query || period.value));
  });
  const canExport = allowed("conversations:export");
  // «Export», as in Overview: a button at the end of the filters' row, on a phone an icon beside the title. Its menu names
  // the formats and says which days.
  const exportMenu = (look = {}) =>
    menuButton(
      tx("Export the last 30 days:").replace(/:$/, ""),
      [
        { label: "CSV", run: (b) => exportBusy(exportCsv)({ currentTarget: b }) },
        { label: `NDJSON · ${tx("for developers and data requests")}`, run: (b) => exportBusy(exportNdjson)({ currentTarget: b }) },
      ],
      { text: tx("Export"), head: tx("Export the last 30 days:"), ...look },
    );
  // The first rows before the page is drawn, as on every page: drawn empty first, its list moved when they came.
  await load();
  const toolbar = h(
    "div",
    { class: "row toolbar filters cv-toolbar none", style: "margin-bottom:12px" },
    filterField(tx("Search titles and people"), search, { short: true }),
    filtersControl.button,
    filtersBox,
    canExport
      ? [
          h("span", { class: "cv-gap", style: "flex:1" }),
          h("span", { class: "cv-export" }, exportMenu()),
        ]
      : null,
  );
  // With no conversation at all a phone shows no search, filters or export (look.css): decided with the answer in hand, and
  // again when the first one comes in by itself (comeIn). Once there, they stay.
  const showTools = () => {
    if (!toolbar.classList.contains("none") || (!loaded.length && !f.query && !period.value)) return;
    toolbar.classList.remove("none");
    if (!canExport) return;
    besideTitle(main, exportMenu({ glyph: "download" }));
  };
  main.append(
    toolbar,
    h("div", { class: "cv-new-at" }, newPill),
    h(
      "div",
      { class: "card" },
      h("table", { class: "stacked fit cv-list", "data-wrap": "2" }, headRow([tx("Conversation"), tx("Channel"), tx("Messages"), tx("Last activity"), ""]), table, h("tbody", {}, empty)),
      // How many of the loaded ones the period shows, beside the button that loads more: over the list it pushed it down.
      h("div", { class: "cv-foot" }, more, status),
    ),
  );
  showTools();
  filtersControl.listen();
  // The requests' changes come by the stream, a conversation with the assistant alone with the slow check: often enough.
  keepCurrent(table, readAgain, { from, every: () => [30_000, 30_000], messages: () => true });
}

async function transcript(c) {
  const body = h("div", {}, h("p", { class: "muted", text: tx("Loading…") }));
  modal(c.title ? maskedText(c.title) : tx("Conversation"), body, { wide: true });
  try {
    // On a channel (1.0.52), what became of each text sent: a reply withdrawn or not delivered does not read as sent.
    const [page, traces, chan, beside] = await Promise.all([api("GET", `/conversations/${c.id}/messages?limit=200`), runTraces(c.id, true), c.channel ? channelTexts(c.id) : null, readsNotes() ? notesOf(c.id) : null, loadMarkdown()]);
    const stopped = !!chan?.thread?.optedOutAt;
    const wait = waitState(c);
    const message = (m, i) => {
      // An answer's trace; on a visitor's message, its question's when that ended without an answer.
      const t = traces.get(m.id);
      const state = m.status !== "complete" ? m.status : m.role === "user" && t ? t.status : null;
      // A withdrawn reply was never sent: its text is muted.
      const texts = m.role !== "user" ? chan?.byMessage.get(m.id) : null;
      // Together, so that they go to the next line together.
      const acts = [traceButton(t), correctButton(page.items, i, c.assistantId, t, page.corrections)].filter(Boolean);
      return h(
        "div",
        { class: texts?.length && texts.every((o) => o.state === "cancelled") ? "msg withdrawn" : "msg" },
        h(
          "div",
          { class: "who" },
          m.role === "user" ? asker(c) : m.author ? m.author.name : tx("Assistant"),
          m.feedback ? [" ", h("span", { class: `badge ${m.feedback === "up" ? "ok" : "bad"}`, text: m.feedback === "up" ? tx("helpful") : tx("not helpful") })] : null,
          state ? [" ", h("span", { class: "badge warn", text: answerState(state, t) })] : null,
          acts.length ? h("span", { class: "msg-acts" }, acts) : null,
        ),
        messageBody(m, t),
        attachmentThumbs(c.id, m),
        m.citations.length ? h("div", { class: "small muted", text: tx("Sources: {0}", m.citations.map((x) => `[${x.index}] ${x.title}`).join(" · ")) }) : null,
        m.role !== "user" && chan?.byMessage.has(m.id) ? deliveryLine(chan.byMessage.get(m.id), { stopped, sent: true }) : null,
      );
    };
    // The lines the channel sent by itself (who joined, handed back, closed), in their place among the messages.
    const lines = (chan?.lines ?? []).filter((x) => !page.items.length || x[0].createdAt >= page.items[0].createdAt);
    // In the order they were sent among the replies (who joined goes before the reply it was queued with), by time otherwise.
    const linesBefore = (m) => {
      const out = [];
      const before = (o) => (m === null ? true : chan.order.has(m.id) ? chan.order.get(o.id) < chan.order.get(m.id) : o.createdAt < m.createdAt);
      while (lines.length && before(lines[0][0])) out.push(eventLine(lines.shift(), "msg-event", { stopped }));
      return out;
    };
    // What colleagues wrote to each other beside it, by time among the messages.
    const notes = [...(beside ?? [])];
    const notesBefore = (m) => {
      const out = [];
      while (notes.length && (m === null || notes[0].createdAt < m.createdAt)) {
        const card = noteCard(c.id, notes.shift(), () => card.remove());
        out.push(card);
      }
      return out;
    };
    // Who asked and an open request for a person come first, also in a conversation without messages (a person asked
    // for at once).
    body.replaceChildren(
      // Who asked: a person on a channel by name; else signed in or anonymous with the inner id, which the list on a phone leaves out.
      c.channel
        ? h("p", { class: "small muted", dir: "auto", text: personText(c.channel) })
        : h("p", { class: "small muted", dir: "ltr" }, `${SUBJECT_KINDS[c.subjectKind] ?? c.subjectKind} · `, h("span", { class: "mono", text: c.subjectId })),
      wait
        ? h(
            "p",
            { class: "small muted cv-request" },
            h("span", { text: `${c.requestNumber ? `${numberText(c.requestNumber)} · ` : ""}${tx("Request for a person")}: ${wait}` }),
            // An open request is handled in the Inbox: one step there, on this request.
            inboxTab(c) ? h("a", { href: `#/inbox?${new URLSearchParams({ tab: inboxTab(c), c: c.id })}`, text: tx("Open in the Inbox") }) : null,
          )
        : "",
      ...(page.items.length ? page.items.flatMap((m, i) => [...linesBefore(m), ...notesBefore(m), message(m, i)]) : [h("p", { class: "muted", text: tx("This conversation has no messages.") })]),
      ...linesBefore(null),
      ...notesBefore(null),
    );
  } catch (err) {
    body.replaceChildren(notice(errorText(err), true));
  }
}

/**
 * A message's text. An answer without text whose run handed the conversation to a person (the person saw only the
 * handoff message) says so, instead of an empty bubble; an offer of a person (1.0.47) says what the person was asked,
 * after the assistant's words if it wrote any.
 */
export function messageBody(m, trace) {
  if (handedOver(m, trace)) return h("div", { class: "body muted", text: tx("Handed off to a person.") });
  if (offeredPerson(m)) {
    const asked = h("div", { class: "muted", text: tx("Asked the person whether they want to talk to someone on the team.") });
    return h("div", { class: "body", dir: "auto" }, m.content.trim() ? answerNode(maskedText(m.content)) : null, asked);
  }
  // What the person wrote stays as typed; an answer (the assistant's or someone's from the team) reads as in the chat.
  return m.role === "user" ? h("div", { class: "body", dir: "auto", text: maskedText(m.content) }) : answerNode(maskedText(m.content));
}

/** The extensions each stored type may keep (attachments/names.ts); the first is the one a name gets otherwise. */
const FILE_EXTENSIONS = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg", "jpe", "jfif"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "text/markdown": ["md", "markdown"],
  "text/csv": ["csv"],
  "text/plain": ["txt", "text", "log", "tsv", "json", "yaml", "yml", "rst", "adoc"],
};

/**
 * A visitor's file name as shown and saved here, as the server serves it (1.0.50): no control characters or marks that
 * reverse the text ("Fattura_<U+202E>fdp.exe" would show as "Fattura_exe.pdf"), and the extension of the stored type,
 * so the copy saved opens as what the server checked.
 */
export function attachmentName(a) {
  // eslint-disable-next-line no-control-regex
  const n = String(a.name ?? "").replace(/[\\/]+/g, "_").replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().replace(/[.\s]+$/, "");
  const allowed = FILE_EXTENSIONS[a.mediaType];
  if (!n || !allowed) return n;
  const ext = /\.([^.]*)$/.exec(n);
  if (ext && allowed.includes(ext[1].toLowerCase())) return n;
  const base = ext && /^[a-z0-9]{1,10}$/i.test(ext[1]) && /[a-z]/i.test(ext[1]) ? n.slice(0, ext.index) : n;
  return `${base || "file"}.${allowed[0]}`;
}

/** Images and files a visitor attached, fetched with the admin key (an <img src> or a plain link cannot send it). */
export function attachmentThumbs(conversationId, m) {
  if (!m.attachments?.length) return null;
  const row = h("div", { class: "thumbs" });
  const fetchBlob = (a, asked) =>
    requestFile(`/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(a.id)}`, (r) => r.blob(), asked)
      .then(({ res, data }) => (res?.ok && data ? data : Promise.reject(new Error(`HTTP ${res?.status ?? 0}`))));
  for (const raw of m.attachments) {
    const a = { ...raw, name: attachmentName(raw) };
    if (!a.mediaType.startsWith("image/")) {
      // A file: its name and size; clicking downloads it.
      const btn = h("button", { class: "thumb-file", type: "button", title: tx("Download {0}", a.name || "file") }, h("b", { text: a.name || tx("File") }), h("span", { class: "small muted", text: ` ${Math.max(1, Math.round(a.size / 1024))} KB` }));
      btn.onclick = () =>
        fetchBlob(a, true)
          .then((b) => {
            const url = URL.createObjectURL(b);
            const link = h("a", { href: url, download: a.name || attachmentName({ name: "file", mediaType: a.mediaType }) });
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
          })
          // Signed out: the console asks to sign in again, and the file stays to click.
          .catch((err) => err.code !== "session_ended" && btn.replaceChildren(h("span", { class: "small muted", text: tx("file unavailable") })));
      row.append(btn);
      continue;
    }
    const img = h("img", { alt: a.name || tx("Attached image"), title: a.name || "" });
    const btn = h("button", { class: "thumb", type: "button", "aria-label": tx("Open {0}", a.name || "image") }, img);
    row.append(btn);
    fetchBlob(a)
      .then((b) => {
        const url = URL.createObjectURL(b);
        img.src = url;
        btn.onclick = () => modal(a.name || tx("Attached image"), h("img", { class: "picture-view", src: url, alt: a.name || tx("Attached image") }), { wide: true });
      })
      .catch(() => btn.replaceChildren(h("span", { class: "small muted", text: tx("image unavailable") })));
  }
  return row;
}

/**
 * Traces of a conversation's answers, by answer message id. With `questions`, also each run that ended without an answer
 * (stopped, by a pause or the visitor, or failed before one began, e.g. while it waited for a place), by its question's id.
 */
export async function runTraces(conversationId, questions = false) {
  const r = await api("GET", `/conversations/${conversationId}/runs`).catch(() => ({ items: [] }));
  const unanswered = (t) => questions && !t.answerMessageId && (t.status === "cancelled" || t.status === "failed");
  return new Map(r.items.filter((t) => t.answerMessageId || unanswered(t)).map((t) => [t.answerMessageId ?? t.questionMessageId, t]));
}

export function traceButton(t) {
  return t ? h("button", { class: "btn small", type: "button", text: tx("Details"), onclick: () => traceDialog(t) }) : null;
}

const ms = (n) => (n === null || n === undefined ? "—" : fmtDuration(n));

/**
 * The model that answered, as the server names it: its name with its service and connection below, the quotes-only
 * mode by its meaning, one no longer configured as such with its id below; none where no model answered.
 */
function modelValue(t) {
  if (!t.deploymentId) return ["—"];
  const m = t.model ?? { name: t.deploymentId, provider: null, connection: null, kind: "other" };
  if (m.kind === "extractive") return [tx("Quotes only")];
  if (m.kind === "other") return [tx("No longer configured"), h("div", { class: "small muted mono", dir: "ltr", text: t.deploymentId })];
  const where = [m.provider, m.connection].filter(Boolean).join(" · ");
  return [m.name, where ? h("div", { class: "small muted", dir: "auto", text: where }) : null];
}

/**
 * Beside a passage an answer used: «Read the text» of its document as the assistant has it, in the window of its source.
 * The server names the source only to who may read it there, and decides again when the text is asked for.
 */
function passageText(x, t) {
  if (x.sourceId === undefined) return null;
  const words = (text) => h("div", { class: "muted passage-text", tabindex: "-1", text });
  if (x.sourceId === null) return words(tx("This document is no longer in the knowledge: it was deleted or replaced since."));
  const button = h("button", { class: "btn small", type: "button" }, tx("Read the text"), srOnly(` «${x.title}»`));
  const place = h("div", { class: "passage-text" }, button);
  button.onclick = opener(async (_, signal) => {
    const path = `/sources/${x.sourceId}`;
    try {
      const [source, text] = await Promise.all([api("GET", path), api("GET", `${path}/documents/${x.documentId}`)]);
      if (!signal.aborted) await sourcePagesDialog(source, { text, answeredAt: t.createdAt });
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
      const gone = words(tx("This document was deleted meanwhile, or is no longer for you to read."));
      place.replaceWith(gone);
      gone.focus();
    }
  });
  return place;
}

/** What an answer was given: first the pages it cites, under their numbers in it, then what the search only found, said to be so. */
function passagesUsed(t) {
  const row = (x) => h("li", { value: x.cited }, h("strong", { text: x.title }), x.url ? h("div", {}, h("a", { href: x.url, target: "_blank", rel: "noopener" }, addressOf(x.url))) : "", h("div", { class: "muted", text: x.snippet }), passageText(x, t));
  const [cited, found] = [t.sources.filter((x) => x.cited), t.sources.filter((x) => !x.cited)];
  const part = (title, list, tag) => (list.length ? [title ? h("h4", { class: "passages", text: title }) : null, h(tag, { class: "small passage-list" }, list.map(row))] : []);
  // Without an answer there is nothing to cite them in: the list alone.
  return [...part(tx("Cited in the answer"), cited, "ol"), ...(t.answerMessageId ? part(tx("Found by the search, not cited in the answer"), found, "ul") : part(null, found, "ol"))];
}

/** How one answer was produced: first its sources, then the tools, the timings and the model, and the event timeline. */
function traceDialog(t) {
  // Values start under their labels, so they line up when one card holds more (a second line, a detail).
  const stat = (k, [v, detail] = [], title = undefined) =>
    h("div", { class: "card stat kpi", title }, h("div", {}, h("div", { class: "v", style: "font-size:1.125rem", text: v }), detail), h("div", { class: "k", text: k }));
  const section = (title, content) => h("div", { class: "trace-part" }, h("h3", { text: title }), content);
  modal(
    tx("Answer details"),
    // An address or the run's code longer than a phone's line goes on to the next one.
    h(
      "div",
      { style: "overflow-wrap:break-word" },
      // A pause is an administrator's act, not an error; nor is a stop (the visitor's, or a person on the team taking over).
      t.error?.code === "widget_paused"
        ? notice(tx("Stopped because the widget was paused: after the pause no AI model was asked and no tool was run."))
        : t.status === "cancelled" && (!t.error || t.error.code === "cancelled")
          ? notice(tx("Stopped by the person, or because someone on the team took over the conversation."))
          : t.error
            ? notice(`${t.error.code}: ${t.error.message ?? ""}`, true)
            : "",
      t.guardrail ? notice(tx("Stopped by a guardrail: {0}{1}", GUARDRAIL_LABELS[t.guardrail.kind] ?? t.guardrail.kind, t.guardrail.detail ? ` (${t.guardrail.detail})` : "")) : "",
      t.handoff ? notice(tx("Handed off to a person.")) : "",
      // While nobody from the team could answer (1.0.54), the card asked nothing: it said so and offered to leave the request.
      t.handoffProposed
        ? notice(
            t.handoffAway
              ? tx("Told the person that nobody from the team was available and offered to leave the request: nothing reached the team unless they left it.")
              : tx("Asked the person whether they want to talk to someone on the team: nothing reached the team before their Yes."),
          )
        : "",
      section(
        tx("Sources"),
        h(
          "div",
          {},
          t.retrievalQuery ? h("p", { class: "small muted" }, tx("Searched for "), h("code", { text: t.retrievalQuery })) : "",
          ...(t.sources.length ? passagesUsed(t) : [h("p", { class: "muted small", text: tx("No passages were given to the model.") })]),
        ),
      ),
      section(
        tx("Tools"),
        t.tools.length
          ? h(
              "table",
              { class: "stacked" },
              h("thead", {}, h("tr", {}, [tx("Tool"), tx("Kind"), tx("Started"), tx("Took"), tx("Result")].map((x) => h("th", { text: x })))),
              h(
                "tbody",
                {},
                t.tools.map((x) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, x.title ?? x.name, h("div", { class: "muted small mono", text: x.name })),
                    h("td", { class: "small", "data-label": tx("Kind"), text: { server: tx("ran on the server"), confirmation: tx("asked the person"), client: tx("ran in the page") }[x.kind] }),
                    h("td", { class: "small", "data-label": tx("Started"), text: `+${ms(x.startedMs)}` }),
                    h("td", { class: "small", "data-label": tx("Took"), text: ms(x.durationMs) }),
                    h("td", { "data-label": tx("Result") }, x.isError === null ? h("span", { class: "badge warn", text: tx("no result") }) : x.outcome === "unknown" ? [h("span", { class: "badge", text: tx("outcome not known") }), h("div", { class: "muted small", text: tx("It may have been done: check in the other system before repeating it.") })] : h("span", { class: `badge ${x.isError ? "bad" : "ok"}`, text: x.isError ? tx("failed") : tx("ok") })),
                  ),
                ),
              ),
            )
          : h("p", { class: "muted small", text: tx("No tools were called.") }),
      ),
      section(
        tx("Time and model"),
        h(
          "div",
          { class: "grid" },
          stat(tx("Total time"), [ms(t.durationMs)]),
          stat(tx("First word"), [ms(t.firstTokenMs)]),
          stat(tx("Tokens in / out"), [`${fmtNumber(t.usage.inputTokens)} / ${fmtNumber(t.usage.outputTokens)}`]),
          // The alias and the deployment's id, for whoever needs them.
          stat(tx("Model"), modelValue(t), t.deploymentId ? `${t.modelAlias} → ${t.deploymentId}` : t.modelAlias),
          stat(tx("Assistant version"), [`v${t.assistantVersion}`]),
        ),
      ),
      section(
        tx("Timeline"),
        h(
          "table",
          { class: "small" },
          h("tbody", {}, t.timeline.map((e) => h("tr", {}, h("td", { class: "mono", style: "width:90px", text: `+${ms(e.atMs)}` }), h("td", { class: "mono", text: e.type })))),
        ),
      ),
      h("p", { class: "muted small", text: tx("{0} text chunks streamed · run {1}", fmtNumber(t.deltaCount), t.runId) }),
    ),
    { wide: true },
  ).classList.add("dlg-alone");
}

/** An export from the server, read with `read`; a failure is thrown with a message for the person. */
async function fetchExport(path, read) {
  const { res, data } = await requestFile(path, read, true);
  if (res && !res.ok) throw new Error(tx("Export failed (HTTP {0})", res.status));
  // No answer, or one that broke off.
  if (data === null) throw new Error(tx("The server cannot be reached. Check the connection and try again."));
  return data;
}

async function download(path, filename) {
  const blob = await fetchExport(path, (r) => r.blob());
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** The last 30 days as a spreadsheet: one row per message, masked personal data in words. */
async function exportCsv() {
  const text = await fetchExport("/conversations/export?days=30", (r) => r.text());
  // The columns and values of 1.0.53: files read by other programs depend on them (the page's own words may change; a
  // rename here comes as a new column, the old one kept for a release).
  const rows = [[tx("Conversation"), tx("Visitor"), tx("When"), tx("Written by"), tx("Message"), tx("Rating"), tx("Comment")]];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const c = JSON.parse(line);
    const title = c.title ? maskedText(c.title) : tx("(untitled)");
    for (const m of c.messages ?? []) {
      const rating = m.feedback === "up" ? tx("helpful") : m.feedback === "down" ? tx("not helpful") : "";
      // A person of the team by name (as in the conversation), the assistant otherwise.
      const by = m.role === "user" ? tx("Visitor") : m.author?.name ? tx("{0} (team)", m.author.name) : tx("Assistant");
      rows.push([title, c.subjectId, fmtDateText(m.createdAt), by, maskedText(m.content), rating, m.feedbackComment ?? ""]);
    }
  }
  // The day where the reader is, as the times in the file.
  saveFile(`conversations-${new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())}.csv`, csvFile(rows), "text/csv;charset=utf-8");
}

/**
 * A conversation's channel: its dot, then its name on up to two lines. The dot runs in the text, so it sits at the first
 * line when the name wraps (as in the Inbox), not halfway down the two.
 */
function channelLine(widgetId, text) {
  const dot = siteDot(widgetId);
  Object.assign(dot.style, { display: "inline-block", marginInlineEnd: "6px", verticalAlign: ".05em" });
  return h("span", { class: "small clamp", style: "-webkit-line-clamp:2;min-width:0;overflow-wrap:anywhere", dir: "auto", title: text }, dot, text);
}

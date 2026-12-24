import { allowed } from "../lib/auth.js";
import { exampleMark } from "../lib/example.js";
import { plural, tx } from "../lib/i18n.js";
import { accessLabel, address, announce, api, asMessage, busy, busySubmit, confirmAction, csv, deleteItem, errorNotice, errorText, fmtBytes, fmtDate, fmtNumber, guardUnsaved, h, headRow, markField, modal, notice, opener, parseJson, present, readItem, rowMenu, safely, savedMeanwhile, technicalDetails, accessChooser, helpLine, formActions, ask, rowAction, shortWhen, srOnly, whenShown, writtenAs } from "../lib/ui.js";
import { onThisPage } from "../lib/foldRows.js";
import { titleActions } from "../lib/filters.js";
import { cardColumns } from "../lib/columns.js";
import { advanced, field, narrow, row, saveBar, setHint } from "../lib/form.js";
import { clock, dropToast, toast, toastText } from "../lib/saving.js";
import { refreshLater, route } from "../lib/nav.js";
import { sentences } from "../lib/readiness.js";
import { installation, questionLanguages } from "../lib/languages.js";
import { answersDialog } from "./answers.js";
import { sourcePagesDialog } from "./sourcePages.js";
import { assistantPicker, assistantsToAsk, givenToast, giveSource, unusedSource, usedBy } from "./sourceUse.js";
import { siteCheck } from "./siteCheck.js";
import { allowReader, problemText, syncProblem } from "./syncProblem.js";
import { outboundProblem } from "./webhooks.js";

/** The source just added: its row is brought in sight, once. */
let added = null;
/** The message shown that a source is being read (`id`, `text`), and whether the list has shown it being read since. */
let readSaid = null;
const beingRead = (s) => s.status === "queued" || s.status === "running";
function sayReading(id, text, options) {
  toast(text, options);
  readSaid = { id, text: toastText(), seen: false };
}
/** Once that read has ended the message is over, also under a pointer at rest: the row says how it went. */
function readEnded(list) {
  const source = readSaid && list.find((s) => s.id === readSaid.id);
  if (source && beingRead(source)) readSaid.seen = true;
  else if (readSaid?.seen) {
    if (toastText() === readSaid.text) dropToast();
    readSaid = null;
  }
}
/** How tall each source's row was before it was read: what it says goes and comes back with the read. */
const rowWas = new Map();

export async function knowledge(main) {
  const list = await api("GET", "/sources");
  readEnded(list);
  sayDeleted(list);
  // Edit reads the item as saved now, not as this page read it: a save made meanwhile shows in the form, and after
  // Cancel the advice «close this window and open it again» shows it. Deleted meanwhile, it says so and the list is
  // drawn again.
  const forms = { opening: false };
  const edit = (s) => opener(async (e, signal) => {
    const now = await readItem(`/sources/${s.id}`, tx("The source “{0}” was deleted meanwhile.", s.name));
    if (!signal.aborted) sourceEdit(now);
  }, forms);
  /** Its documents (its answers): what a press on the source's name opens. Null for a feed, which has none. */
  const opens = (s) =>
    s.type === "answers"
      ? { glyph: "answers", label: tx("Answers"), run: () => answersDialog(s) }
      : s.type === "suggestions" || !(canEdit() || s.access.includes("public"))
        ? null // Whole texts of a source kept for some are for who works on it.
        : { glyph: "document", label: tx("Documents"), run: () => sourcePagesDialog(s) };
  // A row's actions (lib/ui.js rowAction): the one of every day as an icon, Sync or Upload, the others behind «⋯» in words
  // (1.0.60), Delete last and asking first, as on Widgets and Conversations.
  const rowActions = (s) => {
    const sync = !isPushed(s) && canEdit();
    const syncing = beingRead(s);
    const editable = canEdit() && !(readsWithHeaders(s) && !canEditApi());
    const runSync = safely(async () => {
      await api("POST", `/sources/${s.id}/sync`);
      route();
    });
    const remove = safely(async () => {
      if (!(await confirmAction(ask(tx("Delete \"{0}\" and all its documents?"), s.name), tx("Delete")))) return;
      await deleteItem(`/sources/${s.id}`);
      route();
    });
    return [
      s.type === "manual" && canEdit() ? rowAction("upload", tx("Upload files"), { onclick: () => uploadDialog(s) }) : null,
      sync ? rowAction("refresh", tx("Sync"), { onclick: runSync, disabled: syncing }) : null,
      // A menu item runs with its «⋯» as the button it was asked from.
      rowMenu(tx("More actions for {0}", s.name), [
        opens(s),
        editable ? { glyph: "edit", label: tx("Edit"), run: (more) => edit(s)({ currentTarget: more }) } : null,
        canEdit() ? { glyph: "trash", label: tx("Delete"), danger: true, run: (more) => remove({ currentTarget: more }) } : null,
      ]),
    ];
  };
  /**
   * One state for a source, the first that asks for someone, with what to do about it beside it (1.0.60): what stopped it,
   * what waits for a yes, that nobody uses it, what it read in part; else how the last sync went. Under it, in one line, why:
   * it opens on the rest, what to do, the address, the other things to know and the server's own words.
   */
  const statusCell = (s) => {
    const list = s.status === "succeeded" && !beingRead(s) ? s.shorterList : null;
    const held = list ? (list.outside ? tx("to confirm") : tx("list to accept")) : null;
    const unused = unusedSource(s);
    const first = s.status === "failed" || held || beingRead(s) ? null : unused;
    const state = first
      ? [first.mark, first.act]
      : [
          held
            ? h("span", { class: "badge warn", text: held })
            : s.status === "succeeded" && readInPart(s)
              ? h("span", { class: "badge warn", text: tx("updated in part") })
              : h("span", { class: `badge ${s.status === "succeeded" ? "ok" : s.status === "failed" ? "bad" : ""}`.trim(), text: SOURCE_STATUS[s.status] ?? s.status }),
          acceptButton(s),
        ];
    const why = [syncProblem(s.syncError, s.type), shorterList(s), ...syncNotes(s)].filter(Boolean);
    return h(
      "td",
      { "data-label": tx("Status") },
      h("div", { class: "ks-state" }, state),
      s.lastIngestedAt ? lastUpdate(s.lastIngestedAt) : null,
      because(s, why, [first ? first.hint : unused && h("div", { class: "ks-also" }, unused.mark, unused.act, unused.hint), technicalDetails(s.lastError)].filter(Boolean)),
    );
  };
  // Test search and the search glossary side by side on a wide screen (lib/columns.js), the sources' list across the
  // page above them: only these two cards go in columns.
  const tools = h("div", {}, ...present(list.length ? await searchTester() : null, await glossaryCard()));
  main.append(...present(
    canEdit() ? titleActions(main, h("button", { class: "btn primary", type: "button", onclick: opener(async (_, signal) => { const assistants = await assistantsToAsk(); if (!signal.aborted) sourceForm(() => route(), assistants); }, forms), text: tx("Add knowledge") })) : null,
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            { class: "stacked fit ks-list" },
            headRow(tx("Source"), tx("Status"), tx("Documents"), tx("Last update"), ""),
            h(
              "tbody",
              {},
              list.map((s) =>
                h(
                  "tr",
                  { "data-id": s.id, style: beingRead(s) && rowWas.has(s.id) ? `--row-was:${rowWas.get(s.id)}px` : null },
                  h(
                    "td",
                    { "data-label": tx("Source") },
                    // Its name opens its documents, as a conversation's title opens the conversation.
                    opens(s) ? h("button", { class: "btn cell-btn", type: "button", title: opens(s).label, onclick: opens(s).run }, h("strong", { dir: "auto", text: s.name })) : h("strong", { dir: "auto", text: s.name }),
                    exampleMark(s),
                    // Who may read it, when not everyone: that is the usual, said to screen readers only.
                    s.access.includes("public") ? srOnly(` ${tx("Access")}: ${s.access.map(accessLabel).join(", ")}`) : null,
                    // What it is and its site; the whole address under the pointer, in Edit and in its documents.
                    h("div", { class: "muted small ks-what", title: s.url ?? null }, s.access.includes("public") ? null : [h("span", { class: "badge as-is", title: writtenAs(s.access) }, tx("Access"), ": ", s.access.map(accessLabel).join(", ")), " "], h("span", { text: TYPE_NAMES()[s.type] ?? s.type }), s.url ? [" · ", h("bdi", { text: shortAddress(s.url) })] : null),
                    readsWithHeaders(s) && !canEditApi() ? h("div", { class: "muted small", text: tx("Only the Owner and Admin roles can change it.") }) : null,
                    (s.config ?? s.feed)?.headersUnreadable ? h("div", { class: "small bad", text: tx("Headers not readable: enter them again.") }) : null,
                  ),
                  statusCell(s),
                  h(
                    "td",
                    { "data-label": tx("Documents") },
                    fmtNumber(s.documentCount),
                    // A feed's items are suggested questions, as its type says beside its name.
                    s.type === "suggestions" ? srOnly(` ${tx("suggested questions")}`) : null,
                    s.leftOutPages ? h("div", { class: "muted small", text: plural(s.leftOutPages, tx("1 not used"), tx("{0} not used", fmtNumber(s.leftOutPages))) }) : null,
                  ),
                  h(
                    "td",
                    { class: "small", "data-label": tx("Last update"), "data-bare": "" },
                    shortWhen(s.lastIngestedAt),
                    s.syncIntervalHours ? h("div", { class: "muted", title: plural(s.syncIntervalHours, tx("Re-syncs every hour"), tx("Re-syncs every {0} hours", s.syncIntervalHours)), text: plural(s.syncIntervalHours, tx("every hour"), tx("every {0} hours", s.syncIntervalHours)) }) : null,
                  ),
                  // One line of actions (admin.css td.row.keep-line, as Widgets and Assistants), the other columns wrapping first.
                  h("td", { class: "row keep-line" }, rowActions(s)),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: canEdit() ? tx("No sources yet. Add your website, or upload documents (PDF, Word).") : tx("No sources yet.") }),
    ),
    // The glossary is the organization's, with or without sources: a change typed before the last source is removed stays
    // on screen.
    tools.childElementCount ? tools : null,
  ));
  cardColumns(tools);
  const newRow = added && main.querySelector(`.ks-list tr[data-id="${CSS.escape(added)}"]`);
  added = null;
  if (newRow) whenShown(newRow, () => newRow.scrollIntoView({ block: "center" }));
  else holdRow(main);
  whenShown(main, () => {
    for (const s of list) if (!beingRead(s)) rowWas.set(s.id, rowOf(main, s.id).offsetHeight);
  });
  if (list.some(beingRead)) redrawLater(3000);
}

const rowOf = (el, id) => el.querySelector(`.ks-list tr[data-id="${CSS.escape(id)}"]`);
/** The row in hand (under the pointer, or with the focus) stays where it is, also when one above it says more now, or less. */
function holdRow(main) {
  const held = document.querySelector(".ks-list tr[data-id]:hover") ?? document.activeElement?.closest(".ks-list tr[data-id]");
  const row = held && rowOf(main, held.dataset.id);
  if (!row) return;
  const { top } = held.getBoundingClientRect();
  whenShown(row, () => window.scrollBy(0, row.getBoundingClientRect().top - top));
}

/** Draws the page again after `ms`: not while the search glossary has unsaved changes or is saving, it would show the saved one instead. */
const redrawLater = (ms) => refreshLater(() => (glossaryHeld() ? redrawLater(3000) : route()), ms);

/**
 * Why the last sync of a crawled source read it only in part, and what to do (the source's `syncNotes`, and
 * Overview's health): `said` and `todo`, for a code, the source's type and the note's figures (`limit`, `url`).
 * `goneRemoved`: the read removed pages found gone (`gone_removed`), so the reasons say that nothing else went.
 */
export function partialRead(code, type, params = {}, goneRemoved = false) {
  const n = fmtNumber(params.limit);
  if (code === "gone_removed") {
    return {
      said: plural(
        params.count,
        tx("1 page found gone was removed (it no longer exists, or now asks for a sign-in)."),
        tx("{0} pages found gone were removed (they no longer exist, or now ask for a sign-in).", fmtNumber(params.count)),
      ),
    };
  }
  if (code === "sitemap_unread") {
    return {
      said: goneRemoved ? tx("A sitemap the site lists could not be read: nothing else was removed.") : tx("A sitemap the site lists could not be read: nothing was removed."),
      todo: tx("Sync again later; if it keeps failing, ask whoever runs the site to fix the sitemap."),
      url: params.url,
    };
  }
  if (code === "sitemap_files") {
    return {
      said: goneRemoved
        ? tx("The sitemap index lists more sitemap files than one sync reads ({0}): nothing else was removed.", n)
        : tx("The sitemap index lists more sitemap files than one sync reads ({0}): nothing was removed.", n),
      todo: tx("Add the sitemap files you need as sources of their own."),
    };
  }
  if (code === "pages_unread") {
    const count = fmtNumber(params.count);
    return {
      said: goneRemoved
        ? plural(
            params.count,
            tx("A page could not be read, so the pages linked only from it were not reached: nothing else was removed."),
            tx("{0} pages could not be read, so the pages linked only from them were not reached: nothing else was removed.", count),
          )
        : plural(
            params.count,
            tx("A page could not be read, so the pages linked only from it were not reached: nothing was removed."),
            tx("{0} pages could not be read, so the pages linked only from them were not reached: nothing was removed.", count),
          ),
      todo: tx("Sync again later; if it keeps happening, ask whoever runs the site why some pages do not open."),
    };
  }
  if (code === "robots_closed") {
    return {
      said: plural(
        params.count,
        tx("The site asks automatic programs not to read the page its start page leads to (its robots.txt file): only the start page was read. The pages read before stay."),
        tx("The site asks automatic programs not to read the {0} pages its start page leads to (its robots.txt file): only the start page was read. The pages read before stay.", fmtNumber(params.count)),
      ),
      todo: allowReader(params.reader),
      reader: params.reader,
      url: params.url,
    };
  }
  if (code === "start_unread") {
    return {
      said: goneRemoved ? tx("The start page could not be read: nothing else was removed.") : tx("The start page could not be read: nothing was removed."),
      todo: tx("Check the start address (Edit); if the site moved the page, enter its new address."),
      url: params.url,
    };
  }
  if (code === "pages_cut") {
    // On a website whose links are followed, the pages linked only from the rest of the page were not reached, and stay.
    // `url`: the (first) page read in part; with more than one, said to be one of them.
    const count = fmtNumber(params.count);
    const urlLabel = params.count > 1 ? tx("One of them:") : null;
    const todo = plural(
      params.count,
      tx("If the rest is needed, ask whoever runs the site to split the page."),
      tx("If the rest is needed, ask whoever runs the site to split the pages."),
    );
    if (!params.linked) {
      return {
        said: plural(
          params.count,
          tx("A page is too large to read whole: only its beginning is in the knowledge."),
          tx("{0} pages are too large to read whole: only their beginning is in the knowledge.", count),
        ),
        todo,
        url: params.url,
        urlLabel,
      };
    }
    return {
      said: goneRemoved
        ? plural(
            params.count,
            tx("A page is too large to read whole: only its beginning is in the knowledge. The pages linked only from the rest of it were not reached, so nothing else was removed."),
            tx("{0} pages are too large to read whole: only their beginning is in the knowledge. The pages linked only from the rest of them were not reached, so nothing else was removed.", count),
          )
        : plural(
            params.count,
            tx("A page is too large to read whole: only its beginning is in the knowledge. The pages linked only from the rest of it were not reached, so nothing was removed."),
            tx("{0} pages are too large to read whole: only their beginning is in the knowledge. The pages linked only from the rest of them were not reached, so nothing was removed.", count),
          ),
      todo,
      url: params.url,
      urlLabel,
    };
  }
  if (code !== "page_limit") return null;
  if (type === "api") return { said: tx("The last sync stopped at the item limit ({0}) with more items listed: nothing was removed.", n), todo: tx("Raise Max items.") };
  if (type === "website") {
    return {
      said: goneRemoved
        ? tx("The last sync stopped at the page limit ({0}) with more pages found: nothing else was removed.", n)
        : tx("The last sync stopped at the page limit ({0}) with more pages found: nothing was removed.", n),
      todo: tx("Raise Max pages or narrow the start address."),
    };
  }
  return {
    said: goneRemoved
      ? tx("The last sync stopped at the page limit ({0}) with more pages listed: nothing else was removed.", n)
      : tx("The last sync stopped at the page limit ({0}) with more pages listed: nothing was removed.", n),
    todo: tx("Raise Max pages."),
  };
}

/** The last sync read the source only in part: a reason other than the pages found gone it removed (as Overview counts). */
const readInPart = (s) => (s.syncNotes ?? []).some((n) => n.code !== "gone_removed");

/** A label before an address, if any; a full-width colon (Chinese) carries its own space. */
const addressLabel = (label) => (label ? `${label}${label.endsWith("：") ? "" : " "}` : null);

/** Under the status of a source its last sync read only in part: why, in plain words, and what to do (and which sitemap). */
function syncNotes(s) {
  const notes = s.syncNotes ?? [];
  const goneRemoved = notes.some((n) => n.code === "gone_removed");
  return notes.map((n) => partialRead(n.code, s.type, n.params, goneRemoved)).filter(Boolean);
}

/** The sources whose reasons a person opened: still open when the list is drawn again, while one of them is read. */
let whyOpen;

/**
 * Why source `s` is as it is, folded under one word: `lines` as syncProblem() and partialRead() say them (`said`, `todo`,
 * the address), then `more`, elements. What stopped a sync is said whole on the line, whoever looks after the source needs
 * it now. On a phone, where the row was opened to read it, all of it shows.
 */
function because(s, lines, more) {
  const [first, ...others] = lines;
  const about = (l) => (l.url ? h("div", { class: "muted" }, addressLabel(l.urlLabel), address(l.url)) : null);
  if (!first) return more.length ? h("div", { class: "small ks-more" }, more) : null;
  const loud = s.status === "failed";
  const rest = [loud ? null : h("div", {}, h("span", { text: first.said })), first.todo ? h("div", {}, ...problemText({ todo: first.todo, reader: first.reader })) : null, about(first), ...others.map((l) => h("div", {}, ...problemText(l), about(l))), ...more].filter(Boolean);
  whyOpen ??= onThisPage();
  const fold = h(
    "details",
    { class: `small ks-why${loud ? " loud" : ""}`, open: whyOpen.has(s.id) || matchMedia("(max-width:760px)").matches },
    h("summary", {}, h("span", { text: loud ? first.said : tx("Why") })),
    rest.length ? h("div", { class: "ks-more" }, rest) : null,
  );
  fold.addEventListener("toggle", () => whyOpen[fold.open ? "add" : "delete"](s.id));
  return fold;
}

/** A site's address without what every one has: «www.example.com/uffici», not «http://www.example.com/uffici/». */
const shortAddress = (url) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The words of a refused list, by what the server says lists it (`listedBy`): an API's items, a sitemap's or llms.txt's pages, the pages found on a website. */
export function listWords(l) {
  const n = (v) => fmtNumber(v);
  if (l.listedBy === "website") {
    const exactly = () => tx("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the whole site.");
    // Its address was corrected: what is outside the new one goes only when somebody says so.
    if (l.outside) {
      const lists = (l) => plural(l.outside, tx("The address was changed and 1 document is outside it: nothing was removed."), tx("The address was changed and {0} documents are outside it: nothing was removed.", n(l.outside)));
      return { lists, none: lists };
    }
    // Always measured against the documents the source holds, and never empty: a site without pages is a failed sync.
    const lists = (l) => plural(l.items, tx("1 page was found on the site; the source holds {0} documents: nothing was removed.", n(l.lastComplete)), tx("{0} pages were found on the site; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete)));
    const now = (l) => plural(l.items, tx("1 page was found on the site; the source holds {0} documents. The next sync removes the documents of the pages it no longer finds.", n(l.lastComplete)), tx("{0} pages were found on the site; the source holds {1} documents. The next sync removes the documents of the pages it no longer finds.", n(l.items), n(l.lastComplete)));
    return {
      lists,
      none: lists,
      now,
      nowNone: now,
      why: () => tx("Open the site first: while it is under maintenance, or checks the browser of whoever enters, it shows one page only. If its address was changed, check that it is the right one. Accept only if the site really has fewer pages now."),
      exactly,
    };
  }
  if (l.listedBy === "llms_txt") {
    return {
      // Measured against the documents the source holds (`held`), or the pages of its last complete sync.
      lists: (l) =>
        l.held
          ? plural(l.items, tx("llms.txt lists 1 page; the source holds {0} documents: nothing was removed.", n(l.lastComplete)), tx("llms.txt lists {0} pages; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete)))
          : plural(l.items, tx("llms.txt lists 1 of {0} pages: nothing was removed.", n(l.lastComplete)), tx("llms.txt lists {0} of {1} pages: nothing was removed.", n(l.items), n(l.lastComplete))),
      none: (l) =>
        l.held
          ? plural(l.lastComplete, tx("llms.txt no longer lists any page; the source holds 1 document: nothing was removed."), tx("llms.txt no longer lists any page; the source holds {0} documents: nothing was removed.", n(l.lastComplete)))
          : plural(l.lastComplete, tx("llms.txt no longer lists any page (there was 1): nothing was removed."), tx("llms.txt no longer lists any page (there were {0}): nothing was removed.", n(l.lastComplete))),
      now: (l) =>
        l.held
          ? plural(l.items, tx("llms.txt now lists 1 page; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("llms.txt now lists {0} pages; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)))
          : plural(l.items, tx("llms.txt now lists 1 page; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("llms.txt now lists {0} pages; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))),
      nowNone: (l) =>
        l.held
          ? plural(l.lastComplete, tx("llms.txt now lists no pages; the source holds 1 document. The next sync removes every document of this source."), tx("llms.txt now lists no pages; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete)))
          : tx("llms.txt now lists no pages; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
      why: () => tx("Accept it only if the site really lists fewer pages now, for example after old pages were taken down on purpose."),
      exactly: () => tx("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the whole list."),
    };
  }
  if (l.listedBy === "sitemap") {
    return {
      // Measured against the documents the source holds (`held`), or the pages of its last complete sync.
      lists: (l) =>
        l.held
          ? plural(l.items, tx("The sitemap lists 1 page; the source holds {0} documents: nothing was removed.", n(l.lastComplete)), tx("The sitemap lists {0} pages; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete)))
          : plural(l.items, tx("The sitemap lists 1 of {0} pages: nothing was removed.", n(l.lastComplete)), tx("The sitemap lists {0} of {1} pages: nothing was removed.", n(l.items), n(l.lastComplete))),
      none: (l) =>
        l.held
          ? plural(l.lastComplete, tx("The sitemap no longer lists any page; the source holds 1 document: nothing was removed."), tx("The sitemap no longer lists any page; the source holds {0} documents: nothing was removed.", n(l.lastComplete)))
          : plural(l.lastComplete, tx("The sitemap no longer lists any page (there was 1): nothing was removed."), tx("The sitemap no longer lists any page (there were {0}): nothing was removed.", n(l.lastComplete))),
      now: (l) =>
        l.held
          ? plural(l.items, tx("The sitemap now lists 1 page; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("The sitemap now lists {0} pages; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)))
          : plural(l.items, tx("The sitemap now lists 1 page; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("The sitemap now lists {0} pages; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))),
      nowNone: (l) =>
        l.held
          ? plural(l.lastComplete, tx("The sitemap now lists no pages; the source holds 1 document. The next sync removes every document of this source."), tx("The sitemap now lists no pages; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete)))
          : tx("The sitemap now lists no pages; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
      why: () => tx("Accept it only if the site really lists fewer pages now, for example after old pages were taken down on purpose."),
      exactly: () => tx("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the whole list."),
    };
  }
  // Measured against the documents the source holds (`held`), or the items of its last complete sync.
  return {
    lists: (l) =>
      l.held
        ? plural(l.items, tx("The API lists 1 item; the source holds {0} documents: nothing was removed.", n(l.lastComplete)), tx("The API lists {0} items; the source holds {1} documents: nothing was removed.", n(l.items), n(l.lastComplete)))
        : plural(l.items, tx("The API lists 1 of {0} items: nothing was removed.", n(l.lastComplete)), tx("The API lists {0} of {1} items: nothing was removed.", n(l.items), n(l.lastComplete))),
    none: (l) =>
      l.held
        ? plural(l.lastComplete, tx("The API no longer lists any item; the source holds 1 document: nothing was removed."), tx("The API no longer lists any item; the source holds {0} documents: nothing was removed.", n(l.lastComplete)))
        : plural(l.lastComplete, tx("The API no longer lists any item (there was 1): nothing was removed."), tx("The API no longer lists any item (there were {0}): nothing was removed.", n(l.lastComplete))),
    now: (l) =>
      l.held
        ? plural(l.items, tx("The API now lists 1 item; the source holds {0} documents. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("The API now lists {0} items; the source holds {1} documents. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete)))
        : plural(l.items, tx("The API now lists 1 item; its last complete sync listed {0}. The next sync removes the documents it no longer lists.", n(l.lastComplete)), tx("The API now lists {0} items; its last complete sync listed {1}. The next sync removes the documents it no longer lists.", n(l.items), n(l.lastComplete))),
    nowNone: (l) =>
      l.held
        ? plural(l.lastComplete, tx("The API now lists no items; the source holds 1 document. The next sync removes every document of this source."), tx("The API now lists no items; the source holds {0} documents. The next sync removes every document of this source.", n(l.lastComplete)))
        : tx("The API now lists no items; its last complete sync listed {0}. The next sync removes every document of this source.", n(l.lastComplete)),
    why: () => tx("Accept it only if the API really lists fewer items now, for example when data must be removed by law: on office holders after their mandate ends, or transparency data after its publication period."),
    exactly: () => tx("Exactly these documents are removed, or none: none if by then the sync would remove different ones, or cannot read the API in full."),
  };
}

/** The one name of deleting the documents outside a corrected address, on the row and in the question. */
const deleteWords = (n) => plural(n, tx("Delete 1 document"), tx("Delete {0} documents", fmtNumber(n)));

/**
 * Under a list the last sync refused (much shorter, or empty): what it listed and what it was measured against
 * (the items of the last complete sync, or the documents the source holds), since the status alone reads as up to
 * date, and the action that accepts it, for those who may sync.
 */
function shorterList(s) {
  const l = s.shorterList;
  if (!l || beingRead(s)) return null;
  const w = listWords(l);
  return { said: l.items ? w.lists(l) : w.none(l) };
}
/** The way to accept it, beside the state. */
const acceptButton = (s) =>
  s.shorterList && !beingRead(s) && canEdit()
    ? h("button", { class: "btn text-act", type: "button", text: s.shorterList.outside ? deleteWords(s.shorterList.toRemove) : tx("Accept the shorter list"), onclick: () => acceptShorterList(s) })
    : null;

/** Ties each acceptance dialog to its headline (aria-describedby). */
let acceptDialogs = 0;

/** The deletions confirmed here whose sync was not seen to end, by source: how many documents went is said once it has. */
const confirmed = new Map();
/** Past it, nobody waits for the answer any more. */
const SAY_WITHIN_MS = 15 * 60_000;
function sayDeleted(list) {
  for (const [id, at] of confirmed) {
    const s = list.find((x) => x.id === id);
    if (s?.status === "queued" || s?.status === "running") continue;
    confirmed.delete(id);
    if (!s || Date.now() - at > SAY_WITHIN_MS) continue;
    const n = s.status === "succeeded" ? s.acceptedRemoved : 0;
    if (n) toast(plural(n, tx("1 document deleted from “{0}”.", s.name), tx("{0} documents deleted from “{1}”.", fmtNumber(n), s.name)));
    else toast(tx("No document was deleted from “{0}”: the source says why.", s.name), { tone: "warn" });
  }
}

/**
 * Asks with the numbers the refused sync saw, then syncs once with that list accepted, by its id: that sync removes
 * exactly the documents counted here, or none (the server checks it). When another sync refused another list
 * meanwhile, or is under way, this acceptance is not sent: the dialog says so calmly and shows the list as it is now.
 * After a corrected address the question is how many documents to delete, with both addresses (docs/console-texts.md, 9).
 * A sync under way may be someone else's accepted one, which removes these documents: it never says none were.
 */
function acceptShorterList(s) {
  let shown = s.shorterList;
  let reload = false;
  // What the save said of these documents is asked here.
  dropToast();
  const id = `accept-list-${++acceptDialogs}`;
  const headline = h("p", { id });
  const details = h("div", { class: "al-details" });
  const msg = h("div", { "aria-live": "polite" });
  const more = (n) => plural(n, tx("and 1 more"), tx("and {0} more", fmtNumber(n)));
  const show = ({ shorterList: l, url }) => {
    shown = l;
    // A long list scrolls by itself: the buttons stay in sight.
    const titles = l.titles.length ? h("ul", { class: "small al-list", tabindex: "0", "aria-label": tx("Documents") }, l.titles.map((t) => h("li", { dir: "auto", text: t })), l.toRemove > l.titles.length ? h("li", { class: "muted", text: more(l.toRemove - l.titles.length) }) : null) : null;
    if (l.outside) {
      // The addresses keep their line breaks (address), so they are put in the sentence as elements.
      const [before, between, after = ""] = tx("The address was changed from {0} to {1}", "\u0001", "\u0001").split("\u0001");
      headline.replaceChildren(...(l.oldUrl ? [before, address(l.oldUrl), between, address(url), after] : [listWords(l).lists(l)]));
      const inside = l.toRemove - l.outside;
      details.replaceChildren(
        ...present(
          titles,
          inside > 0 ? h("p", { class: "small", text: plural(inside, tx("1 of them is inside the new address too, but the last read did not find it."), tx("{0} of them are inside the new address too, but the last read did not find them.", fmtNumber(inside))) }) : null,
          h("p", { class: "small", text: tx("If the new address is wrong, correct it with Edit: the documents stay.") }),
        ),
      );
    } else {
      const w = listWords(l);
      headline.textContent = l.items ? w.now(l) : w.nowNone(l);
      details.replaceChildren(
        ...present(
          h("p", { text: plural(l.toRemove, tx("1 document will be removed."), tx("{0} documents will be removed.", fmtNumber(l.toRemove))) }),
          titles,
          h("p", { class: "small", text: w.why() }),
          h("p", { class: "small muted", text: w.exactly() }),
        ),
      );
    }
    act.textContent = l.outside ? deleteWords(l.toRemove) : tx("Accept and sync");
    const title = l.outside ? plural(l.toRemove, tx("Delete 1 document?"), tx("Delete {0} documents?", fmtNumber(l.toRemove))) : tx("Please confirm");
    dlg.querySelector(".top h2").textContent = title;
    dlg.setAttribute("aria-label", title);
  };
  const accept = async () => {
    try {
      // The list shown, by its id: when another sync refused another list since, or is under way, nothing is accepted (409).
      await api("POST", `/sources/${s.id}/sync`, { acceptShorterList: { id: shown.id } });
    } catch (err) {
      if (err?.status !== 409) return void msg.replaceChildren(errorNotice(err));
      reload = true;
      const now = await api("GET", `/sources/${s.id}`).catch(() => null);
      // Unread: the conflict itself, and the list is shown as it is now when this closes.
      if (!now) return void msg.replaceChildren(errorNotice(err));
      const running = err.details?.reason === "already_running" || now.status === "queued" || now.status === "running";
      if (!running && now.shorterList) {
        // Another list now: shown instead, to read before accepting it.
        show(now);
        msg.replaceChildren(notice(tx("The list changed meanwhile: your acceptance was not sent. Check the new one.")));
        cancel.focus();
        return;
      }
      // Nothing to accept now: a sync under way decides again (it may carry someone else's acceptance), or no list is
      // refused any more (someone else's accepted sync may have removed it). A message now: its own title, one Close.
      headline.remove();
      details.remove();
      buttons.remove();
      dlg.setAttribute("aria-describedby", msg.id);
      msg.replaceChildren(
        notice(
          running
            ? tx("Your acceptance was not sent. If someone else accepted this list, the sync under way may remove the documents shown. Check the source when it has ended.")
            : tx("The list changed meanwhile: your acceptance was not sent. Close this window to see the source as it is now."),
        ),
      );
      asMessage(dlg, running ? tx("A sync is already under way") : tx("No list to accept"));
      return;
    }
    reload = true;
    if (shown.outside) confirmed.set(s.id, Date.now());
    dlg.close();
  };
  const cancel = h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: () => dlg.close() });
  const act = h("button", { class: "btn danger-solid", type: "button", onclick: safely(accept) });
  const buttons = h("div", { class: "row end" }, cancel, act);
  msg.id = `${id}-msg`;
  const dlg = modal(tx("Please confirm"), h("div", { class: "confirm" }, headline, details, msg, buttons));
  show(s);
  // Screen readers read the headline with the dialog's name when focus lands on Cancel, which has it (Enter does not act).
  dlg.setAttribute("aria-describedby", id);
  dlg.classList.add("narrow", "al-dialog");
  // The list behind shows what happened (a sync queued, or the list as it is now).
  dlg.addEventListener("close", () => reload && route());
  cancel.focus();
}

/**
 * Question topics: the latest analysis of the selected period, and a button to run one. Without one of that period, the
 * latest of another period, with a line that says which period it covers.
 */
export async function topicsCard(days) {
  const card = h("div", { class: "card" });
  const draw = async () => {
    const { items } = await api("GET", "/insights/topics").catch(() => ({ items: [] }));
    const latest = items[0];
    const running = latest && (latest.status === "queued" || latest.status === "running");
    const start = h("button", {
      class: "btn primary",
      type: "button",
      disabled: running,
      text: running ? tx("Analyzing…") : tx("Analyze the last {0} days", days),
      onclick: safely(async () => {
        await api("POST", "/insights/topics", { days });
        await draw();
      }),
    });
    // The newest analysis of the period chosen; without one, the newest of another period, said to be so.
    const completed = items.filter((r) => r.status === "completed");
    const done = completed.find((r) => r.days === days) ?? completed[0];
    card.replaceChildren(
      // Starting an analysis needs knowledge:write; others see only that one is running.
      h("div", { class: "top" }, h("h2", { text: tx("Topics") }), allowed("knowledge:write") ? start : running ? h("span", { class: "muted small", text: tx("Analyzing…") }) : null),
      helpLine(tx("Questions grouped by topic, the hardest first."), tx("Each group shows how it went, with the article to write or fix.")),
      // replaceChildren() would write a null as the text "null": nothing is spread instead.
      // The newest thing to know comes first; the analysis under it is an earlier one.
      ...(latest?.status === "failed" ? [h("div", { class: "notice error" }, tx("The last analysis failed."), technicalDetails(latest.error))] : []),
      ...(done && done.days !== days
        ? [h("p", { class: "small notice", text: plural(done.days, tx("This analysis covers 1 day, not the period chosen."), tx("This analysis covers {0} days, not the period chosen.", fmtNumber(done.days))) })]
        : []),
      done ? topicsTable(done) : h("p", { class: "muted", text: running ? tx("The first analysis is running…") : tx("No analysis yet.") }),
    );
    if (running) setTimeout(() => card.isConnected && draw(), 3000);
  };
  await draw();
  return card;
}

/**
 * A suggested article's outline: its first two points, the rest behind «Show all» (aria-expanded, the focus staying on
 * it), so one long article does not make its row many times taller than the others.
 */
function outline(points) {
  const SHOWN = 2;
  const items = points.map((o, i) => h("li", { text: o, hidden: i >= SHOWN }));
  const list = h("ul", { class: "small" }, ...items);
  const all = points.length > SHOWN
    ? h("button", {
        class: "link-btn small",
        type: "button",
        "aria-expanded": "false",
        text: tx("Show all"),
        onclick: (e) => {
          const open = e.currentTarget.getAttribute("aria-expanded") !== "true";
          items.slice(SHOWN).forEach((li) => (li.hidden = !open));
          e.currentTarget.setAttribute("aria-expanded", String(open));
          e.currentTarget.textContent = open ? tx("Show less") : tx("Show all");
        },
      })
    : null;
  return [list, all];
}

function topicsTable(r) {
  const pctOf = (x) => `${Math.round(x * 100)}%`;
  // «Closest docs: A, B» in a line; on a phone the words before the colon are the label over the names (admin.css).
  const closest = tx("Closest docs: {0}", "");
  return h(
    "div",
    {},
    // A line of facts, not a text to read: the whole card's width, not 66ch (admin.css, from 1600 px).
    h("p", { class: "small muted", style: "max-width:none", text: tx("{0} – {1} · {2} distinct questions · grouped {3}{4}", fmtDate(r.from), fmtDate(r.to), fmtNumber(r.questionCount), r.method === "model" ? tx("by the AI model") : tx("by shared words"), r.trigger === "schedule" ? tx(" · weekly digest") : "") }),
    r.summary?.leftOutQuestions
      ? h("p", {
          class: "small notice",
          role: "status",
          text: plural(
            r.summary.leftOutQuestions,
            tx("1 question was grouped by shared words only, with no suggestion: it comes from an assistant that keeps the data on your network, and no model there could analyse it."),
            tx("{0} questions were grouped by shared words only, with no suggestions: they come from assistants that keep the data on your network, and no model there could analyse them.", fmtNumber(r.summary.leftOutQuestions)),
          ),
        })
      : null,
    r.quotesWithheld && r.topics.some((t) => !t.name)
      ? h("p", { class: "small muted", text: tx("Names that may quote a visitor's question are not shown, nor the articles suggested from them.") })
      : null,
    r.topics.length
      ? h(
          "table",
          // On phones each topic becomes a card, each value under its column's name.
          { class: "stacked topics-table" },
          headRow(tx("Topic"), tx("Questions"), tx("Problems"), tx("Suggested article")),
          h(
            "tbody",
            {},
            r.topics.map((t, i) =>
              h(
                "tr",
                {},
                h(
                  "td",
                  { "data-label": tx("Topic") },
                  // No name for roles that cannot read conversations when the name is a visitor's question.
                  t.name ? h("strong", { dir: "auto", text: t.name }) : h("strong", { class: "muted", text: tx("Group {0}", i + 1) }),
                  // Left out for roles that cannot read conversations.
                  t.examples.length ? h("div", { class: "small muted", dir: "auto", text: t.examples.slice(0, 3).map((e) => `“${e}”`).join(" · ") }) : null,
                  t.relatedDocuments.length ? h("div", { class: "small", "data-label": closest.replace(/\s*[:：]\s*$/, "") }, h("span", { class: "said-wide", text: closest }), t.relatedDocuments.map((d) => d.title).join(", ")) : null,
                ),
                h("td", { "data-label": tx("Questions"), text: fmtNumber(t.questions) }),
                h(
                  "td",
                  { "data-label": tx("Problems") },
                  h("span", { class: `badge ${t.problemRate >= 0.5 ? "bad" : t.problemRate > 0 ? "warn" : "ok"}`, text: pctOf(t.problemRate) }),
                  h("div", { class: "small muted", text: [t.unanswered && tx("{0} without an answer", t.unanswered), t.downvoted && tx("{0} rated down", t.downvoted), t.handoffs && tx("{0} to a person", t.handoffs)].filter(Boolean).join(", ") }),
                ),
                h(
                  "td",
                  { "data-label": tx("Suggested article") },
                  t.suggestion
                    ? h(
                        "div",
                        { dir: "auto" },
                        h("strong", { text: `${t.suggestion.action === "update" ? tx("Update") : tx("Write")}: ${t.suggestion.title}` }),
                        t.suggestion.outline.length ? outline(t.suggestion.outline) : null,
                      )
                    : h("span", { class: "muted small", text: "—" }),
                ),
              ),
            ),
          ),
        )
      : h("p", { class: "muted", text: tx("No questions in this period.") }),
  );
}

/** Try a query against an assistant's knowledge, as a visitor with some access groups would search it. */
async function searchTester() {
  const assistants = await api("GET", "/assistants").catch(() => []);
  if (!assistants.length) return null;
  // Each control with its label above it (GOV.UK: a placeholder is no label; it goes when one types), the optional one
  // said in its label; the question's example stays as its placeholder.
  const pick = h("select", { name: "assistant" }, ...assistants.map((a) => h("option", { value: a.id, text: a.name })));
  const q = h("input", { type: "search", name: "q", required: true, placeholder: tx("e.g. What are the opening hours?") });
  const groups = h("input", { name: "access", placeholder: tx("e.g. {0}", "staff") });
  const out = h("div", { style: "margin-top:12px", "aria-live": "polite" });
  const run = (e) =>
    busySubmit(e, async () => {
      if (!q.value.trim()) return;
      const chosen = assistants.find((a) => a.id === pick.value);
      // Without sources the assistant searches nothing: say so instead of "nothing found".
      if (chosen && Array.isArray(chosen.sourceIds) && !chosen.sourceIds.length) {
        out.replaceChildren(notice(tx("“{0}” has no knowledge sources, so it finds nothing. Choose its sources in Assistants (Knowledge).", chosen.name), true));
        return;
      }
      out.replaceChildren(h("p", { class: "muted", text: tx("Searching…") }));
      try {
        const params = new URLSearchParams({ q: q.value.trim(), ...(groups.value.trim() ? { access: groups.value.trim() } : {}) });
        const r = await api("GET", `/assistants/${pick.value}/search?${params}`);
        out.replaceChildren(
          r.results.length
            ? h(
                "ol",
                { class: "results" },
                ...r.results.map((x) =>
                  h(
                    "li",
                    { dir: "auto" },
                    /^https?:\/\//i.test(x.url ?? "") ? h("a", { href: x.url, target: "_blank", rel: "noopener noreferrer", text: x.title }) : h("strong", { text: x.title }),
                    // Not in what the question's own words find: added by the search glossary (below), as answers get it.
                    x.glossary ? h("div", { class: "small muted", text: tx("Found through the search glossary") }) : null,
                    h("div", { class: "small muted", text: x.snippet }),
                  ),
                ),
              )
            : h("p", { class: "muted", text: tx("Nothing found. Visitors asking this get no grounded answer: add or fix a document.") }),
        );
      } catch (err) {
        out.replaceChildren(errorNotice(err));
      }
    });
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Test search") }),
    h("p", { class: "muted small", text: tx("The passages the assistant would read for this question.") }),
    h(
      "form",
      { class: "ks-form", onsubmit: run },
      row(field(tx("Assistant"), pick), field(tx("Question"), q)),
      narrow(field(tx("Access groups (optional)"), groups, tx("Search as a visitor of these groups, separated by commas. Empty: a visitor of none."))),
      h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Search") })),
    ),
    out,
  );
}

/** Search glossary limits, as the server's (MAX_GLOSSARY_GROUPS, MAX_GLOSSARY_TERMS, MAX_GLOSSARY_TERM, MAX_GLOSSARY_TERM_WORDS). */
const GLOSSARY = { groups: 200, terms: 10, term: 80, words: 8, alternatives: 32 };
/** Terms the server keeps once: the same in another case (NFKC, lower case); spellings with and without accents both stay. */
const sameTerm = (t) => t.normalize("NFKC").toLowerCase();
/** The server's refusals of a glossary, in the console's words (`n`: the row). */
const GLOSSARY_REFUSED = {
  glossary_term_empty: (n) => tx("Group {0}: each word or phrase needs a letter or a digit.", n),
  glossary_term_words: (n) => tx("Group {0}: a phrase can have at most {1} words.", n, GLOSSARY.words),
  glossary_group_short: (n) => tx("Group {0}: write two to {1} different words or phrases, one per line.", n, GLOSSARY.terms),
  glossary_group_unsearchable: (n) => tx("Group {0}: add a word the search looks for: common words and single letters alone are not searched in pages.", n),
  glossary_language_unknown: (n) => tx("Group {0}: choose a language from the list.", n),
};
/**
 * Whether the glossary on screen has unsaved changes or is being saved: the page waits to redraw itself meanwhile. A
 * redraw that runs anyway (Sync, one already under way) keeps the card as it is (data-keep, admin.js keepUnsaved).
 */
const glossaryHeld = () => {
  const form = document.querySelector('section.page:not(.pending) [data-keep="search-glossary"] form');
  return !!(form?.dataset.dirty || form?.dataset.saving);
};

/**
 * The organization's search glossary (1.0.55): one group of words or phrases that mean the same per row, one per line,
 * for the search of every assistant. Read-only roles see it; those who write the knowledge change it. A save names the
 * revision it started from: when someone saved meanwhile, the person is asked first, with their rows kept.
 */
async function glossaryCard() {
  const [saved] = await Promise.all([api("GET", "/search-glossary"), installation()]);
  const edit = canEdit();
  if (!edit && !saved.groups.length) return null;
  const base = { revision: saved.revision };
  const languages = questionLanguages();
  const rows = h("div", { class: "stack", style: "gap:8px" });
  const numbered = () =>
    [...rows.children].forEach((row, i) => {
      row.querySelector("textarea").setAttribute("aria-label", tx("Group {0}: words or phrases that mean the same, one per line", i + 1));
      row.querySelector("select").setAttribute("aria-label", tx("Group {0}: questions in", i + 1));
      row.querySelector("button")?.setAttribute("aria-label", tx("Remove group {0}", i + 1));
    });
  const addRow = (g = { terms: [], language: null }) => {
    const terms = h("textarea", { rows: Math.max(2, Math.min(g.terms.length, 5)), placeholder: tx("e.g. waste collection\nrefuse collection"), style: "flex:1;min-width:220px", readonly: !edit, "data-optional-unmarked": "a group left empty is left out when saving" });
    terms.value = g.terms.join("\n");
    const known = languages.some(([code]) => code === g.language);
    const language = h(
      "select",
      { disabled: !edit },
      h("option", { value: "", text: tx("Every language") }),
      ...languages.map(([code, name]) => h("option", { value: code, text: name, selected: g.language === code })),
      g.language && !known ? h("option", { value: g.language, text: g.language, selected: true }) : null,
    );
    const row = h(
      "div",
      { class: "row glossary-row", style: "align-items:flex-start" },
      terms,
      language,
      edit
        ? h("button", {
            class: "btn",
            type: "button",
            text: tx("Remove"),
            onclick: () => {
              const next = row.nextElementSibling ?? row.previousElementSibling;
              row.remove();
              numbered();
              // A removed row is a change to save, like typing (see guardUnsaved).
              rows.dispatchEvent(new Event("change", { bubbles: true }));
              (next?.querySelector("textarea") ?? addButton)?.focus();
            },
          })
        : null,
    );
    rows.append(row);
    numbered();
    return terms;
  };
  const draw = (groups) => {
    rows.replaceChildren();
    for (const g of groups) addRow(g);
    if (!groups.length && edit) addRow();
  };
  draw(saved.groups);
  const msg = h("div", { "aria-live": "polite" });
  /** The rows as groups, or the first mistake in the console's words. */
  const read = () => {
    const groups = [];
    for (const [i, row] of [...rows.children].entries()) {
      const input = row.querySelector("textarea");
      const terms = input.value.split("\n").map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
      if (!terms.length) continue;
      const long = terms.find((t) => t.length > GLOSSARY.term);
      if (long) return { error: tx("Group {0}: “{1}” is longer than {2} characters.", i + 1, long, GLOSSARY.term), input };
      if (terms.some((t) => !/[\p{L}\p{N}]/u.test(t))) return { error: GLOSSARY_REFUSED.glossary_term_empty(i + 1), input };
      if (terms.some((t) => (t.match(/[\p{L}\p{N}]+/gu) ?? []).length > GLOSSARY.words)) return { error: GLOSSARY_REFUSED.glossary_term_words(i + 1), input };
      const distinct = new Set(terms.map(sameTerm)).size;
      if (distinct < 2 || distinct > GLOSSARY.terms) return { error: GLOSSARY_REFUSED.glossary_group_short(i + 1), input };
      groups.push({ terms, language: row.querySelector("select").value || null });
    }
    if (groups.length > GLOSSARY.groups) return { error: tx("At most {0} groups.", GLOSSARY.groups) };
    return { groups };
  };
  const addButton = edit ? h("button", { class: "btn", type: "button", text: tx("Add group"), onclick: () => addRow().focus() }) : null;
  const controls = h("fieldset", { style: "border:0;padding:0;margin:0;min-width:0" }, rows, edit ? h("div", { class: "row", style: "margin-top:8px" }, addButton) : null);
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const r = read();
          if (r.error) {
            msg.replaceChildren(notice(r.error, true));
            r.input?.focus();
            return;
          }
          // Nothing changes while the save runs: what it sends is what the rows show.
          form.dataset.saving = "1";
          controls.disabled = true;
          try {
            const now = await savedMeanwhile(
              "PUT",
              "/search-glossary",
              { groups: r.groups },
              base,
              {
                ask: tx("Someone saved the search glossary since this page showed it. Save yours anyway? It replaces theirs."),
                notSaved: tx("Not saved: your rows are still here. To see the other changes, copy yours and open Knowledge again."),
              },
              msg,
            );
            if (now) {
              draw(now.groups);
              card.dataset.revision = String(base.revision);
              done();
              bar?.saved();
              // A term in groups with more other terms than one search looks for: some are left out, the same each time.
              const crowded = (now.crowded ?? []).map((c) =>
                notice(tx("“{0}” brings {1} other terms across its groups, and a question with it searches only {2} of them. Remove some, or move them to groups without it.", c.term, c.alternatives, GLOSSARY.alternatives)),
              );
              msg.replaceChildren(notice(tx("Saved. The next question uses it.")), ...crowded);
            }
          } catch (err) {
            const refused = GLOSSARY_REFUSED[err?.details?.reason];
            msg.replaceChildren(refused && Number.isInteger(err.details.group) ? notice(refused(err.details.group + 1), true) : errorNotice(err, form));
          } finally {
            controls.disabled = false;
            delete form.dataset.saving;
          }
        }),
    },
    controls,
  );
  // Saved as every page form is: the save's state beside Save, in view at the bottom while there is something to save
  // (lib/form.js saveBar); what the save answers above it.
  const bar = edit ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }) : null;
  form.append(bar ? bar.el : msg);
  const done = guardUnsaved(form);
  const card = h(
    "div",
    { class: "card", "data-keep": "search-glossary", "data-revision": String(saved.revision) },
    h("h2", { text: tx("Search glossary") }),
    helpLine(
      tx("Words visitors use and the words on your pages for the same thing: one per line."),
      tx("One group per box, one word or phrase per line. Only names of the same office or service, never another office or a whole other area. A question with one of them also finds the pages that use another, for every assistant. Whole words, in any case; write them as your pages spell them (the search also tries them without accents). A phrase matches its words in that order. Common words and single letters alone (such as IT) are recognised in questions but not searched in pages. Check the result with Test search above."),
    ),
    form,
  );
  return card;
}

/** The last update under a source's status, in a narrow card on a tablet or a small laptop (admin.css .ks-when), where
 *  its own column is left out; the date keeps one line, as in that column. */
function lastUpdate(at) {
  const [before, after = ""] = tx("Last update: {0}", "\u0001").split("\u0001");
  return h("div", { class: "small muted ks-when" }, before, h("span", { style: "white-space:nowrap", text: fmtDate(at) }), after);
}

/** Sources filled from the console or the API, never crawled. */
const isPushed = (s) => s.type === "manual" || s.type === "answers";
/** Adding, changing, syncing and deleting knowledge needs knowledge:write; read-only roles only look. */
const canEdit = () => allowed("knowledge:write");
/** API sources keep credentials and the server calls them: adding, changing and testing one needs config:write (sync and delete do not). */
const canEditApi = () => allowed("config:write");
/** Sources the server reads with stored request headers: API sources and feeds of suggested questions (same roles). */
const readsWithHeaders = (s) => s.type === "api" || s.type === "suggestions";
const SOURCE_STATUS = { idle: tx("ready"), queued: tx("queued"), running: tx("updating"), succeeded: tx("up to date"), failed: tx("update failed") };
/**
 * The types by name alone, for the list to pick one from: short enough not to be cut on a phone (GOV.UK's select
 * guidance); the type's hint under the list says what it is.
 */
const TYPE_NAMES = () => ({
  website: tx("Website"),
  sitemap: tx("Sitemap or llms.txt"),
  url: tx("Single page"),
  api: tx("API (JSON)"),
  suggestions: tx("Suggested questions"),
  manual: tx("Uploaded documents"),
  answers: tx("Verified answers"),
});
const DESCRIPTION_HINT = () => tx("In a few words: it helps search pick the right source.");
/** A new source's name and address as examples, by type: what any organization would add. */
const SOURCE_NAME_EXAMPLES = () => ({
  website: tx("Main website"),
  sitemap: tx("Main website"),
  url: tx("Contacts page"),
  api: tx("News"),
  suggestions: tx("Most searched pages"),
  manual: tx("Internal guides"),
  answers: tx("Frequently asked questions"),
});
const SOURCE_URL_EXAMPLES = {
  website: "https://www.example.com",
  sitemap: "https://www.example.com/sitemap.xml",
  url: "https://www.example.com/contacts",
  api: "https://www.example.com/api/news",
  suggestions: "https://www.example.com/api/popular-searches",
};
/**
 * The controls of parts that do not apply to the chosen type are off: the browser skips them when it checks the form
 * (a malformed address left in a hidden field does not block the save), and their values stay for when the type
 * comes back.
 */
const applies = (on, ...parts) => {
  for (const part of parts) for (const c of part.querySelectorAll("input, select, textarea")) c.disabled = !on;
};
/** What a source holds, in the admin's words (empty = none). */
const descriptionInput = (value) =>
  h("textarea", { name: "description", value: value ?? "", rows: 2, maxlength: 500, dir: "auto", placeholder: tx("e.g. Offices: opening hours, addresses, phone numbers and e-mail addresses") });

function sourceForm(done, assistants) {
  const f = {
    name: h("input", { name: "name", required: true, maxlength: 200 }),
    description: descriptionInput(null),
    // A type this role cannot add says why in its own line of the list; «?» by the label says more.
    type: h(
      "select",
      { name: "type" },
      Object.entries(TYPE_NAMES()).map(([value, text]) => {
        const barred = readsWithHeaders({ type: value }) && !canEditApi();
        return h("option", { value, text: barred ? tx("{0} (Owner and Admin only)", text) : text, disabled: barred });
      }),
    ),
    url: h("input", { name: "url", type: "url", maxlength: 2048 }),
    maxPages: h("input", { name: "maxPages", type: "number", min: 1, max: 5000, step: 1, value: "200", required: true }),
    // New sites refresh daily, as the manual recommends; Sync now stays available.
    sync: syncSelect(24),
  };
  const msg = h("div");
  // The type first, across the form: it decides what the rest asks for, and its hint says what it is.
  // Why the API types are unavailable to this role: behind its «?», by the list where they show disabled.
  const typeField = field(
    tx("Type"),
    f.type,
    null,
    canEditApi()
      ? null
      : sentences(
          tx("API (JSON) sources keep the credentials of another service, which the server then calls: only the Owner and Admin roles can add, change or test them."),
          tx("The same holds for feeds of suggested questions, whose items every visitor sees."),
        ),
  );
  const urlHint = tx("The site's start page, or a sitemap.");
  const urlField = field(tx("URL"), f.url, urlHint, tx("Links are followed on the same site and under the same folder, respecting robots.txt. Sitemap: a sitemap.xml or llms.txt file."));
  const site = siteCheck(f);
  const pagesField = field(tx("Max pages"), f.maxPages);
  const syncField = field(tx("Keep in sync"), f.sync);
  // How many pages or items and how often: filled in, and folded. For every type in the same place, the first row of
  // the form's one «Advanced settings», at its end; an API's or a feed's own folded settings follow them there.
  const sizing = row(pagesField, syncField);
  const apiBox = apiSettings(null, () => f.url.value.trim());
  const feedBox = feedSettings(null, () => f.url.value.trim());
  const more = advanced(sizing, apiBox.more, feedBox.more);
  const access = accessChooser(["public"], tx("Who can read it"));
  const accessField = access.el;
  const descriptionField = field(tx("Description (optional)"), f.description, DESCRIPTION_HINT());
  // A source no assistant uses changes no answer: asked here, by who may give it to one.
  const use = assistantPicker(assistants);
  // What each type is, under the list (its name there is short).
  const PUSHED_HINTS = {
    website: tx("Reads the site's pages by following its links from the start page."),
    sitemap: tx("Reads the pages a sitemap.xml or an llms.txt file lists."),
    url: tx("Reads one page."),
    manual: tx("Upload files or push documents through the API after adding the source."),
    answers: tx("Questions with the answer your team checked. Assistants follow them over other sources."),
    api: tx("The address of a JSON API (GET). Each item of the list it returns becomes a document; items removed from the API are removed here at the next sync."),
    suggestions: tx("The address of a JSON list of suggested questions, such as a portal's most searched pages. Its items are never searched: an assistant shows them under Suggested questions, Also show, when its sources answer them."),
  };
  // A feed's sizing (at most 100 items, read daily at the latest) is kept apart from the other types': going through a
  // feed and back leaves a site's pages and sync as they were typed.
  const sizingDrafts = {};
  let sizingKind = null;
  // Crawl settings only for crawled sources.
  const showType = () => {
    const pushed = isPushed({ type: f.type.value });
    const isApi = f.type.value === "api";
    const isFeed = f.type.value === "suggestions";
    urlField.hidden = pushed;
    // A feed's items are public suggestions: no access tags, and no description for search.
    accessField.hidden = isFeed;
    descriptionField.hidden = isFeed;
    if (use) use.el.hidden = isFeed;
    applies(!pushed, urlField, sizing);
    applies(!isFeed, ...present(accessField, descriptionField, use?.el));
    f.url.required = !pushed;
    // Examples that fit any organization, by type: a name and an address of what it reads.
    f.name.placeholder = tx("e.g. {0}", SOURCE_NAME_EXAMPLES()[f.type.value] ?? SOURCE_NAME_EXAMPLES().website);
    f.url.placeholder = tx("e.g. {0}", SOURCE_URL_EXAMPLES[f.type.value] ?? SOURCE_URL_EXAMPLES.website);
    // The start page and how a site is crawled: only for crawled sites.
    const crawled = !isApi && !isFeed;
    setHint(urlField, crawled ? urlHint : null);
    const help = urlField.querySelector(".hint-more");
    help.hidden = !crawled;
    site.showType();
    if (!crawled) {
      help.setAttribute("aria-expanded", "false");
      urlField.fmParts.help.hidden = true;
    }
    pagesField.fmParts.name.textContent = isApi || isFeed ? tx("Max items") : tx("Max pages");
    // At most 100 items of a feed are read: the top of the list.
    f.maxPages.max = isFeed ? 100 : 5000;
    const kind = isFeed ? "feed" : "other";
    const draft = sizingKind && kind !== sizingKind ? sizingDrafts[kind] : null;
    if (sizingKind && kind !== sizingKind) sizingDrafts[sizingKind] = { pages: f.maxPages.value, sync: f.sync.value };
    sizingKind = kind;
    if (draft) f.maxPages.value = draft.pages;
    else if (isFeed && Number(f.maxPages.value) > 100) f.maxPages.value = "100";
    // A feed read weekly would lose its items between reads: daily instead.
    const wanted = Number(draft ? draft.sync : f.sync.value);
    const sync = isFeed && wanted > FEED_MAX_SYNC_HOURS ? 24 : wanted;
    f.sync.replaceChildren(...syncOptions(sync, isFeed));
    f.sync.value = String(sync);
    apiBox.show(isApi);
    feedBox.show(isFeed);
    more.hidden = pushed;
    setHint(typeField, PUSHED_HINTS[f.type.value] ?? null);
  };
  f.type.addEventListener("change", showType);
  showType();
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const pushed = isPushed({ type: f.type.value });
          msg.replaceChildren();
          try {
            const created = await api("POST", "/sources", {
              name: f.name.value.trim(),
              // A feed has no description (the field is hidden and off): one typed for another type stays in the form.
              description: f.type.value === "suggestions" ? null : f.description.value.trim() || null,
              type: f.type.value,
              url: pushed ? null : f.url.value.trim(),
              // A feed's items are for everyone (the chooser is hidden).
              access: f.type.value === "suggestions" ? ["public"] : access.tags(),
              // No page limit for documents added by hand or by the API (the field is hidden and off): the server's own.
              ...(pushed ? {} : { maxPages: Number(f.maxPages.value) }),
              syncIntervalHours: pushed ? null : Number(f.sync.value) || null,
              ...(site.folders().length ? { leftOutFolders: site.folders() } : {}),
              ...(f.type.value === "api" ? { config: apiBox.value() } : {}),
              ...(f.type.value === "suggestions" ? { feed: feedBox.value() } : {}),
            });
            const chosen = use?.chosen() ?? [];
            // The source is there whatever an assistant answers: its row says so when nobody uses it.
            const given = await giveSource(created, chosen).then(() => true, () => false);
            dlg.close();
            // Verified answers and files are what such a source is for: their dialog opens by itself, on an empty source.
            if (created.type === "answers") answersDialog(created);
            else if (created.type === "manual") uploadDialog(created);
            else {
              added = created.id;
              done();
            }
            if (!given) toast(tx("“{0}” was added, but an assistant could not be given it: choose the assistant beside the source.", created.name), { tone: "warn" });
            else if (!pushed) sayReading(created.id, sentences(tx("“{0}” was added: its first read has started.", created.name), chosen.length ? usedBy(chosen) : null));
            else if (chosen.length) givenToast(created, chosen);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    typeField,
    field(tx("Name"), f.name),
    urlField,
    site.el,
    descriptionField,
    accessField,
    use?.el ?? null,
    apiBox.el,
    feedBox.el,
    more,
    apiBox.test,
    feedBox.test,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Add") }), { msg }),
  );
  guardUnsaved(form);
  // Adding and editing a source open at one size, whatever its type: the type chosen here can be an API, whose fields
  // go two to a row, and the same source does not change shape between Add and Edit.
  const dlg = modal(tx("Add knowledge"), form, { wide: true });
}

const SYNC_OPTIONS = [[0, tx("Only when I click Sync")], [6, tx("Every 6 hours")], [24, tx("Daily")], [168, tx("Weekly")]];
/** A feed's items show for 7 days after a read: the server wants it read again a day before (144 hours at most). */
const FEED_MAX_SYNC_HOURS = 144;
/** The choices of Keep in sync, the current one included; a feed is never read weekly. */
function syncOptions(current, feed) {
  const offered = feed ? SYNC_OPTIONS.filter(([v]) => v <= FEED_MAX_SYNC_HOURS) : SYNC_OPTIONS;
  const opts = offered.some(([v]) => v === (current ?? 0)) ? offered : [...offered, [current, plural(current, tx("Every hour"), tx("Every {0} hours", current))]];
  return opts.map(([v, t]) => h("option", { value: String(v), text: t }));
}
function syncSelect(current, feed = false) {
  const sel = h("select", { name: "syncIntervalHours" }, syncOptions(current, feed));
  sel.value = String(current ?? 0);
  return sel;
}

/**
 * What a save did: a new address or reading setting has the source read again, at once or after the read running now, and
 * a website's new address may leave documents outside, which are removed only once somebody confirms (1.0.59).
 */
function savedWords(saved, name) {
  const outside = saved.outside
    ? plural(
        saved.outside,
        tx("1 document is outside the new address: it stays as it is, and is deleted only if you confirm it here after the read."),
        tx("{0} documents are outside the new address: they stay as they are, and are deleted only if you confirm it here after the read.", fmtNumber(saved.outside)),
      )
    : null;
  if (saved.reread === "queued") return sentences(tx("Saved. The source is being read again."), outside);
  if (saved.reread === "after_current") return sentences(tx("Saved. The new read starts when the one running now ends."), outside);
  return tx("Source “{0}” saved at {1}.", name, clock());
}

function sourceEdit(s) {
  const f = {
    name: h("input", { name: "name", value: s.name, required: true, maxlength: 200 }),
    description: descriptionInput(s.description),
    // A site's or an API's address and size are needed (the field shows only for those).
    url: h("input", { name: "url", type: "url", maxlength: 2048, value: s.url ?? "", required: true }),
    maxPages: h("input", { name: "maxPages", type: "number", min: 1, max: 5000, step: 1, value: String(s.maxPages), required: true }),
    sync: syncSelect(s.syncIntervalHours, s.type === "suggestions"),
  };
  // A feed's items are public suggestions: no access to choose.
  const access = s.type === "suggestions" ? null : accessChooser(s.access, tx("Who can read it"));
  const msg = h("div");
  // The revision the page read: a save over a newer one is asked about first (see savedMeanwhile).
  const rev = { revision: s.revision };
  const crawled = !isPushed(s);
  const apiBox = s.type === "api" ? apiSettings(s, () => f.url.value.trim()) : s.type === "suggestions" ? feedSettings(s, () => f.url.value.trim()) : null;
  apiBox?.show(true);
  const sizing = crawled ? row(field(apiBox ? tx("Max items") : tx("Max pages"), f.maxPages), field(tx("Keep in sync"), f.sync)) : null;
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          try {
            // A feed shows no description: one it holds is left as it is, not sent back from a field nobody sees.
            const body = { name: f.name.value.trim(), ...(s.type === "suggestions" ? {} : { description: f.description.value.trim() || null }), access: access ? access.tags() : s.access };
            if (crawled) Object.assign(body, { url: f.url.value.trim(), maxPages: Number(f.maxPages.value), syncIntervalHours: Number(f.sync.value) || null });
            if (apiBox) body[s.type === "suggestions" ? "feed" : "config"] = apiBox.value();
            const saved = await savedMeanwhile("PATCH", `/sources/${s.id}`, body, rev, { ask: tx("Someone else saved this source meanwhile. Replace their version with yours? To see their changes, close this window and open the source again."), notSaved: tx("Not saved. To see their changes, close this window and open the source again.") }, msg);
            if (!saved) return;
            dlg.close();
            route();
            const [said, options] = [savedWords(saved, body.name), saved.outside ? { tone: "warn" } : {}];
            if (saved.reread) sayReading(s.id, said, options);
            else toast(said, options);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(tx("Name"), f.name),
    crawled ? field(tx("URL"), f.url) : null,
    // A feed's items are public suggestions: no description for search, no access tags.
    s.type === "suggestions" ? null : field(tx("Description (optional)"), f.description, DESCRIPTION_HINT()),
    access ? h("div", {}, access.el, h("p", { class: "muted small", style: "margin:4px 0 0", text: tx("A change applies to every stored document at once.") })) : null,
    apiBox?.el,
    // How many pages or items and how often: the first row of «Advanced settings», for every type (as when adding);
    // an API's or a feed's own folded settings follow, and its test comes last, when all is filled in.
    crawled ? advanced(sizing, apiBox?.more) : null,
    apiBox?.test,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }),
  );
  guardUnsaved(form);
  // The size of «Add knowledge», for every type.
  const dlg = modal(tx("Edit {0}", s.name), form, { wide: true });
}

const BODY_FORMATS = [["text", tx("Plain text")], ["markdown", tx("Markdown")], ["html", tx("HTML")]];
/** How a date with the year last (05/01/2026) is read. */
const DATE_ORDERS = [["dmy", tx("Day first (31/12/2026)")], ["mdy", tx("Month first (12/31/2026)")]];
const PAGINATION = [
  ["none", tx("None (one request)")],
  ["page", tx("Page number")],
  ["offset", tx("Offset")],
  ["cursor", tx("Cursor")],
  ["nextUrl", tx("Next page URL")],
];

/** Why reading an API failed, by the API's code (test preview; `seconds`: the test's time limit, when it ran out); null for an unknown code. */
function apiReadProblem(code, status, seconds) {
  switch (code) {
    case "http_error":
      if (status === 429 || status === 503) return tx("The API asked to wait (error {0}): try the test again later. A sync waits and tries again.", status);
      return status === 401 || status === 403
        ? tx("The API refused access (error {0}): check the headers with the API key or token.", status)
        : tx("The API answered with error {0}: check the address.", status ?? "?");
    case "not_json":
      return tx("The address did not return JSON: check that it is the API's address, not a web page.");
    case "unreachable":
      return tx("The API could not be reached: check the address.");
    case "timeout":
      return seconds ? tx("The API did not answer within {0} seconds, the longest a test waits. A sync waits longer.", seconds) : tx("The API did not answer in time.");
    case "blocked_address":
      return outboundProblem("blocked_address");
    case "items_not_found":
      return tx("No list was found at the items path: check it (leave it empty when the response is the list itself).");
    default:
      return null;
  }
}

/**
 * The hint of stored request headers: they cannot be read back, so it says which are set (the example stays the
 * placeholder), or that they must be entered again.
 */
function headersHint(c, fresh) {
  if (c.headersUnreadable) return h("span", { class: "bad", text: tx("Headers not readable: enter them again.") });
  return c.headerNames?.length ? tx("Configured: {0}. Leave empty to keep.", c.headerNames.join(", ")) : fresh;
}

/**
 * Settings of an API source: headers (write-only), where the items are, field mapping, body format,
 * templates and pagination, with a test that shows the first documents without saving.
 */
function apiSettings(s, currentUrl) {
  const c = s?.config ?? {};
  const fields = c.fields ?? {};
  const p = c.pagination ?? { type: "none" };
  const select = (options, value, name) => {
    const el = h("select", { name }, options.map(([v, t]) => h("option", { value: v, text: t })));
    el.value = value;
    return el;
  };
  const f = {
    headers: h("textarea", { name: "config.headers", class: "mono", rows: 2, value: "", placeholder: tx("e.g. {0}", '{ "Authorization": "Bearer …" }') }),
    itemsPath: h("input", { name: "config.itemsPath", class: "mono", value: c.itemsPath ?? "", placeholder: tx("e.g. {0}", "data.items") }),
    title: h("input", { name: "config.fields.title", class: "mono", value: fields.title ?? "", placeholder: tx("e.g. {0}", "title") }),
    body: h("input", { name: "config.fields.body", class: "mono", value: Array.isArray(fields.body) ? fields.body.join(", ") : (fields.body ?? ""), placeholder: tx("e.g. {0}", "body, summary") }),
    id: h("input", { name: "config.fields.id", class: "mono", value: fields.id ?? "", placeholder: tx("e.g. {0}", "id") }),
    url: h("input", { name: "config.fields.url", class: "mono", value: fields.url ?? "", placeholder: tx("e.g. {0}", "link") }),
    published: h("input", { name: "config.fields.published", class: "mono", value: fields.published ?? "", placeholder: tx("e.g. {0}", "date") }),
    modified: h("input", { name: "config.fields.modified", class: "mono", value: fields.modified ?? "", placeholder: tx("e.g. {0}", "updated_at") }),
    eventDate: h("input", { name: "config.fields.eventDate", class: "mono", value: fields.eventDate ?? "", placeholder: tx("e.g. {0}", "start_date") }),
    eventEnd: h("input", { name: "config.fields.eventEnd", class: "mono", value: fields.eventEnd ?? "", placeholder: tx("e.g. {0}", "end_date") }),
    eventsUrl: h("input", { name: "config.eventsUrl", type: "url", value: c.eventsUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/events") }),
    bodyFormat: select(BODY_FORMATS, c.bodyFormat ?? "text", "config.bodyFormat"),
    dateOrder: select(DATE_ORDERS, c.dateOrder ?? "dmy", "config.dateOrder"),
    template: h("textarea", { name: "config.template", class: "mono", rows: 3, value: c.template ?? "", placeholder: tx("e.g. {0}", "# {{title}}\n\n{{body}}") }),
    urlTemplate: h("input", { name: "config.urlTemplate", class: "mono", value: c.urlTemplate ?? "", placeholder: "" }),
    pagination: select(PAGINATION, p.type, "config.pagination.type"),
    // Empty: the server sends the parameter by the name its placeholder shows.
    param: h("input", { name: "config.pagination.param", class: "mono", value: p.param ?? "", "data-placeholder": "default" }),
    sizeParam: h("input", { name: "config.pagination.sizeParam", class: "mono", value: p.sizeParam ?? "", placeholder: tx("e.g. {0}", "per_page") }),
    size: h("input", { name: "config.pagination.size", type: "number", min: 1, max: 1000, step: 1, value: p.size ?? "" }),
    cursorPath: h("input", { name: "config.pagination.cursorPath", class: "mono", value: p.cursorPath ?? "", placeholder: tx("e.g. {0}", "meta.next_cursor") }),
    nextPath: h("input", { name: "config.pagination.nextPath", class: "mono", value: p.nextPath ?? "", placeholder: tx("e.g. {0}", "links.next") }),
  };
  const paramField = field(tx("Query parameter"), f.param);
  const sizeFields = row(field(tx("Page size parameter (optional)"), f.sizeParam), field(tx("Page size (optional)"), f.size, tx("A shorter page is the last one.")));
  const cursorField = field(tx("Cursor in the response"), f.cursorPath, tx("Dotted path of the next cursor."));
  const nextField = field(tx("Next page URL in the response"), f.nextPath, tx("Dotted path of the next page's address."));
  // Off while the form is for another type of source (show below); an edit form is always for an API.
  let active = true;
  const showPagination = () => {
    const t = f.pagination.value;
    paramField.hidden = !["page", "offset", "cursor"].includes(t);
    f.param.placeholder = { page: "page", offset: "offset", cursor: "cursor" }[t] ?? "";
    sizeFields.hidden = !["page", "offset", "cursor"].includes(t);
    cursorField.hidden = t !== "cursor";
    f.cursorPath.required = active && t === "cursor";
    nextField.hidden = t !== "nextUrl";
    f.nextPath.required = active && t === "nextUrl";
    // The fields of another kind of pagination are off too: a page size left from it does not block the save.
    for (const part of [paramField, sizeFields, cursorField, nextField]) applies(active && !part.hidden, part);
  };
  f.pagination.addEventListener("change", showPagination);
  showPagination();

  const value = () => {
    const opt = (k, el) => (el.value.trim() ? { [k]: el.value.trim() } : {});
    const body = csv(f.body.value);
    const t = f.pagination.value;
    const config = {
      itemsPath: f.itemsPath.value.trim(),
      fields: { title: f.title.value.trim(), body: body.length === 1 ? body[0] : body, ...opt("id", f.id), ...opt("url", f.url), ...opt("published", f.published), ...opt("modified", f.modified), ...opt("eventDate", f.eventDate), ...opt("eventEnd", f.eventEnd) },
      bodyFormat: f.bodyFormat.value,
      dateOrder: f.dateOrder.value,
      ...opt("template", f.template),
      ...opt("eventsUrl", f.eventsUrl),
      ...opt("urlTemplate", f.urlTemplate),
      pagination: {
        type: t,
        ...(["page", "offset", "cursor"].includes(t) ? { ...opt("param", f.param), ...opt("sizeParam", f.sizeParam), ...(f.size.value ? { size: Number(f.size.value) } : {}) } : {}),
        ...(t === "cursor" ? opt("cursorPath", f.cursorPath) : {}),
        ...(t === "nextUrl" ? opt("nextPath", f.nextPath) : {}),
      },
    };
    if (f.headers.value.trim()) config.headers = parseJson(f.headers.value, f.headers);
    return config;
  };

  const out = h("div", { "aria-live": "polite" });
  const testBtn = h("button", {
    class: "btn",
    type: "button",
    text: tx("Test the API"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        out.replaceChildren(h("p", { class: "muted", text: tx("Reading the API…") }));
        try {
          const r = await api("POST", "/sources/test-api", { url: currentUrl(), config: value(), ...(s ? { sourceId: s.id } : {}) });
          out.replaceChildren(
            h("p", { class: "small", text: plural(r.itemCount, tx("{0} item in the first page. The first documents, as they will be stored:", r.itemCount), tx("{0} items in the first page. The first documents, as they will be stored:", r.itemCount)) }),
            ...(r.documents.length
              ? r.documents.map((d) =>
                  h(
                    "div",
                    { class: "card", style: "margin-top:8px", dir: "auto" },
                    h("strong", { text: d.title }),
                    h("div", { class: "small muted", text: [d.url, d.published && tx("published {0}", d.published), d.eventStart && tx("event {0}", d.eventEnd ? `${d.eventStart} – ${d.eventEnd}` : d.eventStart), `id: ${d.externalId}`].filter(Boolean).join(" · ") }),
                    h("pre", { style: "white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto", text: d.content }),
                  ),
                )
              : [h("p", { class: "muted", text: tx("No item yields a document: check the title and content fields.") })]),
          );
        } catch (err) {
          // The API's own code when it gives one; servers before 1.0.42 only say "could not read the API: …".
          const d = err.details && !Array.isArray(err.details) ? err.details : {};
          const why = apiReadProblem(d.code ?? d.reason, d.status, d.seconds) ?? (/^could not read the API/.test(err.message ?? "") ? tx("The API could not be read.") : null);
          out.replaceChildren(why ? h("div", { class: "notice error", role: "alert" }, why, technicalDetails(err.message)) : errorNotice(err, el.closest("form") ?? undefined));
        }
      }),
  });

  // Dates, events, templates and pages: filled in where the product knows them, and folded in the form's «Advanced
  // settings», after how many items and how often (sourceForm).
  const more = h(
    "div",
    { class: "ks-more", style: "display:contents" },
    row(field(tx("ID field (optional)"), f.id, tx("A stable key of each item. Without it, title and date identify the item.")), field(tx("URL field (optional)"), f.url)),
    row(field(tx("Publication date field (optional)"), f.published), field(tx("Last update field (optional)"), f.modified)),
    row(
      field(
        tx("Event date field (optional)"),
        f.eventDate,
        tx("For events: the field with the event's date, or its first and last day (2026-12-19, 19 dicembre 2026, Sat, Dec 19 2026 - Sun, Dec 20 2026). The assistant can then list and count the events of a period."),
      ),
      field(tx("Event end field (optional)"), f.eventEnd, tx("When the API gives the event's last day in a field of its own.")),
    ),
    field(tx("Events page (optional)"), f.eventsUrl, tx("The site's page that lists all events: the assistant gives it when a period has more events than it lists.")),
    field(
      tx("Date order"),
      f.dateOrder,
      tx("How a date with the year last is read, e.g. 05/01/2026. ISO dates (2026-01-05) and Unix times are read either way. A date inside other text (Thu, 01/15/2026 - 11:40) is read when it is the only one there."),
    ),
    row(field(tx("Content format"), f.bodyFormat), field(tx("URL template (optional)"), f.urlTemplate, tx("For items without their own address, e.g. {0}", "https://example.com/news/{{id}}"))),
    field(tx("Document template (optional)"), f.template, tx("The document text, with {{field}} placeholders (dotted paths allowed); {{field|url}} reads a field as a link, without HTML. Empty: the title, then the content fields.")),
    field(tx("Pagination"), f.pagination),
    paramField,
    sizeFields,
    cursorField,
    nextField,
  );
  // The test after everything it reads (the folded settings too), before the form's buttons.
  const test = h("div", { class: "ks-test", style: "display:grid;gap:var(--space-3)" }, h("div", { class: "row" }, testBtn), out);
  const el = h(
    "fieldset",
    { class: "box" },
    h("legend", { text: tx("API settings") }),
    h("p", { class: "muted small", style: "margin:0", text: tx("Only GET requests are supported. Put the authentication (API key, bearer token) in the headers.") }),
    field(tx("Headers (optional)"), f.headers, headersHint(c, tx("JSON, stored encrypted: for example an API key or bearer token. Never shown again after saving."))),
    field(tx("Items path (optional)"), f.itemsPath, tx("Empty: the response is the list itself.")),
    row(field(tx("Title field"), f.title), field(tx("Content fields"), f.body, tx("One or more, comma-separated, joined in this order."))),
  );
  return {
    el,
    value,
    /** Its folded settings, for the form's «Advanced settings» after how many items and how often. */
    more,
    /** Its test, for the form to put after «Advanced settings». */
    test,
    /** Shown (and its fields checked) only for API sources. */
    show(on) {
      el.hidden = !on;
      more.hidden = !on;
      test.hidden = !on;
      applies(on, el, more);
      f.title.required = on;
      f.body.required = on;
      active = on;
      showPagination();
    },
  };
}

/** Why an item of a feed is not used, by the API's code. */
const FEED_SKIPS = {
  no_text: tx("no text"),
  too_short: tx("shorter than 3 characters"),
  too_long: tx("longer than 120 characters"),
  personal_data: tx("looks like personal data"),
  duplicate: tx("listed already"),
};

/**
 * Settings of a feed of suggested questions: headers (write-only), where the items are, which fields hold the
 * text, language, rank, page and id, the language of items without one, the next page; with a test that shows
 * the first items by rank and why any would be skipped. Defaults read a content_feed feed.
 */
function feedSettings(s, currentUrl) {
  const c = s?.feed ?? {};
  const fields = c.fields ?? {};
  const next = c.pagination?.type === "nextUrl" ? (c.pagination.nextPath ?? "") : s ? "" : "next";
  const input = (name, value, placeholder) => h("input", { name, class: "mono", value: value ?? "", placeholder: placeholder ? tx("e.g. {0}", placeholder) : "" });
  const f = {
    headers: h("textarea", { name: "feed.headers", class: "mono", rows: 2, value: "", placeholder: tx("e.g. {0}", '{ "X-Content-Feed-Key": "…" }') }),
    itemsPath: input("feed.itemsPath", c.itemsPath ?? "items", "items"),
    text: input("feed.fields.text", fields.text ?? "title", "title"),
    language: input("feed.fields.language", fields.language ?? "lang", "lang"),
    rank: input("feed.fields.rank", fields.rank ?? "data.rank", "data.rank"),
    url: input("feed.fields.url", fields.url ?? "data.target.url", "data.target.url"),
    id: input("feed.fields.id", fields.id ?? "id", "id"),
    fallback: input("feed.language", c.language ?? "", ""),
    nextPath: input("feed.pagination.nextPath", next, "next"),
  };
  f.fallback.maxLength = 3;
  const value = () => {
    const feed = {
      itemsPath: f.itemsPath.value.trim(),
      fields: { text: f.text.value.trim(), language: f.language.value.trim(), rank: f.rank.value.trim(), url: f.url.value.trim(), id: f.id.value.trim() },
      ...(f.fallback.value.trim() ? { language: f.fallback.value.trim().toLowerCase() } : {}),
      pagination: f.nextPath.value.trim() ? { type: "nextUrl", nextPath: f.nextPath.value.trim() } : { type: "none" },
    };
    if (f.headers.value.trim()) feed.headers = parseJson(f.headers.value, f.headers);
    return feed;
  };
  const out = h("div", { "aria-live": "polite" });
  const testBtn = h("button", {
    class: "btn",
    type: "button",
    text: tx("Test the feed"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        out.replaceChildren(h("p", { class: "muted", text: tx("Reading the feed…") }));
        try {
          const r = await api("POST", "/sources/test-feed", { url: currentUrl(), feed: value(), ...(s ? { sourceId: s.id } : {}) });
          out.replaceChildren(
            h("p", { class: "small", text: plural(r.itemCount, tx("{0} item read. The first, by rank:", r.itemCount), tx("{0} items read. The first, by rank:", r.itemCount)) }),
            r.items.length
              ? h(
                  "table",
                  { class: "stacked" },
                  headRow(tx("Rank"), tx("Suggested question"), tx("Language"), ""),
                  h(
                    "tbody",
                    {},
                    r.items.map((i) =>
                      h(
                        "tr",
                        {},
                        h("td", { "data-label": tx("Rank"), text: String(i.rank) }),
                        h("td", { dir: "auto", "data-label": tx("Suggested question"), text: i.text || "—" }),
                        h("td", { "data-label": tx("Language"), text: i.language }),
                        h("td", {}, i.skipped ? h("span", { class: "badge warn", text: tx("Skipped: {0}", FEED_SKIPS[i.skipped] ?? i.skipped) }) : h("span", { class: "badge ok", text: tx("Used") })),
                      ),
                    ),
                  ),
                )
              : h("p", { class: "muted", text: tx("The feed has no items.") }),
          );
        } catch (err) {
          const d = err.details && !Array.isArray(err.details) ? err.details : {};
          const why = apiReadProblem(d.code ?? d.reason, d.status, d.seconds);
          out.replaceChildren(why ? h("div", { class: "notice error", role: "alert" }, why, technicalDetails(err.message)) : errorNotice(err, el.closest("form") ?? undefined));
        }
      }),
  });
  // Filled in for a content_feed feed: folded in the form's «Advanced settings», after how many items and how often.
  const more = h(
    "div",
    { class: "ks-more", style: "display:contents" },
    row(field(tx("Language field (optional)"), f.language), field(tx("Language of items without one (optional)"), f.fallback, tx("Empty: the installation's language."))),
    row(field(tx("Rank field (optional)"), f.rank, tx("Lower first. Empty: the order of the list.")), field(tx("Page field (optional)"), f.url, tx("The page that should answer the question: the check of the sources notes whether the answer quotes it."))),
    row(field(tx("ID field (optional)"), f.id), field(tx("Next page URL in the response (optional)"), f.nextPath, tx("Empty: one request."))),
  );
  const test = h("div", { class: "ks-test", style: "display:grid;gap:var(--space-3)" }, h("div", { class: "row" }, testBtn), out);
  const el = h(
    "fieldset",
    { class: "box" },
    h("legend", { text: tx("Feed settings") }),
    h("p", { class: "muted small", style: "margin:0", text: tx("At most 100 items are read, by rank. An item shows only while the assistant's sources answer it. A feed that fails or answers an empty list keeps its last items for 7 days.") }),
    field(tx("Headers (optional)"), f.headers, headersHint(c, tx("JSON, stored encrypted: for example an access key. Never shown again after saving."))),
    row(field(tx("Items path (optional)"), f.itemsPath, tx("Empty: the response is the list itself.")), field(tx("Text field"), f.text, tx("The phrase visitors see."))),
  );
  return {
    el,
    value,
    /** Its folded settings, for the form's «Advanced settings» after how many items and how often. */
    more,
    /** Its test, for the form to put after «Advanced settings». */
    test,
    /** Shown (and its fields checked) only for feeds. */
    show(on) {
      el.hidden = !on;
      more.hidden = !on;
      test.hidden = !on;
      applies(on, el, more);
      f.text.required = on;
    },
  };
}

/** Why one uploaded file was not added, by the API's code (file_type, file_too_large…); null for an unknown code. */
function uploadProblem(r) {
  switch (r.code) {
    case "file_type":
      return tx("This kind of file is not accepted, or its content does not match its name.");
    case "file_empty":
      return tx("The file is empty.");
    case "file_unreadable":
      return tx("The file could not be read: it may be damaged or protected by a password, or have no text in it.");
    case "file_too_large":
      // The limits themselves (`pageLimits`) are in the server's words under Technical details.
      if (r.pageLimits) return tx("The file has too much content to read whole: split it into smaller files.");
      return r.limit ? tx("The file is too large (at most {0}).", fmtBytes(r.limit)) : tx("The file is too large.");
    case "busy":
      return tx("The server is busy. Try again in a moment.");
    default:
      return null;
  }
}

/** The «Result» of a file read whose document was left out of the answers earlier: that they do not use it, and the way back (`used`: taken). */
function leftOutFile(s, r, used) {
  const cell = h("td", { "data-label": tx("Result"), "aria-live": "polite" });
  const use = safely(async () => {
    await api("DELETE", `/sources/${s.id}/left-out?${new URLSearchParams({ documentId: r.documentId })}`);
    // As tall as with its button: the next file does not come up under the hand.
    const [row, height] = [cell.parentElement, cell.offsetHeight];
    const tall = row.offsetHeight;
    cell.style.height = `${height}px`;
    cell.replaceChildren(h("span", { class: "badge ok", text: tx("saved") }), h("div", { class: "small", tabindex: "-1", text: tx("The answers use it again.") }));
    cell.lastChild.focus();
    // On a phone its head says less now too (lib/foldRows.js, as soon as this code ends).
    await null;
    cell.style.height = `${height + tall - row.offsetHeight}px`;
    used();
  });
  cell.append(
    h("span", { class: "badge warn", text: tx("saved, not used") }),
    // On a phone its row opens by itself: the way back is in it.
    h("div", { class: "small", "data-waits": "", text: tx("This document had been left out of the answers, and stays out.") }),
    h("button", { class: "btn small status-line", type: "button", onclick: use }, tx("Use again"), srOnly(` «${r.name}»`)),
  );
  return cell;
}

/** What one upload may carry (POST /sources/{id}/files): files, bytes in all, and bytes of one file. */
const MB = 1024 * 1024;
const FILES_AT_ONCE = 25;
const BYTES_AT_ONCE = 100 * MB;
const FILE_BYTES = 20 * MB;

function uploadDialog(s) {
  const input = h("input", { type: "file", multiple: true, accept: ".pdf,.docx,.md,.markdown,.txt,.html,.htm,.csv,.json" });
  // What Upload does not send, said under the field with the focus on it, as any refused control (lib/ui.js, "invalid").
  const wrongWith = (files) => {
    const n = files.length;
    const large = files.filter((f) => f.size > FILE_BYTES).map((f) => f.name);
    const all = files.reduce((sum, f) => sum + f.size, 0);
    if (!n || n > FILES_AT_ONCE) return !n ? tx("Choose one or more files.") : tx("At most {0} files at a time: {1} are chosen.", FILES_AT_ONCE, fmtNumber(n));
    if (large.length) return tx("Files over {0} are not accepted: {1}", fmtBytes(FILE_BYTES), large.slice(0, 3).join(", ") + (large.length > 3 ? ", …" : ""));
    // Rounded up: never «at most 100 MB: 100 MB are chosen».
    return all > BYTES_AT_ONCE ? tx("At most {0} at a time: the files chosen are {1} in all.", fmtBytes(BYTES_AT_ONCE), fmtBytes(Math.ceil(all / MB) * MB)) : "";
  };
  const checkFiles = () => input.setCustomValidity?.(wrongWith([...(input.files ?? [])]));
  checkFiles();
  input.addEventListener("change", () => {
    checkFiles();
    if (!input.files.length) return;
    // Too many or too large: said as soon as they are chosen, once this same event has taken the mark of the choice before.
    setTimeout(() => {
      if (input.validity.valid) return;
      markField(input, input.validationMessage);
      announce(input.validationMessage);
    });
  });
  // The files with their results in the body, under the field; the foot says only how it went, or what failed.
  const out = h("div");
  const msg = h("div", { "aria-live": "polite" });
  // The upload running now. The window may be closed meanwhile: it goes on, and a message on the page says how it went.
  let reading = false;
  const foot = formActions(h("button", { class: "btn primary", type: "submit", text: tx("Upload") }), { msg });
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const fd = new FormData();
          for (const file of input.files) fd.append("file", file);
          reading = true;
          // The files are sent: from here the button at the foot takes nothing back, it closes the window, also while they
          // are read (data-reads: not held off as what changes the form).
          const leave = foot.querySelector(".btn:not(.primary)");
          leave.textContent = tx("Close");
          leave.dataset.reads = "";
          out.replaceChildren();
          msg.replaceChildren(
            h("p", { class: "muted", text: plural(input.files.length, tx("Reading {0} file…", input.files.length), tx("Reading {0} files…", input.files.length)) }),
            h("p", { class: "muted small", text: tx("This window can be closed; keep the console open until the reading ends.") }),
          );
          try {
            const { results } = await api("POST", `/sources/${s.id}/files`, fd);
            const read = results.filter((r) => !r.error).length;
            const left = results.length - read;
            // Read, but left out of the answers earlier: said, or «read» would seem to be enough.
            let unused = results.filter((r) => r.leftOut).length;
            const allRead = () =>
              unused
                ? h("div", { class: "notice warn", role: "status", text: plural(unused, tx("The answers do not use 1 of the files read: the list above says which."), tx("The answers do not use {0} of the files read: the list above says which.", fmtNumber(unused))) })
                : notice(plural(read, tx("1 file read."), tx("{0} files read.", read)));
            const used = () => {
              unused--;
              if (!left) msg.replaceChildren(allRead());
            };
            msg.replaceChildren(
              !left
                ? allRead()
                : notice(
                    !read
                      ? tx("No file was read: the list above says why.")
                      : left === 1
                        ? plural(read, tx("1 of {0} files read: the list above says why the other one was not.", results.length), tx("{0} of {1} files read: the list above says why the other one was not.", read, results.length))
                        : plural(read, tx("1 of {0} files read: the list above says why the others were not.", results.length), tx("{0} of {1} files read: the list above says why the others were not.", read, results.length)),
                    true,
                  ),
            );
            out.replaceChildren(
              h(
                "table",
                { class: "stacked" },
                headRow(tx("File"), tx("Result"), tx("Title")),
                h(
                  "tbody",
                  {},
                  results.map((r) =>
                    h(
                      "tr",
                      {},
                      // A name breaks only where it does not fit, not to make room for the technical details.
                      h("td", { dir: "auto", "data-label": tx("File"), style: "overflow-wrap:break-word", text: r.name }),
                      r.leftOut
                        ? leftOutFile(s, r, used)
                        : h(
                            "td",
                            { "data-label": tx("Result") },
                            r.error
                              ? h("div", { class: "bad" }, uploadProblem(r) ?? tx("This file could not be added."), uploadProblem(r) && !r.pageLimits ? null : technicalDetails(r.error))
                              : h("span", { class: "badge ok", text: r.changed ? tx("saved") : tx("unchanged") }),
                          ),
                      h("td", { class: "small muted", dir: "auto", "data-label": r.title ? tx("Title") : "", text: r.title ?? "" }),
                    ),
                  ),
                ),
              ),
            );
            if (!dlg.open) closedMeanwhile(read, results.length, unused);
          } catch (err) {
            if (dlg.open) msg.replaceChildren(errorNotice(err));
            else toast(tx("Upload to “{0}” failed: {1}", s.name, errorText(err)), { tone: "warn", until: "closed" });
          } finally {
            reading = false;
          }
        }),
    },
    field(tx("Files"), input, tx("PDF, Word (.docx), Markdown, HTML, text, CSV or JSON: at most {0} files and {1} at a time, up to {2} each. A file with the same name replaces the earlier version. Scanned PDFs need OCR first.", FILES_AT_ONCE, fmtBytes(BYTES_AT_ONCE), fmtBytes(FILE_BYTES))),
    out,
    foot,
  );
  const dlg = modal(tx("Upload to {0}", s.name), form, { wide: true });
  dlg.addEventListener("close", () => {
    if (reading) toast(tx("The upload to “{0}” goes on: a message will say how it went.", s.name), { tone: "info" });
    route();
  });
  /**
   * Read with this window closed: how it went, and the list counts the files again. The files not read, and those the
   * answers do not use (left out earlier), are one press away, and nowhere else: that message stays until it is closed;
   * that all were read, until the page has been in front.
   */
  const closedMeanwhile = (read, all, unused) => {
    const look = read < all || unused > 0;
    const listAgain = () => /^#\/knowledge\b/.test(location.hash) && redrawLater(300);
    const said = plural(all, tx("Upload to “{0}”: {1} of 1 file read.", s.name, read), tx("Upload to “{0}”: {1} of {2} files read.", s.name, read, all));
    toast(unused ? `${said} ${plural(unused, tx("The answers do not use 1 of them."), tx("The answers do not use {0} of them.", fmtNumber(unused)))}` : said, {
      tone: look ? "warn" : "ok",
      until: look ? "closed" : "seen",
      action: look ? { label: tx("See the results"), run: () => modal(tx("Upload to {0}", s.name), h("div", { style: "display:grid;gap:1rem" }, out, msg), { wide: true }).addEventListener("close", listAgain) } : null,
    });
    listAgain();
  };
}

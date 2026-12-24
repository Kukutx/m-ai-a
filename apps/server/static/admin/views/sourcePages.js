// ------------------------------------------------------------------ a source's documents: read, left out of the answers, used again
import { allowed } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { address, api, ApiError, ask, busySubmit, confirmAction, deleteItem, errorNotice, fmtDate, fmtNumber, guardUnsaved, h, headRow, helpLine, helpToggle, icon, markField, modal, present, rowMenu, safely, signedInHere, srOnly, viewerZone, shortWhen } from "../lib/ui.js";
import { filterField, filterPanel } from "../lib/filters.js";
import { field, row } from "../lib/form.js";
import { loadMarkdown, pageNodes } from "../lib/markdown.js";
import { route } from "../lib/nav.js";
import { sentences } from "../lib/readiness.js";
import { clock, dropToast, toast } from "../lib/saving.js";

/** Rows asked at a time, and how long the search waits for the next letter. */
const PAGE = 100;
const SEARCH_WAIT_MS = 250;
/** How often a read of the source under way is asked about, while its documents are open. */
const READ_EVERY_MS = 3000;

/** Days of answers in which the citations of each document are counted. */
const PERIODS = () => [["30", tx("Last 30 days")], ["90", tx("Last 90 days")], ["365", tx("Last 12 months")]];
const PERIOD = "90";

/** Why a folder was refused (the server's `details.reason`), and what to do. */
const folderProblem = (reason) =>
  ({
    not_a_folder: tx("Enter a folder of the site, such as /archive/, or its address."),
    is_a_page: tx("This is the address of one page: choose «Do not use» beside it in the list of documents."),
    other_site: tx("This address is of another site."),
    whole_site: tx("This is the whole site: to stop using it, delete the source."),
    holds_start: tx("Every sync starts from an address in this folder, so it has to be read."),
    nothing_left: tx("No document would be left: to stop using the site, delete the source."),
    too_long: tx("This address is too long."),
    too_many: tx("This source already leaves out as many folders as it can: use one of them again first."),
  })[reason] ?? null;

/** A path of the site as a person reads it; its first page by the site's name. */
const pathOf = (url) => {
  try {
    const u = new URL(url);
    return u.pathname === "/" && !u.search ? u.host : decodeURIComponent(u.pathname) + u.search;
  } catch {
    return url;
  }
};
/** A title in a notice: its beginning, when it is long. */
const short = (title) => (title.length > 60 ? `${title.slice(0, 58).replace(/\s+\S*$/, "")}…` : title);
const day = (s) => new Date(s).toLocaleDateString(LANG, { day: "numeric", month: "numeric", year: "numeric" });
const documents = (n) => plural(n, tx("1 document"), tx("{0} documents", fmtNumber(n)));
const notUsed = (n) => plural(n, tx("1 not used"), tx("{0} not used", fmtNumber(n)));
const oneByOne = (n) => (n ? plural(n, tx("1 document left out by itself stays out."), tx("{0} documents left out by themselves stay out.", fmtNumber(n))) : null);
const underWay = (source) => source?.status === "queued" || source?.status === "running";
/** Not theirs to read (a source kept for some, or of sites they do not work on), or deleted meanwhile. */
const notTheirs = (err) => err instanceof ApiError && err.status === 404;

/** Why a document is out, when nobody chose this very one: the page moved here, or its address was left out already. No other source is told of: not everybody may open it. */
const whyOut = (p) => (p.movedFrom ? tx("It was at {0} before.", pathOf(p.movedFrom)) : p.byAddress ? tx("The page at this address was already left out of the answers.") : null);

/**
 * The documents of a source: what the assistant has read of each, and which ones the answers use. Three views in one
 * dialog (the list, one document's text, the folders of the site); the list stays as it was while another is open, with
 * its search and what is typed in the form under it. The window keeps its place and its size in all of them (admin.css).
 * `text`: a document already read here (the server's), whose text opens first: from the details of an answer given at
 * `answeredAt`. The list is read once it is asked for.
 */
export async function sourcePagesDialog(s, { text = null, answeredAt = null } = {}) {
  const list = h("div", { hidden: !!text });
  const other = h("div", { hidden: true });
  const dlg = modal(tx("{0} · documents", s.name), h("div", { class: "sp" }, list, other), { wide: true });
  dlg.classList.add("sp-dialog", "dlg-alone");
  // The list of sources counts what is not used: drawn again once something changed here.
  let touched = false;
  dlg.addEventListener("close", () => touched && !text && route());
  /** Crawled and API sources are read again at every sync; files and pushed documents are not. */
  const synced = s.type !== "manual";
  /** Its documents are the pages of a site, each at an address of its own. */
  const site = ["website", "sitemap", "url"].includes(s.type);

  let items = [];
  let total = 0;
  let pages = 0;
  let leftOut = 0;
  let canChange = false;
  /** The period the citations are counted in, with its answers (the server's `cited`). */
  let cited = null;
  let zone = viewerZone();
  let folders = s.leftOutFolders?.length ?? 0;
  let asked = 0;
  /** The list was read once; why the last search was not answered; a read of the source under way, and one ended since. */
  let loaded = false;
  let problem = null;
  let reading = false;
  let older = false;
  /** Folders left out here that hold no document: perhaps written wrong. */
  const nothingIn = new Set();

  const search = h("input", { type: "search", placeholder: tx("Title or address"), maxlength: 200 });
  const show = h("select", {}, h("option", { value: "all", text: tx("All") }), h("option", { value: "used", text: tx("In use") }), h("option", { value: "left_out", text: tx("Not used") }), h("option", { value: "cited", text: tx("Cited, the most cited first") }), h("option", { value: "never_cited", text: tx("Never cited") }));
  const period = h("select", {}, PERIODS().map(([value, text]) => h("option", { value, text, selected: value === PERIOD })));
  const foldersBtn = h("button", { class: "btn", type: "button", hidden: true, onclick: safely(() => openFolders()) });
  // On a phone the two choices are behind «Filters», beside the search, as on the console's pages.
  const choices = h("div", { class: "filter-panel" }, filterField(tx("Show"), show), filterField(tx("Answers"), period));
  const panel = filterPanel(choices);
  const top = h("div", { class: "row sp-top" }, h("div", { class: "row filters sp-filters" }, filterField(tx("Search titles and addresses"), search, { short: true }), choices, panel.button), foldersBtn);
  // One line over the list (two on a phone), always there: the list under it moves for nothing that is said. The rest is behind its «?».
  const count = h("span", { "aria-live": "polite" });
  const cites = h("span", { class: "sp-beside" });
  const beside = h("span", { class: "sp-beside" });
  const help = helpToggle("", { tag: "div", cls: "small muted sp-help" });
  const line = h("p", { class: "small muted sp-line", tabindex: "-1" }, count, cites, beside, help.button);
  const failed = h("div", { hidden: true });
  const rows = h("tbody");
  const table = h("table", { class: "stacked fit" }, headRow(tx("Title"), tx("Cited"), tx("Updated"), ""), rows);
  const empty = h("p", { class: "muted" });
  const moreBtn = h("button", { class: "btn", type: "button", text: tx("Show more"), onclick: safely(() => load(false)) });

  const filtered = () => !!search.value.trim() || show.value !== "all";
  /** Whether the period starts at the first message there is, on a later day than the first one asked for. */
  const startsLate = () => {
    const second = new Date(cited.to);
    second.setDate(second.getDate() - cited.days + 2);
    second.setHours(0, 0, 0, 0);
    return !cited.keptDays && Date.parse(cited.from) >= second.getTime();
  };

  /** Beside the count: that the source is being read, or that the list is older than that read. */
  const besideCount = () => {
    if (reading) return tx("Being read now…");
    return older ? h("button", { class: "link-btn", type: "button", text: tx("Update the list"), onclick: safely(again) }) : null;
  };
  /** Else how many answers cite the source, but not beside what a search found: there it only keeps its room (admin.css). */
  const citesText = () => {
    if (!pages || !cited) return "";
    return cited.answers
      ? plural(cited.citing, tx("Source cited in 1 answer out of {0}", fmtNumber(cited.answers)), tx("Source cited in {0} answers out of {1}", fmtNumber(cited.citing), fmtNumber(cited.answers)))
      : tx("No answers to count");
  };

  const drawCounts = () => {
    count.textContent = problem || !pages ? "" : filtered() ? plural(total, tx("1 document found"), tx("{0} documents found", fmtNumber(total))) : [documents(pages), leftOut ? notUsed(leftOut) : null].filter(Boolean).join(" · ");
    beside.replaceChildren(...present(besideCount()));
    cites.textContent = citesText();
    cites.classList.toggle("sp-held", !!(reading || older || problem || filtered()));
    line.hidden = !pages && !reading && !older;
    help.button.hidden = !pages;
    const about = [
      cited &&
        sentences(
          cited.answers
            ? tx("Answers from {0} to {1}: {2}. Answers that cite this source: {3}.", day(cited.from), day(cited.to), fmtNumber(cited.answers), fmtNumber(cited.citing))
            : tx("No answers from {0} to {1}: there is nothing to count.", day(cited.from), day(cited.to)),
          cited.answers && startsLate() ? tx("There are no answers before {0}.", day(cited.from)) : null,
          cited.yourSites ? tx("Only the answers given on your sites count.") : null,
          cited.keptDays ? plural(cited.keptDays, tx("Conversations are kept for 1 day."), tx("Conversations are kept for {0} days.", fmtNumber(cited.keptDays))) : null,
          tx("Never cited does not mean useless: perhaps nobody has asked about it yet."),
        ),
      site &&
        sentences(
          tx("Pages not used stay out for good, also when their text or address changes."),
          tx("They stay out of sources added later too, when whoever left them out works on every site. An address with something else after its «?» (such as ?lang=en) is another page: leave it out as well if the answers should not use it."),
        ),
    ];
    help.text.replaceChildren(...present(about).map((text) => h("p", { text })));
    // A source with nothing in it has nothing to look for.
    top.hidden = !pages && !folders;
    failed.hidden = !problem;
    table.hidden = !!problem || !items.length;
    empty.hidden = !!problem || items.length > 0;
    empty.textContent = !pages || !filtered() ? tx("No documents.") : search.value.trim() ? tx("No document has all these words in its title or address. The text of the documents is not searched.") : tx("No document matches.");
    moreBtn.hidden = !!problem || items.length >= total;
    foldersBtn.textContent = folders ? tx("Folders not used: {0}", fmtNumber(folders)) : tx("Do not use a folder");
  };

  /** Under a document's title: that answers do not use it, and why when it is not simply left out itself; or that they use it again, since here. */
  const stateOf = (p) => {
    if (!p.leftOut) {
      if (!p.again) return null;
      return h("div", { class: "sp-state" }, p.id ? h("span", { class: "badge ok", text: tx("in use") }) : h("span", { class: "small muted", text: tx("No longer at its source. If it comes back, the answers use it.") }));
    }
    const why = p.leftOut === "folder" ? tx("The folder {0} is not used.", p.folder ?? "") : !p.id ? tx("No longer at its source. If it comes back, it stays out of the answers.") : whyOut(p);
    return h("div", { class: "sp-state" }, h("span", { class: "badge warn", text: tx("not used") }), why ? h("span", { class: "small muted", text: why }) : null);
  };

  const timesCited = (p) => (p.citedBy === null ? null : p.citedBy ? plural(p.citedBy, tx("in 1 answer"), tx("in {0} answers", fmtNumber(p.citedBy))) : tx("never"));
  /** How many answers cite a document, and the last one's day; for one that had less time to be cited, since when. */
  const citedOf = (p) => {
    if (p.citedBy === null) return ["—"];
    const since = !p.citedBy && cited && Date.parse(p.addedAt) > Date.parse(cited.from) ? tx("added on {0}", day(p.addedAt)) : null;
    const last = p.lastCitedAt ? tx("last on {0}", day(p.lastCitedAt)) : since;
    return present(h("div", { text: timesCited(p) }), last ? h("div", { class: "muted", text: last }) : null);
  };

  /** The button that leaves a document out or uses it again; none while its folder leaves it out. */
  const useButton = (p, words, done) =>
    !canChange || p.leftOut === "folder" || (!p.id && !p.leftOut)
      ? null
      : h("button", { class: `btn${words.small ? " small" : ""}`, type: "button", "data-use": "", onclick: safely(() => change(p, !p.leftOut, done)) }, p.leftOut ? words.use : words.leave, words.small ? srOnly(` «${p.title}»`) : null);

  /** Moves what the window holds up from under the notice, as far as this button is covered by it. */
  const uncover = (control) => {
    const [button, notice] = [control, dlg.querySelector(".toast-host:not([hidden])")].map((el) => el?.getBoundingClientRect());
    if (button?.height && notice?.height && button.bottom > notice.top && button.top < notice.bottom && button.right > notice.left && button.left < notice.right) body().scrollTop += button.bottom - notice.top + 8;
  };

  /** Runs what draws a row again, keeping its button where it is on the screen as far as the view scrolls: the next press is on the same row. */
  const steady = async (row, draw) => {
    const top = () => row?.querySelector("[data-use]")?.getBoundingClientRect().top;
    const was = top();
    await draw();
    const is = top();
    if (was !== undefined && is !== undefined) body().scrollTop += is - was;
  };

  /** How each document's row is drawn again. */
  const drawn = new WeakMap();
  const rowOf = (p) => rows.querySelector(`[data-id="${CSS.escape(p.id ?? p.externalId)}"]`);
  const docRow = (p) => {
    const tr = h("tr", { "data-id": p.id ?? p.externalId });
    const draw = () => {
      // The button pressed is drawn again (with its other word): the focus stays on it.
      const held = tr.contains(document.activeElement);
      const reading = held && document.activeElement.matches("[data-read]");
      const use = useButton(p, { small: true, leave: tx("Do not use"), use: tx("Use again") }, (others) => steady(tr, () => [others, draw].forEach((f) => f())));
      // Nothing to press any more: its place stays, so the next row does not come up under the hand.
      const gone = p.again && !p.id ? h("span", { class: "btn small sp-gone", "aria-hidden": "true", "data-use": "", text: tx("Use again") }) : null;
      const del = p.id && canChange ? { glyph: "trash", label: tx("Delete"), danger: true, run: (trigger) => safely(() => remove(p, tr))({ currentTarget: trigger }) } : null;
      tr.replaceChildren(
        // Its title opens the text, as «Read» does for whoever uses the keyboard; on a phone it opens the row.
        h("td", { dir: "auto" }, h("strong", { class: `sp-title${p.id ? " sp-opens" : ""}`, text: p.title, onclick: p.id ? (e) => e.currentTarget.closest(".row-head") || safely(() => openText(p, draw))({}) : null }), p.url ? h("div", { class: "small muted sp-addr" }, p.id ? h("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, address(pathOf(p.url))) : address(pathOf(p.url))) : null, stateOf(p)),
        h("td", { class: "small", "data-label": tx("Cited"), "data-short": timesCited(p) }, ...citedOf(p)),
        h("td", { class: "small", "data-label": tx("Updated") }, shortWhen(p.updatedAt)),
        h("td", { class: "row keep-line" }, ...present(p.id ? h("button", { class: "btn small", type: "button", "data-read": "", onclick: safely(() => openText(p, draw)) }, tx("Read"), srOnly(` «${p.title}»`)) : null, use, gone, del ? rowMenu(tx("More actions for {0}", p.title), [del]) : null)),
      );
      if (!held) return;
      const to = (reading ? tr.querySelector("[data-read]") : use) ?? tr.querySelector(".sp-title");
      if (!to.matches("button")) to.tabIndex = -1;
      to.focus({ preventScroll: true });
    };
    draw();
    drawn.set(p, draw);
    return tr;
  };

  /**
   * Leaves a document out, or uses it again; `done` draws what shows it, in its place, also where the filter no longer finds
   * it, with the `others` of this source that are the same page. Said in a line, with the way back.
   */
  const change = async (p, out, done, undo = false) => {
    const path = `/sources/${s.id}/left-out`;
    let r;
    try {
      r = out ? await api("POST", path, { externalId: p.externalId }) : await api("DELETE", `${path}?${new URLSearchParams({ externalId: p.externalId })}`);
    } catch (err) {
      if (!notTheirs(err)) throw err;
      // Gone meanwhile (deleted, or its mark taken off by someone else): the list as it is now.
      await back();
      await reload();
      return void toast(tx("The list changed meanwhile: here it is as it is now."), { tone: "info" });
    }
    touched = true;
    const was = !!p.leftOut;
    p.leftOut = r.leftOut;
    p.folder = r.folder;
    // Its mark is gone with where it came from.
    if (!out) Object.assign(p, { movedFrom: null, byAddress: false });
    p.again = !p.leftOut;
    const same = new Set(r.alsoHere);
    leftOut += Number(!!p.leftOut) - Number(was) + same.size * (Number(!!p.leftOut) - Number(!out));
    drawCounts();
    await done(() => {
      for (const x of items) {
        if (!same.has(x.externalId)) continue;
        Object.assign(x, { leftOut: p.leftOut, folder: p.folder, movedFrom: null, byAddress: false, again: p.again });
        drawn.get(x)();
      }
    });
    // The list was read again meanwhile (another search, then «Undo»): its row of this document too.
    const listed = items.find((x) => x.externalId === p.externalId);
    if (listed && listed !== p) {
      Object.assign(listed, { leftOut: p.leftOut, folder: p.folder, movedFrom: p.movedFrom, byAddress: p.byAddress, again: p.again });
      drawn.get(listed)();
    }
    const also = r.alsoIn.length ? tx("Changed in these sources too: {0}.", r.alsoIn.map((x) => x.name).join(", ")) : null;
    const here = same.size ? plural(same.size, tx("Another document of this source has the same address: changed too."), tx("{0} other documents of this source have the same address: changed too.", fmtNumber(same.size))) : null;
    const said = p.leftOut === "folder" ? tx("Still not used: the folder {0} is not used.", p.folder ?? "") : out ? tx("The answers no longer use “{0}”.", short(p.title)) : tx("The answers use “{0}” again.", short(p.title));
    toast(sentences(said, here, also), undo || (!p.id && !p.leftOut) ? {} : { action: { label: tx("Undo"), run: () => safely(() => change(p, !out, done, true))({}) } });
    uncover(rowOf(p)?.querySelector("[data-use]"));
  };

  const remove = async (p, tr) => {
    // An uploaded file is gone for good; what a sync reads comes back with the next one, unless it is left out.
    const question = ask(
      synced
        ? tx("Delete “{0}”? If it is still at its source, the next syncs read it again. If the answers should never use it, choose «Do not use».")
        : tx("Delete “{0}”? The uploaded file cannot be recovered: to have it again, upload it again."),
      p.title,
    );
    if (!(await confirmAction(question, tx("Delete")))) return;
    await deleteItem(`/sources/${s.id}/documents/${p.id}`);
    touched = true;
    if (p.leftOut === "page") return void (await reload());
    items = items.filter((x) => x !== p);
    total--;
    pages--;
    if (p.leftOut) leftOut--;
    const next = tr.nextElementSibling ?? tr.previousElementSibling;
    tr.remove();
    drawCounts();
    (next?.querySelector("button") ?? search).focus();
  };

  /** Whether the server would still list a document with the filter chosen: one changed here keeps its row until the next search. */
  const stillListed = (p) => (p.id || p.leftOut) && ({ left_out: !!p.leftOut, used: !p.leftOut, never_cited: !p.leftOut }[show.value] ?? true);
  /** The first rows (reset) or the next ones; an answer to an older question is dropped. A search that fails says why in the list's place, with the way on. */
  const load = async (reset) => {
    const mine = ++asked;
    const early = reading;
    const q = new URLSearchParams({ show: show.value, days: period.value, tz: zone, limit: String(PAGE), offset: String(reset ? 0 : items.filter(stillListed).length) });
    if (search.value.trim()) q.set("q", search.value.trim());
    const read = () => api("GET", `/sources/${s.id}/pages?${q}`);
    // A zone the server does not know: its days in UTC, as in the Overview.
    let page;
    try {
      page = await read().catch((err) => {
        if (err?.status !== 400 || !(err.details ?? []).some?.((d) => d.reason === "time_zone")) throw err;
        q.set("tz", (zone = "UTC"));
        return read();
      });
    } catch (err) {
      if (!reset || !loaded) throw err;
      if (mine !== asked) return;
      problem = err;
      failed.replaceChildren(...cannotRead(err, again));
      return drawCounts();
    }
    if (mine !== asked) return;
    problem = null;
    if (reset && !early) older = false;
    ({ total, pages, leftOut, canChange, cited } = page);
    foldersBtn.hidden = !page.hasFolders || (!canChange && !folders);
    const known = new Set(reset ? [] : items.map((p) => p.externalId));
    const fresh = page.items.filter((p) => !known.has(p.externalId));
    items = reset ? fresh : [...items, ...fresh];
    if (reset) rows.replaceChildren(...fresh.map(docRow));
    else rows.append(...fresh.map(docRow));
    drawCounts();
  };
  const reload = () => (loaded ? load(true) : undefined);
  /** In the list's place when it cannot be read: why, and the way on where there is one. */
  const cannotRead = (err, run) =>
    notTheirs(err)
      ? [h("p", { class: "notice", text: tx("The documents of this source are not for you to read, or the source was deleted meanwhile. Ask whoever manages the knowledge.") })]
      : [errorNotice(err), h("button", { class: "btn", type: "button", text: tx("Try again"), onclick: safely(run) })];
  /** The list read again from a button that goes: the focus is on the line above it, or on the way on. */
  const again = async () => {
    await load(true);
    (problem ? failed.querySelector("button") : line)?.focus({ preventScroll: true });
  };
  /** Follows a read of the source while this window is open. The list does not change under the hand: at its end it can be updated. */
  const follow = async () => {
    if (reading) return;
    reading = true;
    drawCounts();
    let now;
    do {
      await new Promise((ok) => setTimeout(ok, READ_EVERY_MS));
      if (!dlg.open) return;
      // Signed out meanwhile: the person's next step asks to sign in, not this.
      now = signedInHere() ? await api("GET", `/sources/${s.id}`).catch((err) => (notTheirs(err) ? {} : s)) : s;
    } while (dlg.open && underWay(now));
    reading = false;
    if (!now.id) return drawCounts();
    Object.assign(s, { status: now.status, lastIngestedAt: now.lastIngestedAt });
    touched = older = true;
    // The first read of a source: there is no list to keep still.
    if (!pages) await load(true).catch(() => {});
    drawCounts();
  };
  let typing;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(safely(() => load(true)), SEARCH_WAIT_MS);
  };
  show.onchange = period.onchange = safely(() => {
    panel.setCount([show.value !== "all", period.value !== PERIOD].filter(Boolean).length);
    return load(true);
  });

  /** Shows one of the other views in the dialog, from its top; `back` returns to the list, where the person was. */
  let from = null;
  let scrolled = 0;
  /** The document whose text is open: its row may have been drawn again meanwhile. */
  let opened = null;
  const body = () => dlg.querySelector(".dlg-body");
  const open = (content, focus) => {
    // What was said is about the view before.
    dropToast();
    if (other.hidden) {
      from = document.activeElement;
      scrolled = body().scrollTop;
    }
    other.replaceChildren(h("button", { class: "btn sp-back", type: "button", onclick: () => back() }, icon("back"), h("span", { text: tx("All documents") })), ...present(content));
    list.hidden = true;
    other.hidden = false;
    body().scrollTop = 0;
    focus.tabIndex = -1;
    focus.focus({ preventScroll: true });
  };
  const back = async () => {
    if (other.hidden) return;
    dropToast();
    other.hidden = true;
    other.replaceChildren();
    list.hidden = false;
    if (!loaded) return start();
    body().scrollTop = scrolled;
    (from?.isConnected ? from : (rows.querySelector(`[data-id="${CSS.escape(opened ?? "")}"] [data-read]`) ?? search)).focus({ preventScroll: true });
  };

  // Escape goes back to the list as «All documents» does; in the list, and in a text opened from elsewhere, it closes the window.
  dlg.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || other.hidden || !loaded) return;
    e.preventDefault();
    back();
  });

  // ---------------------------------------------------------------- one document's text

  /** `given`: the document, when it was read already. */
  const openText = async (p, redraw, given = null) => {
    const [d] = await Promise.all([given ?? api("GET", `/sources/${s.id}/documents/${p.id}`), loadMarkdown()]);
    opened = p.id;
    canChange = d.canChange;
    Object.assign(p, { leftOut: d.leftOut, folder: d.folder, movedFrom: d.movedFrom, byAddress: d.byAddress, title: d.title, updatedAt: d.updatedAt });
    const heading = h("h3", { class: "sp-heading", dir: "auto", text: d.title });
    const state = h("div", { class: "sp-now", "aria-live": "polite" });
    const actions = h("div", { class: "row" });
    const draw = () => {
      const held = actions.contains(document.activeElement);
      const said =
        p.leftOut === "folder"
          ? sentences(tx("The answers do not use it, because the folder {0} is not used.", p.folder ?? ""), canChange ? tx("To use it, use the folder again.") : null)
          : p.leftOut
            ? sentences(tx("The answers do not use it."), synced ? tx("Its text stays up to date.") : null, whyOut(p))
            : null;
      state.replaceChildren(...present(said ? h("p", { class: "notice warn", text: said }) : null));
      const use = useButton(p, { leave: tx("Do not use this document"), use: tx("Use this document again") }, (others) => {
        draw();
        others();
        return redraw();
      });
      const folder = p.leftOut === "folder" && canChange ? h("button", { class: "btn", type: "button", text: tx("Folders not used: {0}", fmtNumber(folders)), onclick: safely(() => openFolders()) }) : null;
      actions.replaceChildren(...present(d.url ? h("a", { class: "btn", href: d.url, target: "_blank", rel: "noopener noreferrer" }, icon("external"), h("span", { text: tx("Open the original page") })) : null, use, folder));
      if (held) (use ?? heading).focus();
    };
    draw();
    redraw();
    // A sync that finds a page unchanged keeps the text it has: both days, when they differ.
    const later = synced && s.lastIngestedAt && Date.parse(s.lastIngestedAt) - Date.parse(d.updatedAt) > 86_400_000;
    const read = sentences(tx("Text read on {0}.", fmtDate(d.updatedAt)), later ? tx("Source last read on {0}.", fmtDate(s.lastIngestedAt)) : null, answeredAt && Date.parse(d.updatedAt) > Date.parse(answeredAt) ? tx("It has changed since this answer was given.") : null);
    const text = h("article", { class: "sp-text" });
    for (const part of d.sections) {
      const at = part.heading?.split(" › ") ?? [];
      // The document's own title is above already.
      if (at[0] === d.title) at.shift();
      if (at.length) text.append(h("h4", { dir: "auto" }, at.length > 1 ? h("span", { class: "small muted", text: `${at.slice(0, -1).join(" › ")} › ` }) : null, at.at(-1)));
      text.append(...pageNodes(part.text));
    }
    // A wide table scrolls by itself; the text around it keeps its width.
    for (const t of text.querySelectorAll("table")) {
      // The renderer's tables have such a frame already.
      const box = t.closest(".ga-table") ?? h("div");
      if (!box.contains(t)) {
        t.replaceWith(box);
        box.append(t);
      }
      box.classList.add("sp-table");
      for (const [name, value] of [["tabindex", "0"], ["role", "region"], ["aria-label", tx("Table")]]) box.setAttribute(name, value);
    }
    open(
      [
        heading,
        d.url ? h("p", { class: "small muted sp-addr" }, address(d.url)) : null,
        h("p", { class: "small muted", text: read }),
        actions,
        state,
        d.verifiedAnswers
          ? h("p", { class: "small", text: plural(d.verifiedAnswers, tx("1 verified answer links to this document: it stays in use whatever you choose here."), tx("{0} verified answers link to this document: they stay in use whatever you choose here.", fmtNumber(d.verifiedAnswers))) })
          : null,
        helpLine(tx("The text the assistant answers from, without pictures, menus and layout."), synced ? tx("What is missing here, the assistant does not know. To correct it, change the original page and sync the source again.") : tx("What is missing here, the assistant does not know. To correct it, change the document and add it again.")),
        d.sections.length ? text : h("p", { class: "muted", text: tx("No text was read.") }),
        d.cut ? h("p", { class: "notice", text: tx("The document is very long: only its beginning is shown here. The assistant knows all of it.") }) : null,
      ],
      heading,
    );
  };

  // ---------------------------------------------------------------- the folders of the site

  /** Reads the folders again and draws the view of them open now, if any. */
  let redrawFolders = async () => {};
  const openFolders = async () => {
    const read = () => api("GET", `/sources/${s.id}/folders`);
    let now = await read();
    const key = (folder) => folder.normalize("NFC").toLowerCase();
    const outNow = (folder) => now.leftOut.find((f) => key(f.folder) === key(folder));
    /** The rows by folder. Each stays where it is until this view is opened again, whatever becomes of its folder: the next press is on the same one. */
    const shown = new Map();
    const folderRow = (f, listedOut) => {
      const li = h("li");
      let count = f.pages;
      const draw = () => {
        const out = outNow(f.folder);
        const inside = out ? null : now.leftOut.find((x) => key(f.folder).startsWith(key(x.folder)));
        count = (out ?? now.sections.find((x) => key(x.folder) === key(f.folder)))?.pages ?? count;
        const said = inside
          ? tx("The folder {0} is not used.", inside.folder)
          : out
            ? sentences(count ? plural(count, tx("1 document, taken out of the answers, not off the site."), tx("{0} documents, taken out of the answers, not off the site.", fmtNumber(count))) : null, oneByOne(out.oneByOne), nothingIn.has(key(f.folder)) ? tx("No document in this folder for now.") : null)
            : count
              ? documents(count)
              : null;
        // Marked when it is no longer what its list says.
        const mark = !(out || inside) === listedOut ? h("span", { class: `badge ${listedOut ? "ok" : "warn"}`, text: listedOut ? tx("in use") : tx("not in use") }) : null;
        const held = li.contains(document.activeElement);
        const use = canChange && !inside ? h("button", { class: "btn small", type: "button", "data-use": "", onclick: safely(() => (out ? useFolder(out.folder) : leave(f.folder).catch(toldWhy))) }, out ? tx("Use again") : tx("Do not use"), srOnly(` ${f.folder}`)) : null;
        li.replaceChildren(...present(h("div", { class: "sp-folder" }, h("strong", { dir: "ltr" }, address(f.folder)), mark ? h("div", { class: "sp-state" }, mark, said ? h("span", { class: "small muted", text: said }) : null) : said ? h("div", { class: "small muted", text: said }) : null), use));
        if (held) use?.focus({ preventScroll: true });
      };
      shown.set(key(f.folder), { li, draw });
      draw();
      return li;
    };
    const heading = h("h3", { class: "sp-heading", text: tx("Folders not used") });
    const none = now.leftOut.length ? null : h("p", { class: "muted" });
    /** Folders typed in the form, under it: a row above would push the form down. */
    const typed = h("ul", { class: "sp-folders", hidden: true });
    const drawNow = () => {
      folders = now.leftOut.length;
      s.leftOutFolders = now.leftOut.map((f) => f.folder);
      foldersBtn.hidden = !canChange && !folders;
      drawCounts();
      if (none) none.textContent = folders ? tx("Marked «not in use» below.") : tx("None: the whole site is read.");
    };
    const lists = present(
      heading,
      helpLine(tx("The pages of these folders are not read and not used in answers."), tx("Their documents leave the answers at once and the next sync removes them; pages linked only from there are not found any more either. A folder used again is read at once by a sync, and a document left out by itself stays out. A folder that is not listed, such as one year of the news ({0}), can be typed below.", tx("/news/2019/"))),
      none ?? h("ul", { class: "sp-folders" }, now.leftOut.map((f) => folderRow(f, true))),
      ...(canChange && now.sections.length ? [h("h3", { text: tx("Folders of the site") }), h("ul", { class: "sp-folders" }, now.sections.map((f) => folderRow(f, false)))] : []),
    );
    drawNow();
    redrawFolders = async () => {
      now = await read();
      drawNow();
      for (const f of now.leftOut) {
        if (shown.has(key(f.folder))) continue;
        typed.append(folderRow(f, false));
        typed.hidden = false;
      }
      for (const { draw } of shown.values()) draw();
    };
    /** The list behind this view shows the folder's documents as they are now. */
    const changed = async (folder, said, options) => {
      touched = true;
      const li = shown.get(key(folder))?.li;
      await steady(li, () => Promise.all([redrawFolders(), reload()]));
      toast(said, options);
      uncover(shown.get(key(folder))?.li.querySelector("[data-use]"));
    };
    const useFolder = async (folder) => {
      const r = await api("DELETE", `/sources/${s.id}/left-out?${new URLSearchParams({ folder })}`);
      nothingIn.delete(key(r.folder));
      s.status = "queued";
      follow();
      await changed(r.folder, sentences(tx("The folder {0} is used again: a sync is reading it.", r.folder), oneByOne(r.oneByOne)));
    };
    // Nothing asked first: it can be used again at once, from the message or from its row.
    const leave = async (folder) => {
      const r = await api("POST", `/sources/${s.id}/left-out`, { folder });
      // Taken all the same, as a site may add it later; most often it is a folder written wrong.
      const none = !r.pages && !r.oneByOne;
      if (none) nothingIn.add(key(r.folder));
      await changed(
        r.folder,
        none ? tx("No document is in the folder {0} for now: check how it is written.", r.folder) : tx("The answers no longer use the folder {0}.", r.folder),
        { tone: none ? "warn" : "ok", action: { label: tx("Undo"), run: () => safely(() => useFolder(r.folder))({}) } },
      );
      return r.folder;
    };
    /** Why a folder was refused, in words; null for any other failure. */
    const refused = (err) => (err instanceof ApiError ? folderProblem(err.details?.reason) : null);
    const toldWhy = (err) => {
      const why = refused(err);
      if (!why) throw err;
      toast(why, { tone: "warn" });
    };
    const input = h("input", { name: "folder", required: true, maxlength: 2000, dir: "ltr", spellcheck: "false", autocapitalize: "off", placeholder: tx("e.g. {0}", tx("/news/2019/")) });
    const msg = h("div", { "aria-live": "polite" });
    const form = canChange
      ? h(
          "form",
          {
            onsubmit: (e) =>
              busySubmit(e, async () => {
                msg.replaceChildren();
                try {
                  const folder = await leave(input.value.trim());
                  input.value = "";
                  shown.get(key(folder))?.li.querySelector("[data-use]")?.focus({ preventScroll: true });
                } catch (err) {
                  const why = refused(err);
                  if (!why) return void msg.replaceChildren(errorNotice(err));
                  markField(input, why);
                  input.focus();
                }
              }),
          },
          field(tx("Another folder"), h("div", { class: "row sp-another" }, input, h("button", { class: "btn", type: "submit", text: tx("Do not use") })), tx("Its path, or the address of the folder copied from the browser.")),
          msg,
        )
      : null;
    open([...lists, form, typed], heading);
  };

  // ---------------------------------------------------------------- a document typed here (files and pushed documents)

  /** Only sources without a sync take documents from here. */
  const pushForm = () => {
    const f = {
      title: h("input", { name: "title", required: true, maxlength: 200 }),
      url: h("input", { name: "url", type: "url", maxlength: 2048 }),
      content: h("textarea", { name: "content", required: true, rows: 8 }),
    };
    const msg = h("div");
    const form = h(
      "form",
      {
        onsubmit: (e) =>
          busySubmit(e, async () => {
            msg.replaceChildren();
            try {
              const r = await api("PUT", `/sources/${s.id}/documents`, { title: f.title.value.trim(), url: f.url.value.trim() || null, content: f.content.value });
              saved();
              touched = true;
              await reload();
              if (!r.leftOut) return void toast(tx("Saved at {0}", clock()));
              // Left out earlier, or new at the address of a page left out: said, with the way back, in its row too.
              const use = async () => {
                const p = items.find((x) => x.id === r.id);
                if (p) return change(p, false, (others) => [others, drawn.get(p)].forEach((f) => f()), true);
                const { title } = await api("DELETE", `/sources/${s.id}/left-out?${new URLSearchParams({ documentId: r.id })}`);
                toast(tx("The answers use “{0}” again.", short(title)));
              };
              toast(tx("Saved, but the answers do not use it."), { tone: "warn", action: { label: tx("Use again"), run: () => safely(use)({}) } });
            } catch (err) {
              msg.replaceChildren(errorNotice(err, form));
            }
          }),
      },
      row(field(tx("Title"), f.title), field(tx("Page address (optional)"), f.url)),
      field(tx("Content"), f.content, tx("Markdown or plain text.")),
      msg,
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit", text: tx("Save document") })),
    );
    const saved = guardUnsaved(form);
    return [h("h2", { style: "margin-top:20px", text: tx("Add or replace a document") }), form];
  };

  /** Reads the list for the first time and shows it. */
  const start = async () => {
    const held = list.contains(document.activeElement);
    list.replaceChildren(h("p", { class: "muted", text: tx("Loading…") }));
    let now;
    try {
      // The page behind may have been drawn before the read it speaks of ended.
      [now] = await Promise.all([underWay(s) ? api("GET", `/sources/${s.id}`) : s, load(true)]);
    } catch (err) {
      list.replaceChildren(...cannotRead(err, start));
      if (held) list.querySelector("button")?.focus();
      return;
    }
    loaded = true;
    list.replaceChildren(...present(top, line, help.text, failed, table, empty, moreBtn, !synced && allowed("knowledge:write") ? pushForm() : null));
    panel.listen();
    // Back from the text of one of them, opened from an answer: on its row, when the first rows have it.
    const mine = text && rows.querySelector(`[data-id="${CSS.escape(opened ?? "")}"]`);
    if (mine) {
      // On a phone the rows fold first (lib/foldRows.js).
      await null;
      mine.tabIndex = -1;
      mine.scrollIntoView({ block: "center" });
    }
    if (held || text) (mine || search).focus({ preventScroll: true });
    if (underWay(now)) follow();
  };

  if (!text) return start();
  await openText({ ...text, movedFrom: null, byAddress: false }, () => {}, text);
}

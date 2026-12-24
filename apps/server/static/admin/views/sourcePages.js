// ------------------------------------------------------------------ a source's documents: read, left out of the answers, used again
import { allowed } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { address, api, ApiError, ask, busySubmit, confirmAction, deleteItem, errorNotice, fmtDate, fmtNumber, guardUnsaved, h, headRow, helpLine, icon, markField, modal, present, rowMenu, safely, srOnly, viewerZone } from "../lib/ui.js";
import { filterField, filterPanel } from "../lib/filters.js";
import { field, row } from "../lib/form.js";
import { loadMarkdown, pageNodes } from "../lib/markdown.js";
import { route } from "../lib/nav.js";
import { sentences } from "../lib/readiness.js";
import { clock, toast } from "../lib/saving.js";

/** Rows asked at a time, and how long the search waits for the next letter. */
const PAGE = 100;
const SEARCH_WAIT_MS = 250;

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
const day = (s) => new Date(s).toLocaleDateString(LANG, { day: "numeric", month: "numeric", year: "numeric" });
const documents = (n) => plural(n, tx("1 document"), tx("{0} documents", fmtNumber(n)));
const notUsed = (n) => plural(n, tx("1 not used"), tx("{0} not used", fmtNumber(n)));
const oneByOne = (n) => (n ? plural(n, tx("1 document left out by itself stays out."), tx("{0} documents left out by themselves stay out.", fmtNumber(n))) : null);

/** Why a document is out, when nobody chose this very one: the page moved here, or its address was left out already. No other source is told of: not everybody may open it. */
const whyOut = (p) => (p.movedFrom ? tx("It was at {0} before.", pathOf(p.movedFrom)) : p.byAddress ? tx("The page at this address was already left out of the answers.") : null);

/**
 * The documents of a source: what the assistant has read of each, and which ones the answers use. Three views in one
 * dialog (the list, one document's text, the folders of the site); the list stays as it was while another is open, with
 * its search and what is typed in the form under it.
 */
export async function sourcePagesDialog(s) {
  const list = h("div", {}, h("p", { class: "muted", text: tx("Loading…") }));
  const other = h("div", { hidden: true });
  const dlg = modal(tx("{0} · documents", s.name), h("div", { class: "sp" }, list, other), { wide: true });
  // The list of sources counts what is not used: drawn again once something changed here.
  let touched = false;
  dlg.addEventListener("close", () => touched && route());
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

  const search = h("input", { type: "search", placeholder: tx("Title or address"), maxlength: 200 });
  const show = h("select", {}, h("option", { value: "all", text: tx("All") }), h("option", { value: "used", text: tx("In use") }), h("option", { value: "left_out", text: tx("Not used") }), h("option", { value: "cited", text: tx("Cited, the most cited first") }), h("option", { value: "never_cited", text: tx("Never cited") }));
  const period = h("select", {}, PERIODS().map(([value, text]) => h("option", { value, text, selected: value === PERIOD })));
  const foldersBtn = h("button", { class: "btn", type: "button", hidden: true, onclick: safely(() => openFolders()) });
  // On a phone the two choices are behind «Filters», beside the search, as on the console's pages.
  const choices = h("div", { class: "filter-panel" }, filterField(tx("Show"), show), filterField(tx("Answers"), period));
  const panel = filterPanel(choices);
  const top = h("div", { class: "row sp-top" }, h("div", { class: "row filters sp-filters" }, filterField(tx("Search titles and addresses"), search, { short: true }), choices, panel.button), foldersBtn);
  const count = h("p", { class: "small muted sp-count", "aria-live": "polite" });
  const uses = h("p", { class: "small muted sp-count" });
  const forGood = helpLine(
    tx("Pages not used stay out for good, also when their text or address changes."),
    tx("They stay out of sources added later too, when whoever left them out works on every site. An address with something else after its «?» (such as ?lang=en) is another page: leave it out as well if the answers should not use it."),
  );
  forGood.classList.add("sp-count");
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

  const drawCounts = () => {
    count.textContent = [filtered() ? plural(total, tx("1 document found"), tx("{0} documents found", fmtNumber(total))) : documents(pages), leftOut ? notUsed(leftOut) : null].filter(Boolean).join(" · ");
    count.hidden = !pages;
    uses.hidden = !pages || !cited;
    if (cited)
      uses.textContent = sentences(
        cited.answers
          ? tx("Answers from {0} to {1}: {2}. Answers that cite this source: {3}.", day(cited.from), day(cited.to), fmtNumber(cited.answers), fmtNumber(cited.citing))
          : tx("No answers from {0} to {1}: there is nothing to count.", day(cited.from), day(cited.to)),
        cited.answers && startsLate() ? tx("There are no answers before {0}.", day(cited.from)) : null,
        cited.yourSites ? tx("Only the answers given on your sites count.") : null,
        cited.keptDays ? plural(cited.keptDays, tx("Conversations are kept for 1 day."), tx("Conversations are kept for {0} days.", fmtNumber(cited.keptDays))) : null,
        cited.answers && show.value === "never_cited" ? tx("Never cited does not mean useless: perhaps nobody has asked about it yet.") : null,
      );
    forGood.hidden = !(site && leftOut);
    // A source with nothing in it has nothing to look for.
    top.hidden = !pages && !folders;
    table.hidden = !items.length;
    empty.hidden = items.length > 0;
    empty.textContent = pages && filtered() ? tx("No document matches.") : tx("No documents.");
    moreBtn.hidden = items.length >= total;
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
  const docRow = (p) => {
    const tr = h("tr", { "data-id": p.id ?? p.externalId });
    const draw = () => {
      // The button pressed is drawn again (with its other word): the focus stays on it.
      const held = tr.contains(document.activeElement);
      const reading = held && document.activeElement.matches("[data-read]");
      const use = useButton(p, { small: true, leave: tx("Do not use"), use: tx("Use again") }, () => steady(tr, draw));
      const del = p.id && canChange ? { glyph: "trash", label: tx("Delete"), danger: true, run: (trigger) => safely(() => remove(p, tr))({ currentTarget: trigger }) } : null;
      tr.replaceChildren(
        h("td", { dir: "auto" }, h("strong", { class: "sp-title", text: p.title }), p.url ? h("div", { class: "small muted sp-addr" }, p.id ? h("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, address(pathOf(p.url))) : address(pathOf(p.url))) : null, stateOf(p)),
        h("td", { class: "small", "data-label": tx("Cited"), "data-short": timesCited(p) }, ...citedOf(p)),
        h("td", { class: "small", "data-label": tx("Updated"), text: fmtDate(p.updatedAt) }),
        h("td", { class: "row keep-line" }, ...present(p.id ? h("button", { class: "btn small", type: "button", "data-read": "", onclick: safely(() => openText(p, draw)) }, tx("Read"), srOnly(` «${p.title}»`)) : null, use, del ? rowMenu(tx("More actions for {0}", p.title), [del]) : null)),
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

  /** Leaves a document out, or uses it again; `done` draws what shows it, in its place, also where the filter no longer finds it. Said in a line, with the way back. */
  const change = async (p, out, done, undo = false) => {
    const path = `/sources/${s.id}/left-out`;
    let r;
    try {
      r = out ? await api("POST", path, { externalId: p.externalId }) : await api("DELETE", `${path}?${new URLSearchParams({ externalId: p.externalId })}`);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err;
      // Gone meanwhile (deleted, or its mark taken off by someone else): the list as it is now.
      await back();
      await load(true);
      return void toast(tx("The list changed meanwhile: here it is as it is now."), { tone: "info" });
    }
    touched = true;
    const was = !!p.leftOut;
    p.leftOut = r.leftOut;
    p.folder = r.folder;
    // Its mark is gone with where it came from.
    if (!out) Object.assign(p, { movedFrom: null, byAddress: false });
    p.again = !p.leftOut;
    leftOut += Number(!!p.leftOut) - Number(was);
    drawCounts();
    await done();
    // The list was read again meanwhile (another search, then «Undo»): its row of this document too.
    const listed = items.find((x) => x.externalId === p.externalId);
    if (listed && listed !== p) {
      Object.assign(listed, { leftOut: p.leftOut, folder: p.folder, movedFrom: p.movedFrom, byAddress: p.byAddress, again: p.again });
      drawn.get(listed)();
    }
    const also = r.alsoIn.length ? tx("Changed in these sources too: {0}.", r.alsoIn.map((x) => x.name).join(", ")) : null;
    const said = p.leftOut === "folder" ? tx("It stays out: the folder {0} is not used.", p.folder ?? "") : out ? sentences(tx("The answers no longer use it."), synced ? tx("Its text stays up to date.") : null) : tx("The answers use it again.");
    toast(sentences(said, also), undo || (!p.id && !p.leftOut) ? {} : { action: { label: tx("Undo"), run: () => safely(() => change(p, !out, done, true))({}) } });
  };

  const remove = async (p, tr) => {
    // An uploaded file is gone for good; what a sync reads comes back with the next one, unless it is left out.
    const question = ask(
      synced
        ? tx("Delete \"{0}\"? If it is still at its source, the next syncs read it again. To keep it out of the answers for good, choose «Do not use».")
        : tx("Delete \"{0}\"? The uploaded file cannot be recovered: to have it again, upload it again."),
      p.title,
    );
    if (!(await confirmAction(question, tx("Delete")))) return;
    await deleteItem(`/sources/${s.id}/documents/${p.id}`);
    touched = true;
    if (p.leftOut === "page") return void (await load(true));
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
  /** The first rows (reset) or the next ones; an answer to an older question is dropped. */
  const load = async (reset) => {
    const mine = ++asked;
    const q = new URLSearchParams({ show: show.value, days: period.value, tz: zone, limit: String(PAGE), offset: String(reset ? 0 : items.filter(stillListed).length) });
    if (search.value.trim()) q.set("q", search.value.trim());
    const read = () => api("GET", `/sources/${s.id}/pages?${q}`);
    // A zone the server does not know: its days in UTC, as in the Overview.
    const page = await read().catch((err) => {
      if (err?.status !== 400 || !(err.details ?? []).some?.((d) => d.reason === "time_zone")) throw err;
      q.set("tz", (zone = "UTC"));
      return read();
    });
    if (mine !== asked) return;
    ({ total, pages, leftOut, canChange, cited } = page);
    foldersBtn.hidden = !page.hasFolders || (!canChange && !folders);
    const known = new Set(reset ? [] : items.map((p) => p.externalId));
    const fresh = page.items.filter((p) => !known.has(p.externalId));
    items = reset ? fresh : [...items, ...fresh];
    if (reset) rows.replaceChildren(...fresh.map(docRow));
    else rows.append(...fresh.map(docRow));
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
    other.hidden = true;
    other.replaceChildren();
    list.hidden = false;
    body().scrollTop = scrolled;
    (from?.isConnected ? from : (rows.querySelector(`[data-id="${CSS.escape(opened ?? "")}"] [data-read]`) ?? search)).focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- one document's text

  const openText = async (p, redraw) => {
    const [d] = await Promise.all([api("GET", `/sources/${s.id}/documents/${p.id}`), loadMarkdown()]);
    opened = p.id;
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
      const use = useButton(p, { leave: tx("Do not use this document"), use: tx("Use this document again") }, () => {
        draw();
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
    const read = sentences(tx("Text read on {0}.", fmtDate(d.updatedAt)), later ? tx("Source last read on {0}.", fmtDate(s.lastIngestedAt)) : null);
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
            ? sentences(count ? plural(count, tx("1 document, removed by the next sync."), tx("{0} documents, removed by the next sync.", fmtNumber(count))) : null, oneByOne(out.oneByOne))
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
      helpLine(tx("The pages of these folders are not read and not used in answers."), tx("Their documents leave the answers at once and the next sync removes them; pages linked only from there are not found any more either. A folder used again is read at once by a sync, and a document left out by itself stays out.")),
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
      await steady(li, () => Promise.all([redrawFolders(), load(true)]));
      toast(said, options);
    };
    const useFolder = async (folder) => {
      const r = await api("DELETE", `/sources/${s.id}/left-out?${new URLSearchParams({ folder })}`);
      await changed(r.folder, sentences(tx("The folder {0} is used again: a sync is reading it.", r.folder), oneByOne(r.oneByOne)));
    };
    // Nothing asked first: it can be used again at once, from the message or from its row.
    const leave = async (folder) => {
      const r = await api("POST", `/sources/${s.id}/left-out`, { folder });
      await changed(r.folder, tx("The answers no longer use the folder {0}.", r.folder), { action: { label: tx("Undo"), run: () => safely(() => useFolder(r.folder))({}) } });
      return r.folder;
    };
    /** Why a folder was refused, in words; null for any other failure. */
    const refused = (err) => (err instanceof ApiError ? folderProblem(err.details?.reason) : null);
    const toldWhy = (err) => {
      const why = refused(err);
      if (!why) throw err;
      toast(why, { tone: "warn" });
    };
    const input = h("input", { name: "folder", required: true, maxlength: 2000, dir: "ltr", spellcheck: "false", autocapitalize: "off", placeholder: "/news/2019/" });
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
              await load(true);
              if (!r.leftOut) return void toast(tx("Saved at {0}", clock()));
              // Left out earlier, or new at the address of a page left out: said, with the way back, in its row too.
              const use = async () => {
                const p = items.find((x) => x.id === r.id);
                if (p) return change(p, false, drawn.get(p), true);
                await api("DELETE", `/sources/${s.id}/left-out?${new URLSearchParams({ documentId: r.id })}`);
                toast(tx("The answers use it again."));
              };
              toast(tx("Saved, but it stays out of the answers."), { tone: "warn", action: { label: tx("Use again"), run: () => safely(use)({}) } });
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

  try {
    await load(true);
  } catch (err) {
    // Not theirs to read (a source kept for some, or of sites they do not work on), or deleted meanwhile.
    list.replaceChildren(err instanceof ApiError && err.status === 404 ? h("p", { class: "notice", text: tx("The documents of this source are not for you to read, or the source was deleted meanwhile. Ask whoever manages the knowledge.") }) : errorNotice(err));
    return;
  }
  list.replaceChildren(...present(top, count, uses, forGood, table, empty, moreBtn, !synced && allowed("knowledge:write") ? pushForm() : null));
  panel.listen();
}

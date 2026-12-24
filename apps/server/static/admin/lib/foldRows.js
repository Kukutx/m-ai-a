// Lists on a phone (1.0.56). A table marked "stacked" shows each row as its name, the state of it and the one value people
// look for there (when, how many) on a quiet line, as GitHub's lists do on a phone; a tap anywhere on that head opens the
// rest under it, the other values with their labels and the row's actions. One mechanism for every such table, at the
// widths where admin.css makes it a list; no view asks for it, and wider screens never see it.
import { tx } from "./i18n.js";
import { fmtDate, h } from "./ui.js";

/** The width of admin.css's stacked tables; a page being printed stays as drawn. */
const PHONE = "screen and (max-width:760px)";
/** Comparisons side by side (.cmp) are read whole, and Conversations has a compact row of its own (.cv-list). */
const LISTS = "table.stacked:not(.cmp,.cv-list)";

/** What a column says, by its name: the row's name when it is not the first, its state, and the values worth a glance. */
const columnKinds = () => ({
  name: [tx("Action"), tx("Suggested question")],
  state: [tx("Status"), tx("State"), tx("Result"), tx("Last run"), tx("Problems"), tx("Channel")],
  // Said without their column's name: who, where, of what.
  word: [tx("Role"), tx("Channel"), tx("What")],
  // Said with it («Score: 92 %»); the first that has a value.
  figure: [tx("Rank"), tx("Score"), tx("Cited"), tx("Used today"), tx("Questions"), tx("Answers"), tx("Times asked")],
  // On: said by their column's name alone («In the console now»).
  on: [tx("In the console now")],
  // Said with it when they hold a figure («Updated: 14:49»), but a day that says itself and «3 steps».
  time: [tx("When"), tx("Updated"), tx("Last update"), tx("Last used"), tx("Last seen"), tx("Last message"), tx("Saved"), tx("Created"), tx("Until"), tx("Asked"), tx("Took"), tx("Steps")],
  // Marks that need their column's name, whatever they say.
  named: [tx("Problems"), tx("Allowed websites")],
  // Switched off, said in words of its own.
  off: [tx("disabled"), tx("Hidden by the team")],
});

const BLOCKS = new Set(["DIV", "P", "UL", "OL", "DETAILS", "TABLE", "FORM", "SECTION", "LABEL"]);
/** Each folded row: its cell with the name, the head drawn in it, and the nodes the head took from the cell. */
const folded = new WeakMap();
const isElement = (node) => node.nodeType === 1;
const isText = (node) => node.nodeType === 3;
const squeeze = (text) => text.replace(/[ \n\t]+/g, " ").trim();

/** An element's text as a person reads it, without what opens or acts inside it (technical details, buttons). */
function textOf(el) {
  if (!el.querySelector("details,button,select,.row-head")) return squeeze(el.textContent);
  const copy = el.cloneNode(true);
  for (const x of copy.querySelectorAll("details,button,select,.row-head")) x.remove();
  return squeeze(copy.textContent);
}
const empty = (el) => /^—?$/.test(squeeze(el.textContent)) && !el.querySelector("button,input,select,textarea,a,img,svg");
/** A part of a cell its view shows on wider screens only (what another column says here): on a phone it says nothing. */
const unseen = (node) => isElement(node) && !node.matches(".row-said") && getComputedStyle(node).display === "none";
const controls = (cell) => cell.querySelectorAll("button:not([role=menuitem]),a[href],select,input");

/** A date of ui.js's fmtDate in fewer characters: the time today («Today, 14:49» where no name says what it is), else the day. */
export function shortDate(text, alone = false) {
  const parts = /^(.+?),?\s+(\d{1,2}:\d{2}.*)$/.exec(text);
  if (!parts) return text;
  if (!fmtDate(new Date()).startsWith(parts[1])) return parts[1];
  return alone ? tx("Today, {0}", parts[2]) : parts[2];
}

/**
 * The nodes of a cell that say the row's name, in a row under one parent: its strong text or its link (with the whole line
 * when that line says more), else what comes before the first block or badge, else the first of them. What its line says
 * after a dot, in an element of its own, is not the name (tailOf).
 */
function nameNodes(cell) {
  const strong = cell.querySelector(":scope > a[href]") ?? cell.querySelector("strong");
  if (strong) {
    if (tailOf(strong)) return [strong];
    const line = strong.parentElement;
    const more = line !== cell && [...line.childNodes].some((n) => isText(n) && n.data.trim());
    return more ? [...line.childNodes] : [strong];
  }
  const run = [];
  for (const node of cell.childNodes) {
    if (isElement(node) && (BLOCKS.has(node.tagName) || node.matches(".badge"))) {
      if (!run.some((n) => n.textContent.trim())) return [node];
      break;
    }
    run.push(node);
  }
  return run;
}

/** What a name's line says after it («Anna · Settings · every site»): said whole on a line under the name. */
const tailOf = (name) => {
  const next = name?.nextElementSibling;
  return next?.matches("span") && /^\s*·/.test(next.textContent) ? next : null;
};

/** Whether a cell holds the row's actions: marked `row`, or buttons under no column's name. */
const acts = (cell, label) => controls(cell).length > 0 && (cell.matches(".row") || !label);

/** What the head says of a row beside its name, and the parts that then say nothing more (those without a value too). */
function glance(row, cells, nameCell, name, kinds) {
  const others = cells.filter((c) => c.cell !== nameCell && !c.actions);
  const said = new Set(others.map((c) => c.cell).filter(empty));
  const word = others.find((c) => kinds.word.includes(c.label) && !empty(c.cell));
  const wordNode = word && !word.cell.querySelector("select") ? firstNode(word.cell) : null;
  // What the head says is not said again in what the row opens: the part goes, and its cell once nothing else is left
  // there. A part of a sentence or of a list's item stays with the words it belongs to.
  const once = (cell, part) => {
    if (part.querySelector?.("details,button,a[href],select,input")) return;
    if (part !== cell) {
      while (part.parentNode !== cell && squeeze(part.parentNode.textContent) === squeeze(part.textContent)) part = part.parentNode;
      if (part.parentNode !== cell || [...cell.childNodes].some((n) => isText(n) && n.data.trim() && n !== wordNode)) return;
      if (isElement(part)) said.add(part);
    }
    if (cell !== nameCell && (part === cell || [...cell.childNodes].every((n) => said.has(n) || n === part || !n.textContent.trim() || unseen(n)))) said.add(cell);
  };
  const badges = (c) => [...c.cell.querySelectorAll(".badge")].filter((b) => !b.closest(".row-head") && !name.includes(b));
  const toned = (list, tone) => list.find((b) => b.matches(`.${tone}:not(.as-is)`));
  const states = others.filter((c) => kinds.state.includes(c.label));
  // A mark beside words that say what is wrong is not the state: those words are, on a line of their own (below).
  const calm = states.filter((c) => !c.cell.querySelector(".bad,[data-waits]"));
  const all = cells.flatMap(badges);
  // What is wrong comes first, then what is switched off, then what waits for someone; else the state as its column says.
  const urgent = toned(all, "bad") ?? all.find((b) => kinds.off.includes(b.textContent)) ?? toned(states.flatMap(badges), "warn");
  const state =
    urgent ??
    calm.flatMap(badges)[0] ??
    calm.find((c) => [tx("Status"), tx("State")].includes(c.label) && !empty(c.cell))?.cell ??
    others.find((c) => !c.label && c.cell.children.length === 1 && c.cell.firstElementChild.matches(".badge"))?.cell.firstElementChild ??
    badges(cells.find((c) => c.cell === nameCell)).find((b) => b.parentElement !== nameCell && b.matches(".ok:not(.as-is)"));
  // A caution of another column («outside the EU», «asks first») beside a state that says nothing is wrong.
  const caution = urgent ? null : toned(all, "warn");
  const line = [];
  for (const mark of [state, caution].filter(Boolean)) {
    const from = cells.find((c) => c.cell.contains(mark));
    once(from.cell, mark);
    const drawn = mark === from.cell ? h("span", { dir: "auto", text: textOf(mark) }) : copyOf(mark);
    // Its column's name never stands apart from it, at the end of a line.
    line.push(kinds.named.includes(from.label) ? h("span", { class: "row-head-mark" }, `${from.label}: `, drawn) : drawn);
  }
  // The marks beside the name («you», «in use»), next to the state.
  for (const mark of nameCell.children) {
    if (!mark.matches(".badge") || name.includes(mark)) continue;
    said.add(mark);
    if (mark !== state && mark !== caution) line.push(copyOf(mark));
  }
  const facts = [];
  const add = (c, text, cls) => {
    facts.push(h("span", { class: cls, dir: "auto", text }));
    if (c.cell.matches(".bad")) facts.at(-1).classList.add("bad");
  };
  // Not where it is the row's name (a channel without a name of its own is called as its kind) or its state, said already.
  if (word && ![name.map((n) => n.textContent).join(""), state?.textContent ?? ""].map(squeeze).includes(wordOf(word.cell))) add(word, wordOf(word.cell), "row-head-word");
  if (wordNode) once(word.cell, wordNode);
  for (const c of others) {
    if (!kinds.on.includes(c.label) || textOf(c.cell) !== tx("Yes") || c.cell.querySelector("[data-waits]")) continue;
    add(c, c.label, "row-head-fact");
    said.add(c.cell);
  }
  const labelled = (names) => names.map((label) => others.find((c) => c.label === label && !said.has(c.cell) && (c.cell.dataset.short || /\d/.test(textOf(c.cell))))).find(Boolean);
  const figure = labelled(kinds.figure);
  const time = figure ? null : labelled(kinds.time);
  if (figure) {
    // A cell that says more («in 18 answers», and when the last was) gives its few words for here, and stays.
    const { short } = figure.cell.dataset;
    add(figure, `${figure.label}: ${short ?? textOf(figure.cell)}`, "row-head-fact");
    if (!short) said.add(figure.cell);
  } else if (time) {
    // A date stays among the row's values too, whole and with its label; «3 steps» says it all. Where a list needs no more
    // than the day or the hour (data-once), it is said here with its column's name and not a second time.
    const own = time.label === tx("When") || "bare" in time.cell.dataset;
    // A moment written short (ui.js shortWhen) says its few characters here, and stays whole among the row's values;
    // without its column's name where the list needs none (data-bare).
    const short = time.cell.querySelector("time.when>.when-short")?.textContent;
    const when = short ? (own && /^\d{1,2}:/.test(short) ? tx("Today, {0}", short) : short) : shortDate(textOf(time.cell), own);
    const all = !short && /^\d+ \p{L}{3}/u.test(when);
    add(time, own || all ? when : `${time.label}: ${when}`, "row-head-fact");
    if (all || "once" in time.cell.dataset) once(time.cell, time.cell);
  }
  // Short figures of a list without headings («3×», a day): they need no label, so they show here.
  for (const c of others) {
    if (c.label || said.has(c.cell) || c.cell.children.length || !/^(?=.*\d).{1,32}$/.test(textOf(c.cell))) continue;
    add(c, textOf(c.cell), "row-head-fact");
    said.add(c.cell);
  }
  if (facts.length) line.push(h("span", { class: "row-head-facts" }, facts.flatMap((f, i) => (i ? [h("span", { text: " · " }), f] : [f]))));
  // What the row says is wrong, or waits, in words, unless its badge says so.
  const tell = (selector) => [...row.querySelectorAll(selector)].find((el) => !el.closest(".row-head,tr details") && !el.matches("td,.badge") && textOf(el));
  const trouble = state?.matches(".badge.bad") ? null : (tell(".bad,.notice.error") ?? tell("[data-waits]") ?? tell(".warn,.notice"));
  if (trouble && !trouble.dataset.waits) once(trouble.closest("td,th"), trouble);
  // What the name's line says after it: its element goes with the name, on the line under it.
  const tail = tailOf(folded.get(row)?.marker ?? name[0]);
  if (tail) said.add(tail);
  return {
    said,
    tail: tail ? h("span", { class: "row-head-tail", dir: "auto", text: squeeze(tail.textContent).replace(/^·\s*/, "") }) : null,
    line: line.length ? h("span", { class: "row-head-line" }, line.flatMap((x, i) => (i ? [" ", x] : [x]))) : null,
    trouble: trouble ? h("span", { class: `row-head-trouble ${trouble.matches(".bad,.error") ? "bad" : "warn"}`, dir: "auto", text: trouble.dataset.waits || textOf(trouble) }) : null,
  };
}

/** A person's role as chosen in its menu, else the first line of a value (a name over its address). */
function wordOf(cell) {
  const select = cell.querySelector("select");
  if (select) return squeeze([...select.options].find((o) => o.selected)?.textContent ?? "");
  const first = firstNode(cell);
  return first && isElement(first) ? textOf(first) : textOf(cell);
}
const firstNode = (cell) => [...cell.childNodes].find((n) => n.textContent.trim());

/** A mark of the row, drawn again in its head. */
function copyOf(badge) {
  const copy = badge.cloneNode(true);
  for (const x of [copy, ...copy.querySelectorAll("[id]")]) x.removeAttribute("id");
  copy.removeAttribute("style");
  copy.classList.remove("row-said");
  return copy;
}

/** What a person opened on this page: kept when the page is drawn again, forgotten once they go to another one. */
export function onThisPage() {
  const path = () => location.hash.split("?")[0];
  const kept = new Set();
  let here = path();
  addEventListener("hashchange", () => {
    if (path() === here) return;
    here = path();
    kept.clear();
  });
  return kept;
}

/** The rows a person opened, by page or dialog and by what the row is: a list drawn again shows them open again. */
const opened = new WeakMap();
let openedHere;
function openRows(row) {
  const dialog = row.closest("dialog");
  if (dialog) {
    if (!opened.has(dialog)) opened.set(dialog, new Set());
    return opened.get(dialog);
  }
  return (openedHere ??= onThisPage());
}
/** What a row is, by the id its view gives it. */
const idOf = ({ dataset: d }) => d.id || d.user || d.widget || d.gap || d.rated || "";
/** A row without an id is known by its name and its place among the names there now: once they change, it is another. */
function rowKeys(table, facts) {
  const list = squeeze(`${[...table.querySelectorAll("thead th")].map((th) => th.textContent).join("|")} ${table.closest(".card,dialog,details")?.querySelector("h2")?.textContent.replace(/\d+/g, "") ?? ""}`);
  const names = [...facts.values()].map((f) => f.name).join("\n");
  return new Map([...facts.keys()].map((row, i) => [row, idOf(row) || [list, i, names].join("\n")]));
}

/** Opens or closes a row: its head stays where it is, what it opens fades in under it. */
function toggle(row, head, key) {
  const open = row.classList.toggle("open");
  head.setAttribute("aria-expanded", String(open));
  openRows(row)[open ? "add" : "delete"](key);
  if (!open || matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const shown = [...row.cells].flatMap((cell) => (cell.contains(head) ? [...cell.children].filter((x) => x !== head) : [cell]));
  for (const part of shown) if (!part.matches(".row-beside")) part.animate?.({ opacity: [0, 1] }, { duration: 150, easing: "ease-out" });
}

/** Gives a row back as its view drew it. */
function unfold(row) {
  const was = folded.get(row);
  if (!was) return;
  folded.delete(row);
  // Not where the view drew the cell again meanwhile: what the head held went with it.
  if (was.marker.parentNode) was.marker.replaceWith(...was.nodes);
  was.head.remove();
  was.own?.remove();
  row.classList.remove("row-fold", "row-plain", "open");
  if (was.named) delete row.dataset.row;
  for (const el of row.querySelectorAll(".row-name,.row-beside,.row-said")) el.classList.remove("row-name", "row-beside", "row-said");
}

/** Reads a row before anything of its table changes: its cells with their columns' names, and the name's cell. */
function readRow(row, heads, kinds) {
  const cells = [...row.cells].map((cell, i) => ({ cell, label: cell.dataset.label ?? heads[i] ?? "" }));
  // «Nothing here yet», across the whole table, is no row of the list.
  if (!cells.length || cells[0].cell.hasAttribute("colspan")) return null;
  for (const c of cells.slice(1)) c.actions = acts(c.cell, c.label);
  const nameCell = (cells.find((c) => !c.actions && kinds.name.includes(c.label)) ?? cells[0]).cell;
  const was = folded.get(row);
  // The nodes the head holds, unless the view drew the cell again.
  const kept = was?.head.parentElement === nameCell ? was : null;
  if (was && !kept) unfold(row);
  const nodes = kept?.nodes ?? nameNodes(nameCell);
  const link = nodes.length === 1 && isElement(nodes[0]) && nodes[0].matches("a[href]") ? nodes[0] : null;
  return { row, cells, nameCell, nodes, link, kept, name: squeeze(nodes.map((n) => n.textContent).join("")) };
}

function drawRow({ row, cells, nameCell, nodes, link, kept, name }, kinds, beside, key) {
  const { said, tail, line, trouble } = glance(row, cells, nameCell, nodes, kinds);
  for (const el of row.querySelectorAll(".row-said")) if (!said.has(el)) el.classList.remove("row-said");
  for (const el of said) el.classList.add("row-said");
  // What the head does not say: none, or one value more, and the row is not folded.
  const aside = beside ? cells.filter((c) => c.actions) : [];
  const rest = cells.filter((c) => c.cell !== nameCell && !said.has(c.cell) && !empty(c.cell) && !aside.includes(c));
  const under = [...nameCell.children].filter((x) => !x.matches(".row-head,.row-head-link") && !nodes.includes(x) && !said.has(x) && !empty(x));
  const more = rest.length + under.length + (link ? 1 : 0);
  const folds = more > 1 || (more === 1 && !!(line || rest[0]?.actions || link));
  let head = kept?.head;
  if (!head || head.matches("button") !== folds) {
    const was = head;
    head = folds
      ? h("button", { class: "row-head", type: "button", "aria-expanded": "false", "data-focus-key": "row" }, h("span", { class: "row-head-name" }))
      : h("div", { class: "row-head" }, h("span", { class: "row-head-name" }));
    const slot = head.firstChild;
    const marker = kept?.marker ?? document.createComment("");
    if (link) slot.append(h("span", { dir: "auto" }));
    else {
      if (!kept) nodes[0]?.before(marker);
      slot.append(...nodes);
    }
    if (was) was.replaceWith(head);
    else nameCell.prepend(head);
    folded.set(row, { head, marker, nodes, own: kept?.own ?? null, named: kept ? kept.named : row.dataset.row === undefined });
    if (folds) head.addEventListener("click", () => toggle(row, head, folded.get(row).key));
  }
  const state = folded.get(row);
  // The name the console finds a row by when it puts the focus back (admin.js): two rows may be called the same.
  if (state.named) row.dataset.row = idOf(row) || name;
  if (link) {
    // A name that is a link: the head says it, the link is the first thing the row opens, by its address.
    head.firstChild.firstChild.textContent = name;
    link.classList.add("row-said");
    if (state.own?.href !== link.href) {
      const own = h("a", { class: "row-head-link", href: link.getAttribute("href"), target: link.target || null, rel: link.rel || null, text: link.getAttribute("href").replace(/^https?:\/\//, "") });
      if (state.own) state.own.replaceWith(own);
      else head.after(own);
      state.own = own;
    }
  }
  const parts = [head.firstChild, tail, line, trouble].filter(Boolean);
  const drawn = [...head.children];
  if (drawn.length !== parts.length || parts.some((p, i) => p !== drawn[i] && !p.isEqualNode(drawn[i]))) {
    head.replaceChildren(...parts.flatMap((p, i) => (i ? [" ", p] : [p])));
  }
  nameCell.classList.add("row-name");
  for (const c of cells) c.cell.classList.toggle("row-beside", aside.includes(c));
  row.classList.toggle("row-fold", folds);
  row.classList.toggle("row-plain", !folds);
  place(row, key);
}

/** Shows a row open or closed, as a person left it. */
function place(row, key) {
  const state = folded.get(row);
  state.key = key;
  const folds = state.head.matches("button");
  // One in which something waits for this person (`data-waits`, foldCards.js) opens by itself, once.
  const here = openRows(row);
  for (const el of row.querySelectorAll("[data-waits]")) {
    const what = `${key}\n${el.dataset.waits || squeeze(el.textContent)}`;
    if (!here.has(what)) here.add(what).add(key);
  }
  const open = folds && here.has(key);
  row.classList.toggle("open", open);
  if (folds) state.head.setAttribute("aria-expanded", String(open));
}

/** One icon (or «⋯») as a row's only action: true; other actions: false; none: null. */
function loneAction({ cells }) {
  const all = cells.filter((c) => c.actions).flatMap((c) => [...controls(c.cell)]);
  return all.length ? all.length === 1 && all[0].matches("td.row > :is(.row-act,.row-more)") : null;
}

/** What was read of each table: the names of its columns, its rows, and whether their one action stands beside the name. */
const tables = new WeakMap();

/** Folds a table's rows; of a table already read, only the ones not seen yet and those of `touched`. */
function foldTable(table, kinds, touched = new Set()) {
  // The column of the row's buttons is named for screen readers only (headRow).
  const heads = [...table.querySelectorAll(":scope > thead th")].map((th) => (th.querySelector("span") ? "" : squeeze(th.textContent)));
  const before = tables.get(table);
  const known = before?.heads.join("\n") === heads.join("\n") ? before : null;
  const facts = new Map();
  const read = new Map();
  for (const row of table.querySelectorAll(":scope > tbody > tr")) {
    const was = touched.has(row) ? null : known?.facts.get(row);
    const r = was ? null : readRow(row, heads, kinds);
    if (r) read.set(row, r);
    if (was || r) facts.set(row, was ?? { name: r.name, lone: loneAction(r) });
  }
  // One icon as the only action of every row stays beside the name: a tap less, the same all down the list.
  const lone = [...facts.values()].map((f) => f.lone);
  const beside = lone.includes(true) && !lone.includes(false);
  if (known && beside !== known.beside) for (const row of facts.keys()) if (!read.has(row)) read.set(row, readRow(row, heads, kinds));
  tables.set(table, { heads, facts, beside });
  for (const [row, key] of rowKeys(table, facts)) {
    if (read.has(row)) drawRow(read.get(row), kinds, beside, key);
    else if (folded.get(row).key !== key) place(row, key);
  }
}

/**
 * Keeps the focus where it is while `change` redraws the lists (the phone turned): a row that would hide it opens, and a
 * row's head hands it to the name on a wider screen (its link, else its cell), which hands it back.
 */
function keepFocus(change) {
  const at = document.activeElement;
  const row = at?.closest?.("table.stacked>tbody>tr");
  const cell = row && [...row.cells].find((c) => c.contains(at));
  const link = cell?.querySelector(":scope>a[href]:not(.row-head-link)");
  const named = cell && (at === cell || at === link || at.matches(".row-head,.row-head-link"));
  change();
  if (!row?.isConnected) return;
  const state = folded.get(row);
  const folds = state?.head.matches("button");
  if (!named || (state && state.head.parentElement !== cell)) {
    if (folds && !cell.matches(".row-beside")) {
      openRows(row).add(state.key);
      place(row, state.key);
    }
    if (document.activeElement !== at) at.focus({ preventScroll: true });
    return;
  }
  const next = folds ? state.head : (link ?? cell);
  if (next === cell && at !== cell) {
    next.tabIndex = -1;
    next.addEventListener("blur", () => next.removeAttribute("tabindex"), { once: true });
  }
  next.focus({ preventScroll: true });
}

/** Starts it for the whole console, also for the lists drawn later. */
export function foldRows() {
  const phone = matchMedia(PHONE);
  const kinds = columnKinds();
  /** Folds the tables of a map, each with its rows that changed. */
  const fold = (found) => {
    for (const [table, rows] of found) foldTable(table, kinds, rows);
    watch.takeRecords();
  };
  const changed = (records, found = new Map()) => {
    const note = (table, row) => {
      if (!found.has(table)) found.set(table, new Set());
      if (row) found.get(table).add(row);
    };
    for (const { target, addedNodes } of records) {
      const el = isElement(target) ? target : target.parentElement;
      const table = el?.closest(LISTS);
      if (table) note(table, el.closest("tr"));
      for (const node of addedNodes) if (isElement(node)) for (const t of node.matches(LISTS) ? [node] : node.querySelectorAll(LISTS)) note(t);
    }
    fold(found);
  };
  const watch = new MutationObserver((records) => changed(records));
  // A role chosen in its row changes no node.
  const chosen = (e) => {
    const table = e.target.closest?.(LISTS);
    if (table) changed(watch.takeRecords(), new Map([[table, new Set([e.target.closest("tr")])]]));
  };
  const apply = () => {
    if (phone.matches) {
      watch.observe(document.body, { childList: true, characterData: true, subtree: true });
      document.addEventListener("change", chosen);
      fold([...document.querySelectorAll(LISTS)].map((table) => [table]));
    } else {
      watch.disconnect();
      document.removeEventListener("change", chosen);
      for (const row of document.querySelectorAll("tr:is(.row-fold,.row-plain)")) {
        tables.delete(row.closest("table"));
        unfold(row);
      }
    }
  };
  phone.addEventListener("change", () => keepFocus(apply));
  apply();
}

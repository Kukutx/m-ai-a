// ------------------------------------------------------------------ audit log
import { allowed } from "../lib/auth.js";
import { actionLabel, knownAction, RESOURCES } from "../lib/auditLabels.js";
import { filterField, filterPanel } from "../lib/filters.js";
import { tx } from "../lib/i18n.js";
import { api, busy, errorNotice, fmtDate, h, headRow, modal, helpLine } from "../lib/ui.js";

/**
 * Lists that give the names of what entries changed, by the entry's target type: read once a page shows such an
 * entry, and only when this role can read them. An object deleted since keeps the name sent with the change, or its type.
 */
const NAME_LISTS = {
  "/assistants": ["assistants"],
  "/widgets": ["widgets", "channels", "readiness"],
  "/sources": ["sources", "documents", "answers", "import-file", "import"],
  "/playbooks": ["playbooks"],
  "/evals": ["evals", "eval-runs", "eval-cases"],
  "/actions": ["actions"],
  "/webhooks": ["webhooks"],
  "/mcp-servers": ["mcp-servers"],
  "/users": ["users", "public-name"],
  "/keys": ["keys"],
};
const LIST_PERMS = { "/users": "security:manage", "/keys": "security:manage" };

/** The name of what was changed, when it is known: the object as it is named now, else the name sent with the change. */
const targetName = (e, names) => {
  const c = e.changes && typeof e.changes === "object" ? e.changes : {};
  // A playbook's title, not its code name; a person's name, else their e-mail.
  const name = names.get(e.target.id) ?? e.target.name ?? c.title ?? c.name ?? c.email ?? null;
  return typeof name === "string" && name.trim() ? name : null;
};
/** Which page or folder of a source was left out of the answers or used again: the target is the source. */
const targetPart = (e) => (/^sources\.(?:leave-out(?:-moved|-by-address)?|put-back)$/.test(e.action) ? (e.changes?.title ?? e.changes?.folder ?? null) : null);
/** What kind of thing was changed, in a word, when it has no name. */
const targetType = (e) => RESOURCES[e.target.type] ?? null;
const actorName = (a) => a.name ?? (a.type === "system" ? tx("System") : (a.id ?? a.type));

/** Requests a search by name makes at most before it stops and offers «Load more» (each reads a bounded part of the log). */
const SEARCH_READS = 20;

export async function auditLog(main) {
  const table = h("tbody");
  const more = h("button", { class: "btn", type: "button", text: tx("Load more"), hidden: true });
  const status = h("div");
  const kind = h(
    "select",
    { style: "width:auto;max-width:260px" },
    h("option", { value: "", text: tx("Everything") }),
    Object.entries(RESOURCES)
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([v, t]) => h("option", { value: v, text: t })),
  );
  const from = h("input", { type: "date", "aria-label": tx("From") });
  const to = h("input", { type: "date", "aria-label": tx("To") });
  const filter = h("input", { type: "search", placeholder: tx("Search by name or ID"), style: "flex:1;min-width:220px;width:auto" });
  const card = h("div", { class: "card" }, h("table", { class: "stacked au-list" }, headRow(tx("When"), tx("Action"), tx("What"), tx("By"), ""), table), more);
  let cursor = null;
  let seq = 0;
  /** Names of the objects entries point at, by ID, from the lists read so far. */
  const names = new Map();
  /** The lists read or being read, by path: a load that needs one waits for the same request; a failed one is asked again next time. */
  const lists = new Map();
  /** Reads the lists that name the targets of these entries; a list this role cannot read is skipped. */
  const learnNames = async (entries) => {
    const types = new Set(entries.map((e) => e.target.type));
    const wanted = Object.entries(NAME_LISTS).filter(([path, kinds]) => kinds.some((k) => types.has(k)) && allowed(LIST_PERMS[path] ?? "config:read"));
    await Promise.all(
      wanted.map(([path]) => {
        if (!lists.has(path)) {
          const reading = api("GET", path).then(
            (r) => {
              for (const x of Array.isArray(r) ? r : (r?.items ?? [])) {
                const name = x?.title ?? x?.name ?? x?.email;
                if (typeof x?.id === "string" && typeof name === "string" && name.trim()) names.set(x.id, name);
              }
            },
            // Without its names the entries show their kind; the next load asks again.
            () => lists.delete(path),
          );
          lists.set(path, reading);
        }
        return lists.get(path);
      }),
    );
  };

  const query = () => {
    const p = new URLSearchParams({ limit: "100" });
    const q = filter.value.trim();
    // An action's code ("keys.create") is that action; anything else, the name or the ID of what was changed (the server
    // finds it as named now or as sent with the change).
    if (q && !kind.value && knownAction(q)) p.set("action", q);
    else if (q) p.set("q", q);
    if (kind.value) p.set("action", kind.value);
    // Whole days in this browser's time zone.
    if (from.value) p.set("from", new Date(`${from.value}T00:00:00`).toISOString());
    if (to.value) {
      // The midnight after it: a day is 23 or 25 hours long when the clocks change.
      const end = new Date(`${to.value}T00:00:00`);
      end.setDate(end.getDate() + 1);
      p.set("to", end.toISOString());
    }
    return p;
  };

  const row = (e) => {
    const name = targetName(e, names);
    const type = targetType(e);
    const part = targetPart(e);
    return h(
      "tr",
      { "data-id": e.id },
      h("td", { class: "small", "data-label": tx("When"), text: fmtDate(e.at) }),
      h("td", { "data-label": tx("Action") }, h("span", { class: "badge", text: actionLabel(e.action) }), e.status >= 400 ? h("span", { class: "badge warn", text: tx("not done") }) : null),
      // The name when it is known, else what kind of thing it is: the ID is in Details.
      h("td", { class: "small", "data-label": tx("What") }, name ? h("div", { dir: "auto", text: name }) : type ? h("div", { class: "muted", text: type }) : "—", part ? h("div", { class: "muted", dir: "auto", text: part }) : null),
      h("td", { class: "small", dir: "auto", "data-label": tx("By"), text: actorName(e.actor) }),
      h(
        "td",
        { class: "row" },
        h("button", {
          class: "btn",
          type: "button",
          text: tx("Details"),
          onclick: () => details(e, names),
        }),
      ),
    );
  };

  /** From a change of the filter until the entries it finds are there. */
  let renewing = false;
  /** The filter changed and its entries could not be read: the list still shows the ones before. */
  let stale = false;
  /** Loads the first page again (reset) or the next one; an answer to an older request is dropped. */
  const load = async (reset) => {
    // The next entries of a list whose filter just changed would come under the old ones.
    if (!reset && renewing) return;
    reset ||= stale;
    const mine = ++seq;
    if (reset) {
      renewing = true;
      stale = true;
      cursor = null;
    }
    const p = query();
    if (cursor && !reset) p.set("cursor", cursor);
    card.setAttribute("aria-busy", "true");
    try {
      let page = await api("GET", `/audit-log?${p}`);
      // A search reads a bounded part of the log per request: one that found nothing there goes on by itself, saying so.
      for (let reads = 1; !page.items.length && page.nextCursor && reads < SEARCH_READS && mine === seq; reads++) {
        if (reads === 1) status.replaceChildren(h("p", { class: "muted", role: "status", text: tx("Searching…") }));
        p.set("cursor", page.nextCursor);
        page = await api("GET", `/audit-log?${p}`);
      }
      if (mine !== seq) return;
      await learnNames(page.items);
      if (mine !== seq) return;
      status.replaceChildren();
      if (reset) table.replaceChildren();
      stale = false;
      table.querySelector("tr.empty")?.remove();
      table.append(...page.items.map(row));
      cursor = page.nextCursor;
      more.hidden = !cursor;
      // Not «No entries» while older entries are still to be searched.
      const none = cursor ? tx("Nothing found in the most recent entries. Load more to search further back.") : tx("No entries.");
      if (!table.children.length) table.append(h("tr", { class: "empty" }, h("td", { colspan: 5, class: "muted", text: none })));
    } catch (err) {
      if (mine === seq) status.replaceChildren(errorNotice(err));
    } finally {
      if (mine === seq) {
        card.removeAttribute("aria-busy");
        renewing = false;
      }
    }
  };
  more.onclick = (e) => busy(e.currentTarget, () => load(false));
  let t = null;
  const later = () => {
    clearTimeout(t);
    renewing = true;
    t = setTimeout(() => void load(true), 300);
  };
  // Shown in the panel while something narrows the list.
  const clear = h("button", { class: "btn ghost panel-clear", type: "button", text: tx("Clear filters"), hidden: true });
  const narrowed = () => (clear.hidden = !(filter.value || kind.value || from.value || to.value));
  filter.oninput = () => (narrowed(), later());
  // On a phone the kind and the days are behind «Filters», beside the search, as in the Inbox.
  const filtersBox = h(
    "div",
    { class: "filter-panel" },
    h("label", { class: "check" }, tx("What was changed"), kind),
    // The two ends of one period: on a narrow window they go to the next line together.
    h("div", { class: "filter-days" }, h("label", { class: "check" }, tx("From"), from), h("label", { class: "check" }, tx("To"), to)),
    clear,
  );
  const filtersControl = filterPanel(filtersBox);
  const chose = () => {
    filtersControl.setCount([kind.value, from.value || to.value].filter(Boolean).length);
    narrowed();
    clearTimeout(t);
    load(true);
  };
  for (const el of [kind, from, to]) el.onchange = chose;
  clear.onclick = () => {
    for (const el of [kind, from, to, filter]) el.value = "";
    // The button goes with what it cleared: the focus stays in the panel.
    kind.focus({ preventScroll: true });
    chose();
  };

  // The first entries before the page is drawn, as on every page: drawn empty first, its table moved when they came.
  await load(true);
  main.append(
    helpLine(tx("Every change and export. Entries cannot be changed."), tx("Changes made here or through the admin API, and every export of conversations. To keep a copy elsewhere, add a webhook for the event “A change is recorded in the audit log”."), "muted"),
    h(
      "div",
      { class: "row filters", style: "margin-bottom:12px" },
      filtersBox,
      filterField(tx("Name or ID of what was changed"), filter, { short: true }),
      filtersControl.button,
    ),
    status,
    card,
  );
  filtersControl.listen();
}

/** One entry in words, with the full record (request body, address, IDs) folded away. */
function details(e, names) {
  const rows = [
    [tx("When"), fmtDate(e.at)],
    [tx("Action"), actionLabel(e.action)],
    [tx("What"), [targetName(e, names) ?? targetType(e), e.target.id].filter(Boolean).join(" · ") || "—"],
    [tx("By"), actorName(e.actor)],
    [tx("IP address"), e.ip ?? "—"],
  ];
  modal(
    actionLabel(e.action),
    h(
      "div",
      {},
      h("table", {}, h("tbody", {}, rows.map(([k, v]) => h("tr", {}, h("th", { scope: "row", text: k }), h("td", { dir: "auto", text: v }))))),
      h(
        "details",
        { class: "fold box", style: "margin-top:12px" },
        h("summary", {}, h("strong", { text: tx("Technical details") })),
        h("pre", { class: "small mono", style: "white-space:pre-wrap", text: JSON.stringify(e, null, 2) }),
      ),
    ),
    { wide: true },
  );
}

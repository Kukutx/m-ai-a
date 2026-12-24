// Where a conversation comes from (1.0.51): its site (widget; a channel in the Inbox's words since 1.0.54) and assistant,
// as a name with a small mark before it, and the filters by site and assistant of the Inbox, Conversations and Insights.
// People limited to some sites get only those from the server.
import { allowed } from "./auth.js";
import { filterField } from "./filters.js";
import { tx } from "./i18n.js";
import { api, h } from "./ui.js";

/** The mark before a site's name: one colour for all, since with a few sites colours made from their ids already look alike. */
export const siteDot = () => h("span", { class: "ib-dot", "aria-hidden": "true" });

/** The sites and assistants the person may see, with their names by id; none for roles that cannot read them. */
export async function sources() {
  const [w, a] = await Promise.all([
    allowed("config:read") ? api("GET", "/widgets").catch(() => []) : [],
    allowed("config:read") ? api("GET", "/assistants").catch(() => []) : [],
  ]);
  const widgets = [...w].sort((x, y) => x.name.localeCompare(y.name));
  const assistants = [...a].sort((x, y) => x.name.localeCompare(y.name));
  return { widgets, assistants, siteName: new Map(widgets.map((x) => [x.id, x.name])), assistantName: new Map(assistants.map((x) => [x.id, x.name])) };
}

/** "Site · Assistant" of a conversation, from the names known; empty when none is. */
export const fromText = (src, c) => [src.siteName.get(c.widgetId), src.assistantName.get(c.assistantId)].filter(Boolean).join(" · ");

/**
 * The order of the Inbox's channels (1.0.54: a website's widget and a messaging channel alike): those with requests
 * waiting first, the most waiting first, then the rest by name. Set once, when the Inbox first opens (`before`: the
 * order already set, kept as it is; channels new since then go after it, by name), so no channel moves while someone
 * works: as ids.
 */
export function channelOrder(widgets, waitingBy = {}, before = null) {
  const waiting = (w) => waitingBy[w.id] ?? 0;
  const byWaiting = (a, b) => waiting(b) - waiting(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  if (!before) return [...widgets].sort(byWaiting).map((w) => w.id);
  const known = new Set(before);
  return [...before, ...widgets.filter((w) => !known.has(w.id)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((w) => w.id)];
}

/** More channels than this, and the Inbox names only those with work; the list of all of them has a search. */
export const CHANNELS_FEW = 8;

/**
 * The Inbox's channels as its views list them, in `order` (see channelOrder): all of them when they are `few`, else those
 * with requests waiting, the one chosen and those `kept` (they had requests waiting a moment ago), so waiting work and the
 * filter in use are never out of sight; the idle ones are only in the list of every channel. Those kept come first, in the
 * order they came in: a channel that joins them moves none.
 */
export function channelRail(widgets, waitingBy = {}, current = "", few = CHANNELS_FEW, order = channelOrder(widgets, waitingBy), kept = new Set()) {
  const byId = new Map(widgets.map((w) => [w.id, w]));
  const shown = [];
  const hidden = [];
  const all = widgets.length <= few;
  for (const w of [...new Set([...(all ? [] : kept), ...order])].map((id) => byId.get(id)).filter(Boolean)) (all || waitingBy[w.id] > 0 || w.id === current || kept.has(w.id) ? shown : hidden).push(w);
  return { shown, hidden };
}

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
/** The sites whose name has `text` in it, whatever its accents and capitals. */
export const sitesNamed = (widgets, text) => widgets.filter((w) => plain(w.name).includes(plain(text)));

/**
 * The site and assistant filters, each only when there is more than one to choose from. `channels`: the Inbox's words,
 * where a website's widget and a messaging channel are both a channel.
 */
export function sourceSelects(src, current, onChange, { channels = false } = {}) {
  return [
    src.widgets.length > 1
      ? filterField(
          channels ? tx("Channel") : tx("Site"),
          h(
            "select",
            { onchange: (e) => onChange({ site: e.target.value }) },
            h("option", { value: "", text: channels ? tx("All channels") : tx("All sites") }),
            src.widgets.map((w) => h("option", { value: w.id, text: w.name, selected: w.id === current.site })),
          ),
        )
      : null,
    src.assistants.length > 1
      ? filterField(
          tx("Assistant"),
          h(
            "select",
            { onchange: (e) => onChange({ assistant: e.target.value }) },
            h("option", { value: "", text: tx("All assistants") }),
            src.assistants.map((a) => h("option", { value: a.id, text: a.name, selected: a.id === current.assistant })),
          ),
        )
      : null,
  ].filter(Boolean);
}

/** The filters of the URL (`#/page?site=…&assistant=…&q=…`) and the API's names for them. */
export function urlFilters() {
  const p = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const f = { site: p.get("site") ?? "", assistant: p.get("assistant") ?? "", q: p.get("q") ?? "" };
  const api = new URLSearchParams();
  if (f.site) api.set("widgetId", f.site);
  if (f.assistant) api.set("assistantId", f.assistant);
  if (f.q) api.set("q", f.q);
  return { ...f, params: p, query: api.toString() };
}

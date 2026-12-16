// Where a conversation comes from (1.0.51): its site (widget; a channel in the Inbox's words since 1.0.52) and assistant,
// as a name and a small mark of its own, and the filters by site and assistant of the Inbox, Conversations and Insights.
// People limited to some sites get only those from the server.
import { allowed } from "./auth.js";
import { tx } from "./i18n.js";
import { api, h } from "./ui.js";

/** A site's colour, from its id: the same on every screen and every visit. */
export function siteHue(id) {
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return n % 360;
}
export const siteDot = (id) => h("span", { class: "ib-dot", style: `--hue:${siteHue(id)}`, "aria-hidden": "true" });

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
 * The Inbox's channels (1.0.52: a website's widget and a messaging channel alike), as its column of views lists them:
 * those with requests waiting first, the most waiting first, then the rest by name. The first `shown` are in sight; the
 * others behind «More channels», open from the start when the one chosen is among them.
 */
export function channelRail(widgets, waitingBy = {}, current = "", shown = 8) {
  const waiting = (w) => waitingBy[w.id] ?? 0;
  const order = [...widgets].sort((a, b) => waiting(b) - waiting(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const hidden = order.slice(shown);
  return { shown: order.slice(0, shown), hidden, open: !!current && hidden.some((w) => w.id === current) };
}

/**
 * The site and assistant filters, each only when there is more than one to choose from. `channels`: the Inbox's words,
 * where a website's widget and a messaging channel are both a channel.
 */
export function sourceSelects(src, current, onChange, { channels = false } = {}) {
  return [
    src.widgets.length > 1
      ? h(
          "select",
          { "aria-label": channels ? tx("Channel") : tx("Site"), style: "width:auto;max-width:16em", onchange: (e) => onChange({ site: e.target.value }) },
          h("option", { value: "", text: channels ? tx("All channels") : tx("All sites") }),
          src.widgets.map((w) => h("option", { value: w.id, text: w.name, selected: w.id === current.site })),
        )
      : null,
    src.assistants.length > 1
      ? h(
          "select",
          { "aria-label": tx("Assistant"), style: "width:auto;max-width:16em", onchange: (e) => onChange({ assistant: e.target.value }) },
          h("option", { value: "", text: tx("All assistants") }),
          src.assistants.map((a) => h("option", { value: a.id, text: a.name, selected: a.id === current.assistant })),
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

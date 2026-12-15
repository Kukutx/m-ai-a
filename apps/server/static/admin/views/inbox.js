// ------------------------------------------------------------------ inbox (live handoffs)
// 1.0.51: three panes, as in mature help desks. Views on the left, what needs a person now first; the list of the view,
// each request with the site and assistant it came from; the conversation with a quiet composer and quick replies.
// Filters (site, assistant, search) and saved views for teams with many sites; everything else stays behind a click.
import { allowed, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { announce, api, busy, busySubmit, confirmAction, errorText, fmtDate, fmtElapsed, fmtNumber, guardUnsaved, h, icon, maskedText, modal, notice, present, safely, showError } from "../lib/ui.js";
import { refreshLater, route } from "../lib/nav.js";
import { alertSettings, checkWaitingNow, chime, saveAlertSettings } from "../lib/waiting.js";
import { correctButton } from "./answers.js";
import { attachmentThumbs, endedBadge, endedText, messageBody, runTraces, traceButton, waitedSince, waitedText, waitState } from "./conversations.js";
import { outsideHoursBanner } from "./hours.js";
import { addressText, channelName } from "./channels.js";
import { quickReplies } from "./replies.js";
import { fromText, siteDot, sourceSelects, sources } from "../lib/sites.js";

/** The last activity in few characters, as in mail lists: the time today, the day this year, else the date. */
function shortWhen(s) {
  const d = new Date(s);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(LANG, { day: "numeric", month: "short" });
  return d.toLocaleDateString(LANG, { year: "numeric", month: "numeric", day: "numeric" });
}

/** The inbox's views: what needs a person now first. `count` names the field of /conversations/counts. */
const VIEWS = (hours) => [
  { id: "waiting", label: tx("Waiting"), query: "handoff=waiting&sort=waiting_oldest", count: "waiting", urgent: true },
  { id: "unanswered", label: tx("Unanswered"), heading: tx("Unanswered over {0} h", fmtNumber(hours)), hint: tx("Waiting over {0} h, nobody took them", fmtNumber(hours)), query: "handoff=waiting&sort=waiting_oldest&stale=only", count: "unanswered", warn: true },
  { id: "mine", label: tx("Mine"), query: "handoff=active&assignee=me", count: "mine" },
  { id: "active", label: tx("Active"), query: "handoff=active", count: "active" },
  { id: "resolved", label: tx("Resolved"), query: "handoff=resolved", count: "resolved", hint: tx("Last 30 days") },
];

/** Conversations per request (the API takes up to 200). */
const PAGE = 100;

/** Why no draft could be written (409 `details.reason`). */
const DRAFT_PROBLEMS = () => ({
  no_model: tx("Drafting needs a language model: connect one under AI models."),
  no_visitor_message: tx("The visitor has not written anything yet."),
  no_new_visitor_message: tx("The visitor has not written since the team's last reply."),
  draft_failed: tx("The model did not return a draft. Try again, or check the model under AI models."),
});

/** What the visitor left with the leave-a-contact form (1.0.49): e-mail and phone as links, then their message. */
function contactLine(k, channel = null) {
  // Left on a channel (1.0.52): no e-mail or phone, the chat is the way back.
  if (channel && !k.email && !k.phone) return h("div", { class: "small", dir: "auto", text: tx("Request left on {0}: reply in this chat.", channelName(channel.provider)) });
  const parts = [
    k.email ? h("a", { href: `mailto:${k.email}`, dir: "ltr", text: k.email }) : null,
    k.phone ? h("a", { href: `tel:${k.phone.replace(/[^\d+]/g, "")}`, dir: "ltr", text: k.phone }) : null,
  ].filter(Boolean);
  return h(
    "div",
    { class: "ib-contact", dir: "auto" },
    h("span", { text: `${tx("Contact left by the visitor:")} ` }),
    ...parts.flatMap((a, i) => (i ? [" · ", a] : [a])),
    k.message ? h("span", { class: "muted", dir: "auto", text: ` — ${k.message}` }) : null,
  );
}
/** Who asked: a person on a channel by the channel, an anonymous visitor with a short id hint. */
const subjectText = (c) =>
  c.channel ? tx("Person on {0}", channelName(c.channel.provider)) : c.subjectKind === "anonymous" ? tx("Anonymous visitor ({0})", c.subjectId.replace(/^anon:/, "").slice(0, 6)) : c.subjectId.slice(0, 40);

/** Whether a reply sent now reaches the person: their last message is less than the provider's window ago. */
const windowOpen = (w) => !!w.closesAt && Date.parse(w.closesAt) > Date.now();

/** Why a text to a person on a channel was not delivered, from its `error`. */
const failedText = (o) =>
  o.error === "expired"
    ? tx("Not delivered: the person did not write again in time, so it was never sent.")
    : o.error === "opted_out"
      ? tx("Not delivered: the person wrote STOP. Nothing is sent until they write again.")
      : tx("Not delivered: the channel refused it ({0}).", o.error || tx("no reason given"));

/** The name visitors see when this person answers: set in My account and kept with the account, else the first name. */
export const visitorName = () => me?.visitorName ?? "";
/**
 * Before 1.0.51 a name for visitors was kept in each browser: one chosen there moves to the account, once (unless the
 * account has one), and leaves the browser.
 */
export async function adoptBrowserName() {
  const key = `m-ai-a-admin-visitor-name:${me?.id ?? ""}`;
  let saved = null;
  try {
    saved = localStorage.getItem(key);
  } catch {}
  if (me?.type !== "user" || saved === null) return;
  try {
    if (saved.trim() && me.publicName == null) Object.assign(me, await api("PUT", "/me/public-name", { publicName: saved.trim().slice(0, 80) }));
  } catch {
    // Not a name the server takes: the account keeps the first name.
  } finally {
    try { localStorage.removeItem(key); } catch {}
  }
}

// Saved views: a name and its filters, per person, in this browser.
const viewsKey = () => `m-ai-a-admin-inbox-views:${me?.id ?? ""}`;
function savedViews() {
  try {
    const list = JSON.parse(localStorage.getItem(viewsKey()) ?? "[]");
    return Array.isArray(list) ? list.filter((v) => v && typeof v.name === "string").slice(0, 30) : [];
  } catch {
    return [];
  }
}
function storeViews(list) {
  try { localStorage.setItem(viewsKey(), JSON.stringify(list.slice(0, 30))); } catch {}
}

/** Sound and browser notification for new requests, chosen per browser; both off at first. In a dialog, behind a click. */
function alertsBox() {
  return h("button", { class: "ib-foot-link", type: "button", text: tx("Alerts"), onclick: () => modal(tx("Alerts"), alertsBody()) });
}

function alertsBody() {
  const s = alertSettings();
  const supported = "Notification" in window;
  const note = h("span", { class: "small muted", "aria-live": "polite" });
  const sound = h("input", { type: "checkbox", checked: s.sound });
  const notify = h("input", { type: "checkbox", checked: s.notify && supported && Notification.permission === "granted", disabled: !supported });
  sound.onchange = () => {
    saveAlertSettings({ sound: sound.checked });
    // A sample now, which also lets the browser play sounds later.
    if (sound.checked) chime();
  };
  notify.onchange = async () => {
    note.textContent = "";
    if (!notify.checked) return saveAlertSettings({ notify: false });
    // The browser asks the person only now, after their click.
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      notify.checked = false;
      saveAlertSettings({ notify: false });
      note.textContent = tx("The browser blocks notifications for this site: allow them in the browser's site settings, then turn this on again.");
      return;
    }
    saveAlertSettings({ notify: true });
  };
  if (!supported) note.textContent = tx("This browser cannot show notifications.");
  return h(
      "div",
      { class: "ib-more-body" },
      h("label", { class: "check" }, sound, tx("Sound when a visitor starts waiting")),
      h("label", { class: "check" }, notify, tx("Browser notification when a visitor starts waiting")),
      h("span", { class: "muted small", text: tx("Only in this browser, while the console is open in a tab.") }),
      note,
  );
}

/** When a request counts as unanswered: the organization's setting, for those who may change it. */
function staleSetting(hours) {
  if (!allowed("security:manage")) return null;
  return h("button", { class: "ib-foot-link", type: "button", text: tx("Unanswered after"), onclick: () => modal(tx("Unanswered after"), staleBody(hours)) });
}

function staleBody(hours) {
  const input = h("input", { type: "number", min: 1, max: 720, value: hours, style: "width:6em", "aria-label": tx("Hours") });
  const note = h("span", { class: "muted", "aria-live": "polite" });
  const save = h("button", {
    class: "btn",
    type: "button",
    text: tx("Save"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        const n = Number(input.value);
        if (!Number.isInteger(n) || n < 1 || n > 720) return (note.textContent = tx("From 1 to 720 hours."));
        try {
          await api("PATCH", "/settings", { inboxStaleHours: n });
          input.closest("dialog")?.close();
          route();
        } catch (err) {
          note.textContent = errorText(err);
        }
      }),
  });
  return h(
      "div",
      { class: "ib-more-body" },
      h("span", { class: "muted", text: tx("A request nobody took for this long goes to Unanswered. Nothing is closed by itself: it may hold a contact to call back.") }),
      h("div", { class: "row" }, input, h("span", { text: tx("hours") }), save),
      note,
  );
}

export async function inbox(main) {
  await adoptBrowserName();
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const tab = params.get("tab") ?? "waiting";
  const openId = params.get("c");
  const site = params.get("site") ?? "";
  const assistant = params.get("assistant") ?? "";
  const q = params.get("q") ?? "";
  const filtered = !!(site || assistant || q);
  const state = { tab, c: openId, site, assistant, q };
  const go = (next) => {
    const s = { ...state, ...next };
    const p = new URLSearchParams();
    p.set("tab", s.tab);
    for (const k of ["site", "assistant", "q", "c"]) if (s[k]) p.set(k, s[k]);
    location.hash = `#/inbox?${p}`;
  };
  const filterQuery = () => {
    const p = new URLSearchParams();
    if (site) p.set("widgetId", site);
    if (assistant) p.set("assistantId", assistant);
    if (q) p.set("q", q);
    return p.toString();
  };
  const withFilters = (base) => [base, filterQuery()].filter(Boolean).join("&");

  // What the page needs, at once: the counts, the sites' and assistants' names, the hours (only for roles that may read them).
  const [counts, src, hoursView] = await Promise.all([
    api("GET", `/conversations/counts${filterQuery() ? `?${filterQuery()}` : ""}`).catch(() => null),
    sources(),
    allowed("config:read") ? api("GET", "/operator-hours").catch(() => null) : null,
  ]);
  const hours = counts?.staleHours ?? 24;
  const views = VIEWS(hours);
  const view = views.find((v) => v.id === tab) ?? views[0];
  const { widgets, assistants, siteName } = src;
  const fetchPage = (after) => api("GET", `/conversations?limit=${PAGE}&${withFilters(view.query)}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`);
  const first = await fetchPage();
  let items = first.items;
  let cursor = first.nextCursor;
  const canReply = allowed("conversations:reply");

  // ------------------------------------------------------------ views (left)
  const countOf = (v, from = counts) => (from ? from[v.count] : null);
  const viewLink = (v, from = counts) => {
    const n = countOf(v, from);
    const current = v.id === view.id;
    return h(
      "a",
      {
        class: `ib-view${current ? " current" : ""}${v.warn && n ? " warn" : ""}${v.urgent && n ? " urgent" : ""}`,
        href: `#/inbox?${new URLSearchParams({ tab: v.id, ...(site ? { site } : {}), ...(assistant ? { assistant } : {}), ...(q ? { q } : {}) })}`,
        "aria-current": current ? "page" : "false",
        "data-view": v.id,
        title: v.hint ?? "",
      },
      h("span", { class: "ib-view-name", text: v.label }),
      n === null || n === undefined || (v.warn && !n) ? null : h("span", { class: "ib-count", text: fmtNumber(n) }),
    );
  };
  // Sites, only when there are several: the waiting ones first.
  const bySite = counts?.waitingBySite ?? {};
  // A fixed order, so a site stays where the eye left it while counts change.
  const sites = [...widgets].sort((a, b) => a.name.localeCompare(b.name));
  const siteLink = (w) =>
    h(
      "a",
      {
        class: `ib-view ib-site${w.id === site ? " current" : ""}`,
        href: `#/inbox?${new URLSearchParams({ tab: view.id, ...(w.id === site ? {} : { site: w.id }), ...(assistant ? { assistant } : {}), ...(q ? { q } : {}) })}`,
        "aria-current": w.id === site ? "true" : "false",
        title: w.id === site ? tx("Show every site") : tx("Only {0}", w.name),
      },
      siteDot(w.id),
      h("span", { class: "ib-view-name", dir: "auto", text: w.name }),
      bySite[w.id] ? h("span", { class: "ib-count quiet", text: fmtNumber(bySite[w.id]) }) : null,
    );
  const SHOWN_SITES = 8;
  const moreSites = sites.length > SHOWN_SITES ? h("details", { class: "ib-more" }, h("summary", { text: tx("All sites ({0})", fmtNumber(sites.length)) }), h("div", { class: "ib-views" }, sites.slice(SHOWN_SITES).map(siteLink))) : null;
  const mine = savedViews();
  const rail = h(
    "nav",
    { class: "ib-rail", "aria-label": tx("Inbox views") },
    h("div", { class: "ib-views" }, views.map((v) => viewLink(v))),
    sites.length > 1 ? h("div", { class: "ib-rail-group ib-sites" }, h("div", { class: "ib-rail-label", text: tx("Sites") }), h("div", { class: "ib-views" }, sites.slice(0, SHOWN_SITES).map(siteLink)), moreSites) : null,
    mine.length
      ? h(
          "div",
          { class: "ib-rail-group ib-mine" },
          h("div", { class: "ib-rail-label", text: tx("My views") }),
          h(
            "div",
            { class: "ib-views" },
            mine.map((v, i) =>
              h(
                "div",
                { class: "ib-saved" },
                h("a", { class: "ib-view", href: `#/inbox?${new URLSearchParams(Object.entries({ tab: v.tab, site: v.site, assistant: v.assistant, q: v.q }).filter(([, x]) => x))}`, dir: "auto", text: v.name }),
                h("button", { class: "ib-x", type: "button", "aria-label": tx("Remove the view {0}", v.name), text: "×", onclick: () => (storeViews(mine.filter((_, j) => j !== i)), route()) }),
              ),
            ),
          ),
        )
      : null,
    h("div", { class: "ib-rail-foot" }, alertsBox(), staleSetting(hours), canReply ? h("a", { class: "ib-foot-link", href: "#/replies", text: tx("Quick replies") }) : null),
  );

  // ------------------------------------------------------------ list (middle)
  const list = h("div", { class: "ib-list", role: "list" });
  const nodes = new Map();
  const selected = new Set();
  const emptyText = filtered
    ? tx("Nothing here with these filters.")
    : view.id === "waiting"
      ? tx("Nobody is waiting. Requests appear here as soon as a visitor asks for a person.")
      : view.id === "unanswered"
        ? tx("Every request has been taken within {0} hours.", fmtNumber(hours))
        : tx("Nothing here.");
  const empty = h("p", { class: "ib-empty", text: emptyText });
  const more = h("button", { class: "btn ghost", type: "button", style: "margin:8px auto;display:flex", text: tx("Load more"), hidden: true });
  const staleMs = hours * 3600_000;
  const bulkBar = h("div", { class: "ib-bulk", hidden: true });
  const drawBulk = () => {
    bulkBar.hidden = !selected.size;
    if (!selected.size) return bulkBar.replaceChildren();
    const ids = [...selected];
    const each = async (button, fn, done) =>
      busy(button, async () => {
        let ok = 0;
        const failed = [];
        for (const id of ids) {
          try {
            await fn(id);
            ok++;
          } catch (err) {
            failed.push(errorText(err));
          }
        }
        selected.clear();
        checkWaitingNow();
        announce(done(ok));
        if (failed.length) showError(failed[0]);
        route();
      });
    bulkBar.replaceChildren(
      h("span", { class: "ib-bulk-n", text: tx("Selected: {0}", fmtNumber(ids.length)) }),
      canReply && view.id !== "resolved"
        ? h("button", {
            class: "btn",
            type: "button",
            text: tx("Take over"),
            onclick: (e) => each(e.currentTarget, (id) => api("POST", `/conversations/${encodeURIComponent(id)}/assign`, {}), (n) => tx("{0} taken over.", fmtNumber(n))),
          })
        : null,
      canReply && view.id !== "resolved"
        ? h("button", {
            class: "btn",
            type: "button",
            text: tx("Resolve"),
            onclick: async (e) => {
              const b = e.currentTarget;
              if (!(await confirmAction(plural(ids.length, tx("Close {0} request?", fmtNumber(ids.length)), tx("Close {0} requests?", fmtNumber(ids.length))), tx("Resolve"), { danger: false }))) return;
              each(b, (id) => api("POST", `/conversations/${encodeURIComponent(id)}/release`, { resolve: true }), (n) => tx("{0} closed.", fmtNumber(n)));
            },
          })
        : null,
      h("button", { class: "btn ghost ib-bulk-x", type: "button", "aria-label": tx("Clear selection"), title: tx("Clear selection"), text: "×", onclick: () => (selected.clear(), list.querySelectorAll(".ib-check").forEach((x) => (x.checked = false)), drawBulk()) }),
    );
  };
  const itemOf = (c) => {
    let el = nodes.get(c.id);
    if (!el) {
      const check = h("input", { type: "checkbox", class: "ib-check", "aria-label": tx("Select") });
      check.onchange = () => {
        if (check.checked) selected.add(c.id);
        else selected.delete(c.id);
        el.classList.toggle("picked", check.checked);
        drawBulk();
      };
      const open = h("a", { class: "ib-open", href: "#" });
      el = h("div", { class: "ib-item", role: "listitem" }, canReply ? check : null, open);
      nodes.set(c.id, el);
    }
    const open = el.querySelector(".ib-open");
    open.href = `#/inbox?${new URLSearchParams(Object.entries({ tab: view.id, site, assistant, q, c: c.id }).filter(([, x]) => x))}`;
    el.classList.toggle("current", c.id === openId);
    if (c.id === openId) open.setAttribute("aria-current", "true");
    else open.removeAttribute("aria-current");
    const check = el.querySelector(".ib-check");
    if (check) check.setAttribute("aria-label", tx("Select: {0}", maskedText(c.title) || tx("(untitled)")));
    // In the waiting views, how long the request has waited (see waitedSince); elsewhere, the last activity.
    const since = (view.id === "waiting" || view.id === "unanswered") && c.waitingSince ? waitedSince(c) : null;
    const age = since ? Date.now() - Date.parse(since) : null;
    const time = since ? fmtElapsed(age) : shortWhen(c.updatedAt);
    const ended = since ? null : endedText(c);
    const from = fromText(src, c);
    const key = JSON.stringify([c.title, c.handoffReason, c.subjectId, c.mode, c.assignee?.name, time, ended, !!c.handoffOutsideHours, !!c.handoffContact, from, c.channel?.provider ?? null]);
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      open.replaceChildren(
        h(
          "span",
          { class: "ib-line1" },
          h("span", { class: "ib-title", dir: "auto", text: maskedText(c.title) || tx("(untitled)") }),
          h("span", { class: `ib-time${age !== null && age > staleMs ? " late" : ""}`, title: since ? tx("Waiting since {0}", fmtDate(since)) : [fmtDate(c.updatedAt), waitedText(c)].filter(Boolean).join(" · "), text: time }),
        ),
        h("span", { class: "ib-line2", dir: "auto", title: c.subjectId, text: c.handoffReason ? maskedText(c.handoffReason) : subjectText(c) }),
        h(
          "span",
          { class: "ib-line3" },
          siteDot(c.widgetId),
          // The site stays readable; the assistant's name gives way first.
          h(
            "span",
            { class: "ib-from", title: from },
            h("span", { class: "ib-from-site", dir: "auto", text: src.siteName.get(c.widgetId) ?? "" }),
            src.assistantName.get(c.assistantId) ? h("span", { class: "ib-from-asst", dir: "auto", text: `\u00a0· ${src.assistantName.get(c.assistantId)}` }) : null,
          ),
          // Who handles it; not in Mine, where it is always you.
          c.mode === "human" && view.id !== "mine" ? h("span", { class: "badge ok", text: c.assignee?.name ?? tx("person") }) : null,
          ended ? h("span", { class: endedBadge(c), text: ended }) : null,
          // How long the visitor waited, on a request that ended without a person (1.0.47).
          ended && waitedText(c) ? h("span", { class: "ib-waited", text: waitedText(c) }) : null,
          // The visitor left an e-mail or a phone (1.0.49): the team gets back to them. The most useful badge, shown first.
          c.handoffContact ? h("span", { class: "badge warn", text: c.channel && !c.handoffContact.email && !c.handoffContact.phone ? tx("Request left") : tx("Contact left") }) : null,
          c.handoffOutsideHours ? h("span", { class: "badge", text: tx("Left outside hours") }) : null,
          // A person on a channel (1.0.52), when the line above shows their request instead: replies go to them there.
          c.channel && c.handoffReason ? h("span", { class: "badge", text: channelName(c.channel.provider) }) : null,
        ),
      );
    }
    return el;
  };
  const drawList = () => {
    const focused = [...nodes].find(([, el]) => el.contains(document.activeElement))?.[0];
    const wanted = items.map(itemOf);
    for (const [id, el] of nodes) {
      if (!items.some((c) => c.id === id)) {
        el.remove();
        nodes.delete(id);
        selected.delete(id);
      }
    }
    let at = list.firstChild;
    for (const el of wanted) {
      if (el === at) at = at.nextSibling;
      else list.insertBefore(el, at);
    }
    if (items.length) empty.remove();
    else list.append(empty);
    // A list only with items in it (an empty "list" role is an error for screen readers).
    if (items.length) list.setAttribute("role", "list");
    else list.removeAttribute("role");
    more.hidden = !cursor;
    drawBulk();
    if (focused && nodes.has(focused) && !nodes.get(focused).contains(document.activeElement)) nodes.get(focused).querySelector(".ib-open")?.focus({ preventScroll: true });
  };
  more.onclick = safely(async () => {
    const page = await fetchPage(cursor);
    const known = new Set(items.map((c) => c.id));
    items = [...items, ...page.items.filter((c) => !known.has(c.id))];
    cursor = page.nextCursor;
    drawList();
  });
  drawList();

  // Search and filters: the search always there, the rest behind «Filters».
  const search = h("input", { type: "search", class: "ib-search", value: q, placeholder: tx("Search requests"), "aria-label": tx("Search requests") });
  let typing;
  search.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(() => go({ q: search.value.trim(), c: null }), 400);
  });
  search.addEventListener("keydown", (e) => e.key === "Enter" && (clearTimeout(typing), go({ q: search.value.trim(), c: null })));
  const saveName = h("input", { placeholder: tx("Name of the view"), maxlength: 40, "aria-label": tx("Name of the view") });
  const saveView = h(
    "form",
    { class: "row", hidden: true, onsubmit: (e) => {
      e.preventDefault();
      const name = saveName.value.trim();
      if (!name) return saveName.focus();
      storeViews([...savedViews().filter((v) => v.name !== name), { name, tab: view.id, site, assistant, q }]);
      announce(tx("View saved."));
      route();
    } },
    saveName,
    h("button", { class: "btn primary", type: "submit", text: tx("Save") }),
  );
  const filters = h(
    "div",
    { class: "ib-filters", hidden: !(site || assistant) },
    ...sourceSelects(src, { site, assistant }, (change) => go({ ...change, c: null })),
    filtered ? h("button", { class: "btn ghost", type: "button", text: tx("Save as a view"), onclick: () => ((saveView.hidden = false), saveName.focus()) }) : null,
    filtered ? h("button", { class: "btn ghost", type: "button", text: tx("Clear filters"), onclick: () => go({ site: "", assistant: "", q: "", c: null }) }) : null,
    saveView,
  );
  const filterCount = [site, assistant].filter(Boolean).length;
  const filtersButton =
    widgets.length > 1 || assistants.length > 1
      ? h("button", {
          class: `btn ghost ib-filters-btn${filterCount ? " on" : ""}`,
          type: "button",
          "aria-expanded": String(!filters.hidden),
          text: filterCount ? tx("Filters ({0})", fmtNumber(filterCount)) : tx("Filters"),
          onclick: (e) => {
            filters.hidden = !filters.hidden;
            e.currentTarget.setAttribute("aria-expanded", String(!filters.hidden));
          },
        })
      : null;
  const n = countOf(view);
  const listPane = h(
    "section",
    { class: "ib-listpane", "aria-label": view.heading ?? view.label },
    h(
      "div",
      { class: "ib-listhead" },
      h("div", { class: "ib-listtitle" }, h("h2", { text: view.heading ?? view.label }), n !== null && n !== undefined ? h("span", { class: "muted", text: fmtNumber(n) }) : null, filtersButton),
      search,
      filters,
      ...present(outsideHoursBanner(hoursView)),
      bulkBar,
    ),
    list,
    more,
  );

  // ------------------------------------------------------------ conversation (right)
  const pane = h("section", { class: "ib-pane", "aria-label": tx("Conversation") });
  main.closest(".page")?.classList.add("ib-page");
  main.append(h("div", { class: `ib${openId ? " has-open" : ""}` }, rail, listPane, pane));

  let conv = null;
  if (!openId) {
    pane.append(
      h(
        "div",
        { class: "ib-none" },
        h("p", { text: items.length ? tx("Choose a request on the left.") : tx("No request to handle here.") }),
      ),
    );
  } else {
    conv = await api("GET", `/conversations/${encodeURIComponent(openId)}`).catch((err) => {
      if (err?.status !== 404) throw err;
      return null;
    });
    // Not one this person can open (another site's, or deleted): said where it would be, with the list kept.
    if (conv) await conversationPane(pane, openId, conv, canReply, { src, siteName, back: () => go({ c: null }), follow: (next) => go({ tab: next ?? view.id }) });
    else
      pane.append(
        h(
          "div",
          { class: "ib-none", role: "status" },
          h("p", { text: tx("This conversation is not here: it may be on a site you do not work on, or it was deleted.") }),
          h("p", {}, h("a", { class: "btn", href: "#", onclick: (e) => (e.preventDefault(), go({ c: null })), text: tx("Back to the requests") })),
        ),
      );
  }

  // Refresh the queue and the counts while the page is open, without redrawing what someone is using.
  const stateOf = (c) => JSON.stringify([c.mode ?? null, c.assignee?.id ?? null, c.assignee?.name ?? null, c.handoffRequestedAt ?? null, c.handoffResolvedAt ?? null, c.handoffReleasedAt ?? null, c.handoffEnded ?? null]);
  let stale = null;
  const tick = async () => {
    if (!list.isConnected) return;
    try {
      const pages = Math.max(1, Math.ceil(items.length / PAGE));
      const fresh = [];
      let next = null;
      for (let i = 0; i < pages; i++) {
        const page = await fetchPage(next);
        fresh.push(...page.items);
        next = page.nextCursor;
        if (!next) break;
      }
      if (!list.isConnected) return;
      const known = new Set(items.map((c) => c.id));
      const added = fresh.filter((c) => !known.has(c.id)).length;
      items = fresh;
      cursor = next;
      drawList();
      // The counts beside the views, in place.
      const now = await api("GET", `/conversations/counts${filterQuery() ? `?${filterQuery()}` : ""}`).catch(() => null);
      if (now && rail.isConnected) {
        for (const v of views) {
          const link = rail.querySelector(`[data-view="${v.id}"]`);
          if (link) link.replaceWith(viewLink(v, now));
        }
      }
      if (added) announce(plural(added, tx("{0} new conversation in this list.", fmtNumber(added)), tx("{0} new conversations in this list.", fmtNumber(added))));
      if (conv && !stale) {
        const latest = await api("GET", `/conversations/${encodeURIComponent(openId)}`);
        if (stateOf(latest) !== stateOf(conv)) {
          const active = document.activeElement;
          if (!active || active === document.body || active === main || !main.contains(active)) return route();
          // Ended without a person (1.0.47): a reply still reaches the visitor while their chat is open.
          const ended = latest.handoffEnded !== conv.handoffEnded && endedText(latest);
          const said = ended ? tx("The request ended meanwhile without a person. A reply still reaches the visitor while their chat is open.") : tx("This conversation changed meanwhile: someone took it over, handed it back or resolved it.");
          stale = h("div", { class: "notice warn row", role: "status" }, h("span", { text: said }), h("button", { class: "btn", type: "button", text: tx("Show the latest"), onclick: () => route() }));
          pane.prepend(stale);
        }
      }
    } catch {
      // Tried again at the next refresh.
    }
    refreshLater(tick, 8000);
  };
  refreshLater(tick, 8000);
}

/** A day line between messages of different days; times alone otherwise. */
const dayOf = (iso) => new Date(iso).toDateString();
const timeOf = (iso) => new Date(iso).toLocaleTimeString(document.documentElement.lang || undefined, { hour: "2-digit", minute: "2-digit" });
const dateOf = (iso) => new Date(iso).toLocaleDateString(document.documentElement.lang || undefined, { weekday: "short", day: "numeric", month: "short" });

async function conversationPane(pane, id, conv, canReply, ctx) {
  const thread = h("div", { class: "ib-thread", "aria-live": "off" });
  const state = conv;
  let lastCount = -1;
  // A channel conversation (1.0.52): the person's address, the provider's reply window (WhatsApp: 24 hours after
  // their last message) and what became of each text sent, so a reply's fate shows before and after it is written.
  const provider = state?.channel?.provider ?? null;
  let chan = null;
  // The channel state is read again until then (a reply's text is queued just after it), and while texts are kept or being sent.
  let chanUntil = 0;
  const chanHead = h("div", { class: "small chan-head", dir: "auto" });
  const windowNote = h("div", { "aria-live": "polite" });
  const sendHint = h("span", { class: "ib-hint" });
  // Each reply's delivery line, by message id, filled from the channel state.
  const slots = new Map();
  const hintText = () => {
    // A closed reply window is said once, in the box above the reply field.
    if (provider && chan?.window && !windowOpen(chan.window)) return tx("Ctrl+Enter to send");
    if (provider) return tx("Ctrl+Enter to send. The person gets your reply on {0}.", channelName(provider));
    // A visitor who no longer waits (the request ended) follows the conversation only while their chat is open.
    return conv.handoffEnded ? tx("The visitor sees it only if their chat is still open.") : tx("Ctrl+Enter to send");
  };
  const withdraw = (o) =>
    h("button", {
      class: "btn",
      type: "button",
      text: tx("Withdraw reply"),
      onclick: (e) =>
        busy(e.currentTarget, async () => {
          if (!(await confirmAction(tx("Withdraw this reply? It is not sent, even if the person writes again."), tx("Withdraw reply"), { danger: false }))) return;
          try {
            await api("POST", `/conversations/${id}/channel/outgoing/${o.id}/cancel`);
          } catch (err) {
            // Sent or expired meanwhile: the line below shows which.
            if (err.code !== "conflict") showError(errorText(err));
          }
          await loadChannel();
        }),
    });
  /** One reply's delivery, from the texts that carry it (a long reply goes in several). Nothing once all are sent. */
  const delivery = (items) => {
    const of = (st) => items.filter((o) => o.state === st);
    const failed = of("failed");
    if (failed.length) return h("div", { class: "delivery bad", role: "status", text: failedText(failed[0]) });
    const kept = of("kept");
    if (kept.length) {
      const until = kept.map((o) => o.expiresAt).filter(Boolean).sort()[0];
      return h(
        "div",
        { class: "delivery warn", role: "status" },
        h("span", { text: until ? tx("Not delivered: the reply window had closed. It is sent if the person writes again by {0}.", fmtDate(until)) : tx("Not delivered: the reply window had closed. It is sent if the person writes again.") }),
        canReply ? kept.map(withdraw).slice(0, 1) : null,
      );
    }
    if (of("waiting").length) return h("div", { class: "delivery muted", text: tx("Sending…") });
    if (of("cancelled").length === items.length) return h("div", { class: "delivery muted", text: tx("Withdrawn: not sent.") });
    return null;
  };
  const drawChannel = () => {
    if (!chan) return;
    const t = chan.thread;
    // Replies (the team's or the assistant's), not texts: a long reply goes in several, and the server's own lines are not counted.
    const kept = new Set(chan.items.filter((o) => o.state === "kept" && o.messageId).map((o) => o.messageId)).size;
    chanHead.replaceChildren(
      ...present(
        h("div", { class: "muted", text: [channelName(t.provider), addressText(t.provider, t.address), t.displayName].filter(Boolean).join(" · ") }),
        kept ? h("div", { class: "warn", text: plural(kept, tx("{0} reply waits for the person to write again.", fmtNumber(kept)), tx("{0} replies wait for the person to write again.", fmtNumber(kept))) }) : null,
        chan.failed ? h("div", { class: "bad", text: tx("Texts not delivered: {0}", fmtNumber(chan.failed)) }) : null,
      ),
    );
    const w = chan.window;
    const name = channelName(t.provider);
    windowNote.replaceChildren(
      ...present(
        w && !windowOpen(w)
          ? h("div", {
              class: "notice warn",
              role: "status",
              text: w.closesAt
                ? tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message ({2}). Your reply is kept and sent if they write again.", name, fmtNumber(w.hours), fmtDate(Date.parse(w.closesAt) - w.hours * 3_600_000))
                : tx("Not delivered if you reply now: {0} takes replies only within {1} hours of the person's last message. Your reply is kept and sent if they write.", name, fmtNumber(w.hours)),
            })
          : null,
        w && windowOpen(w) ? h("p", { class: "small muted", style: "margin:0 0 6px", text: tx("Replies reach the person on {0} until {1}, {2} hours after their last message.", name, fmtDate(w.closesAt), fmtNumber(w.hours)) }) : null,
      ),
    );
    sendHint.textContent = hintText();
    const byMessage = new Map();
    for (const o of chan.items) if (o.messageId) byMessage.set(o.messageId, [...(byMessage.get(o.messageId) ?? []), o]);
    // A delivery line under the last reply keeps the thread scrolled to its end, when it was there.
    const atEnd = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    for (const [mid, slot] of slots) slot.replaceChildren(...present(byMessage.has(mid) ? delivery(byMessage.get(mid)) : null));
    if (atEnd) thread.scrollTop = thread.scrollHeight;
  };
  const loadChannel = async () => {
    try {
      let page = await api("GET", `/conversations/${id}/channel?limit=200`);
      const items = [...page.items];
      // Oldest first: a long conversation's newest texts are on the later pages.
      for (let i = 0; page.nextCursor && i < 9; i++) {
        page = await api("GET", `/conversations/${id}/channel?limit=200&cursor=${page.nextCursor}`);
        items.push(...page.items);
      }
      if (!pane.isConnected) return;
      chan = { ...page, items };
    } catch {
      // Read again at the next refresh; the pane works without it.
    }
    drawChannel();
  };
  const draw = async () => {
    const msgs = await api("GET", `/conversations/${id}/messages?limit=200`);
    const changed = msgs.items.length !== lastCount;
    if (changed) {
      lastCount = msgs.items.length;
      const traces = await runTraces(id);
      slots.clear();
      let day = null;
      const out = [];
      msgs.items.forEach((m, i) => {
        if (dayOf(m.createdAt) !== day) {
          day = dayOf(m.createdAt);
          out.push(h("div", { class: "ib-day", text: dateOf(m.createdAt) }));
        }
        const kind = m.role === "user" ? "visitor" : m.author ? "person" : "ai";
        const slot = provider && m.role !== "user" ? h("div", { class: "ib-slot" }) : null;
        if (slot) slots.set(m.id, slot);
        out.push(
          h(
            "div",
            { class: `ib-msg ${kind}` },
            h(
              "div",
              { class: "ib-msg-who" },
              h("span", { text: m.role === "user" ? tx("Visitor") : m.author ? m.author.name : tx("Assistant") }),
              h("time", { datetime: m.createdAt, title: fmtDate(m.createdAt), text: timeOf(m.createdAt) }),
              traceButton(traces.get(m.id)),
              correctButton(msgs.items, i, state?.assistantId, traces.get(m.id)),
            ),
            h("div", { class: "ib-msg-body" }, messageBody(m, traces.get(m.id)), attachmentThumbs(id, m)),
            slot,
          ),
        );
      });
      thread.replaceChildren(...out);
      thread.scrollTop = thread.scrollHeight;
      chanUntil = Date.now() + 15_000;
    }
    if (!provider) return;
    if (changed || !chan || chan.kept || chan.waiting || Date.now() < chanUntil) await loadChannel();
    // The window closes with time alone.
    else drawChannel();
  };
  const act = async (fn, nextTab) => {
    try {
      // False: the person chose not to go on.
      if ((await fn()) === false) return;
      checkWaitingNow();
      ctx.follow(nextTab);
      route();
    } catch (err) {
      showError(errorText(err));
    }
  };
  const human = state?.mode === "human";
  /**
   * Someone else is handling it (409 `already_handled`, with their name): asks before taking it from
   * them. True when taken over with `force`, false when the person chose not to; other errors are thrown.
   */
  const takeFromOther = async (err) => {
    const reason = err.details?.reason;
    if (err.status !== 409 || (reason && reason !== "already_handled")) throw err;
    let who = typeof err.details?.assignee === "string" ? err.details.assignee : null;
    // Older servers give no reason: read who has it.
    if (!who && !reason) who = (await api("GET", `/conversations/${id}`)).assignee?.name ?? null;
    if (!(await confirmAction(tx("{0} is already handling this conversation. Take it over anyway?", who || tx("Someone else")), tx("Take over anyway"), { danger: false }))) return false;
    await api("POST", `/conversations/${id}/assign`, { force: true });
    return true;
  };
  const takeOver = async () => {
    try {
      await api("POST", `/conversations/${id}/assign`, {});
    } catch (err) {
      return takeFromOther(err);
    }
  };
  const from = fromText(ctx.src, state);
  const header = h(
    "div",
    { class: "ib-head" },
    h("a", { class: "btn ghost ib-back", href: "#", onclick: (e) => (e.preventDefault(), ctx.back()), text: `← ${tx("Requests")}` }),
    h(
      "div",
      { class: "ib-head-top" },
      h("h2", { dir: "auto", text: maskedText(state?.title) || tx("Conversation") }),
      canReply
      ? h(
          "div",
          { class: "ib-actions" },
          // Who the visitor will meet, before taking over: the name of My account, where it can be changed.
          human || me?.type !== "user"
            ? null
            : h(
                "span",
                { class: "ib-as" },
                visitorName() ? tx("Visitors see you as {0}", visitorName()) : tx("Visitors see the team's name"),
                " · ",
                h("a", { href: "#/account", text: visitorName() ? tx("Change") : tx("Set your name") }),
              ),
          human ? null : h("button", { class: "btn primary", type: "button", text: tx("Take over"), onclick: (e) => busy(e.currentTarget, () => act(takeOver, "mine")) }),
          human
            ? h("button", {
                class: "btn",
                type: "button",
                text: tx("Hand back to assistant"),
                title: tx("The assistant answers the visitor again and the request goes back to Waiting, for a colleague to pick up."),
                onclick: (e) => busy(e.currentTarget, () => act(() => api("POST", `/conversations/${id}/release`, { resolve: false }), "waiting")),
              })
            : null,
          state?.handoffResolvedAt && !human
            ? null
            : h("button", { class: "btn", type: "button", text: tx("Resolve"), title: tx("The request is closed."), onclick: (e) => busy(e.currentTarget, () => act(() => api("POST", `/conversations/${id}/release`, { resolve: true }), "resolved")) }),
        )
      : null,
    ),
    // Where it comes from and who asks, on one line; then why and for how long (1.0.47), on one more.
    h("div", { class: "ib-head-meta", dir: "auto", title: [from, state?.subjectId].filter(Boolean).join(" · ") }, siteDot(state.widgetId), h("span", { text: [from, subjectText(state)].filter(Boolean).join(" · ") })),
    state?.handoffReason || waitState(state)
      ? h("div", { class: "ib-head-meta", dir: "auto" }, h("span", { text: [state.handoffReason ? maskedText(state.handoffReason) : null, waitState(state)].filter(Boolean).join(" · ") }))
      : null,
    state?.handoffContact ? contactLine(state.handoffContact, state.channel) : null,
    provider ? chanHead : null,
    // Who may not reply still sees whether a reply would reach the person.
    provider && !canReply ? windowNote : null,
  );
  const input = h("textarea", { class: "ib-input", placeholder: !human ? tx("Replying takes the conversation over from the assistant…") : provider ? tx("Reply to the person on {0}…  Type / for quick replies", channelName(provider)) : tx("Reply to the visitor…  Type / for quick replies"), rows: 3, "aria-label": tx("Reply") });
  const draftNote = h("div", { class: "ib-note", "aria-live": "polite" });
  // Bumped on every edit and send, so a draft that arrives after the person changed the reply is dropped.
  let revision = 0;
  input.addEventListener("input", () => revision++);
  // Parts in square brackets of the last draft ("[check: …]", "[email]"): asked about if still there when sending.
  let toFill = [];
  // The AI writes a reply into the box, as the person; the person reads, edits and sends it. Nothing is sent here.
  const draftButton = h("button", {
    class: "btn ghost ib-tool",
    type: "button",
    "aria-label": tx("Draft with AI"),
    onclick: async () => {
      if (input.value.trim() && !(await confirmAction(tx("Replace what you have written with a draft?"), tx("Replace"), { danger: false }))) return;
      draftButton.disabled = true;
      draftNote.replaceChildren(tx("Writing a draft…"));
      const at = revision;
      try {
        const draft = (followUp) => api("POST", `/conversations/${id}/draft${followUp ? "?followUp=true" : ""}`);
        let r;
        try {
          r = await draft(false);
        } catch (err) {
          // The team wrote last: a follow-up (say, after "let me check") only if the person wants one.
          if (err.code !== "conflict" || err.details?.reason !== "no_new_visitor_message") throw err;
          if (!(await confirmAction(tx("The visitor has not written since the team's last reply. Draft a follow-up message anyway?"), tx("Draft a follow-up"), { danger: false }))) {
            return draftNote.replaceChildren();
          }
          r = await draft(true);
        }
        if (!input.isConnected) return;
        if (revision !== at) return draftNote.replaceChildren(tx("The draft was not used: the reply changed while it was being written."));
        toFill = r.toFill ?? [];
        input.value = r.draft;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.rows = Math.min(14, Math.max(3, r.draft.split("\n").length + 1));
        input.focus();
        draftNote.replaceChildren(
          toFill.length ? tx("Draft: fill in the parts in square brackets before sending.") : tx("Draft: read it and change what you want before sending."),
          // Sentences left out for speaking as the assistant or about the search: said, so nothing needed goes unseen.
          ...(r.removed
            ? [" ", plural(r.removed, tx("One sentence that spoke as the assistant or about the search was left out: check nothing is missing."), tx("{0} sentences that spoke as the assistant or about the search were left out: check nothing is missing.", fmtNumber(r.removed)))]
            : []),
          ...(r.sources.length
            ? [" ", tx("From:"), " ", ...r.sources.slice(0, 3).flatMap((x, i) => [i ? ", " : "", x.url ? h("a", { href: x.url, target: "_blank", rel: "noopener", text: x.title }) : x.title])]
            : []),
        );
      } catch (err) {
        draftNote.replaceChildren(notice((err.code === "conflict" && DRAFT_PROBLEMS()[err.details?.reason]) || errorText(err), true));
      } finally {
        draftButton.disabled = false;
      }
    },
  }, icon("assistants"), h("span", { class: "ib-tool-text", text: tx("Draft with AI") }));
  const replies = canReply
    ? quickReplies(input, {
        operator: () => visitorName(),
      })
    : null;
  const form = canReply
    ? h(
        "form",
        {
          class: "ib-composer",
          onsubmit: (e) => busySubmit(e, async () => {
            const content = input.value.trim();
            if (!content) return;
            // Draft parts not filled in yet: say so and select the first one, unless the person sends anyway.
            const left = toFill.filter((s) => content.includes(s));
            const unfilled = (n) =>
              plural(n, tx("{0} part of the draft in square brackets is still to fill in: {1}. Send anyway?", fmtNumber(n), left[0]),
                tx("{0} parts of the draft in square brackets are still to fill in, such as {1}. Send anyway?", fmtNumber(n), left[0]));
            if (left.length && !(await confirmAction(unfilled(left.length), tx("Send anyway"), { danger: false }))) {
              const at = input.value.indexOf(left[0]);
              input.focus();
              if (at >= 0) input.setSelectionRange(at, at + left[0].length);
              return;
            }
            // Emptied while sending, so a refresh meanwhile cannot carry the sent text into a new composer.
            input.value = "";
            // Also counts as an edit (a draft still being written is dropped) and clears the unsaved mark.
            input.dispatchEvent(new Event("input", { bubbles: true }));
            draftNote.replaceChildren();
            const routeAtSend = pane.closest(".page")?.dataset.route;
            try {
              try {
                await api("POST", `/conversations/${id}/reply`, { content });
              } catch (err) {
                // Someone else is handling it: take it over if the person agrees, then send.
                if (err.status !== 409) throw err;
                if (!(await takeFromOther(err))) throw Object.assign(new Error(""), { declined: true });
                await api("POST", `/conversations/${id}/reply`, { content });
                checkWaitingNow();
                ctx.follow("mine");
                return route();
              }
              if (!human) {
                checkWaitingNow();
                ctx.follow("mine");
                return route();
              }
              await draw();
            } catch (err) {
              // Give the text back to this conversation's composer, or the one that replaced it during a
              // refresh of the same route; if that conversation is no longer open, show it in the message.
              const composer = input.isConnected
                ? input
                : routeAtSend && document.querySelector(`main > .page[data-route="${CSS.escape(routeAtSend)}"] .ib-pane textarea`);
              if (composer) {
                composer.value = composer.value ? `${content}\n${composer.value}` : content;
                // Counts as an edit, so a draft still being written does not replace the restored text.
                composer.dispatchEvent(new Event("input", { bubbles: true }));
              }
              // Not sent because the person chose not to take it over: the text is back, nothing to explain.
              if (err.declined && composer) return;
              showError(err.declined ? `${tx("Not sent:")}\n${content}` : composer ? errorText(err) : `${errorText(err)}\n\n${tx("Not sent:")}\n${content}`);
            }
          }),
        },
        // Before writing: whether the channel still takes a reply.
        provider ? windowNote : null,
        input,
        replies?.picker,
        draftNote,
        h(
          "div",
          { class: "ib-tools" },
          replies?.button,
          draftButton,
          sendHint,
          h("button", { class: "btn primary", type: "submit", text: tx("Send") }),
        ),
      )
    : null;
  if (form) {
    // Leaving with text in the reply box (another request, the menu, Back) asks first.
    const saved = guardUnsaved(form);
    const sync = () => (input.value.trim() ? (form.dataset.dirty = "1") : saved());
    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
  }
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form?.requestSubmit();
  });
  sendHint.textContent = hintText();
  pane.append(...present(header, thread, form));
  await draw();
  // Live updates of the open conversation.
  const timer = setInterval(() => (pane.isConnected ? draw().catch(() => {}) : clearInterval(timer)), 2500);
}

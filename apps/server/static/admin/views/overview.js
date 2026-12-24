import { registering } from "../lib/alerts.js";
import { allowed, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { api, busy, downloadFile, errorNotice, fmtBytes, fmtDuration, fmtNumber, h, hashParam, headRow, opener, periodPick, present, rowAction, showError, srOnly, technicalDetails, typeName, viewerZone, helpLine } from "../lib/ui.js";
import { csvSeparator } from "./answers.js";
import { besideTitle, filterField } from "../lib/filters.js";
import { keepCurrent, livePart } from "../lib/live.js";
import { pausedUntil } from "../lib/pause.js";
import { route } from "../lib/nav.js";
import { withZone } from "../lib/zone.js";
import { channelOffText, fmtDay, pauseText, sentences } from "../lib/readiness.js";
import { aliasName } from "./models.js";
import { quickStart } from "./quickstart.js";
import { firstRunCard } from "./installationSettings.js";
import { listWords, partialRead } from "./knowledge.js";
import { updateCard } from "../lib/updates.js";
import { fewRatings, helpfulShare } from "../lib/words.js";
import { connectProblem } from "./mcp.js";

/** How often the whole page is drawn again while it stays open. */
const WHOLE_EVERY = 10 * 60_000;

export async function overview(main) {
  const days = [7, 30, 90].includes(Number(hashParam("days"))) ? Number(hashParam("days")) : 7;
  // The zone the page counts days in (the last one loaded): the export uses it too.
  let shownZone = "UTC";
  // What the page shows is asked for from here on.
  const from = Date.now();
  const load = (tz) => {
    shownZone = tz;
    return Promise.all([
      api("GET", `/overview?days=${days}&tz=${encodeURIComponent(tz)}`),
      api("GET", `/usage?days=${days}`),
      api("GET", "/models"),
      // Older servers have no capacity report (404): the page works without it. Other errors are shown.
      api("GET", `/capacity?days=${days}&tz=${encodeURIComponent(tz)}`).catch((err) => (err.status === 404 ? null : { error: err })),
    ]);
  };
  // Whether anybody gets alerts waits for this computer, while it registers for them with a new sign-in; the page does not.
  const joining = registering();
  const [ov, usage, models, cap] = await withZone(load);
  const exportFrom = { from: ov.current.from, tz: shownZone };
  // A new installation asks its language and the organization's name first, once.
  const first = await firstRunCard();
  const setup = allowed("config:read") ? await setupCard(models).catch(() => null) : null;
  // A newer version of the product (owners and admins; nothing when there is none or it cannot be read).
  const update = await updateCard().catch(() => null);
  // Widgets with a blocking readiness item open, and MCP servers in use with new or changed tools that wait for a person
  // (none listed when they cannot be read), asked for together.
  const [notReady, servers] = allowed("config:read")
    ? await Promise.all([
        api("GET", `/readiness?tz=${encodeURIComponent(viewerZone())}`).then((r) => r.items.filter((w) => !w.ready), () => []),
        api("GET", "/mcp-servers").catch(() => []),
      ])
    : [[], []];
  const toApprove = servers.filter((x) => x.enabled && x.pendingTools > 0);
  const rate = (n, d) => (d ? n / d : null);
  const pct = (r) => (r === null ? "—" : new Intl.NumberFormat(LANG, { style: "percent", maximumFractionDigits: 0 }).format(r));
  /** Change against the previous period: relative for counts, in points for rates. `better` is +1, -1 or 0 (neutral). */
  const delta = (now, before, { points = false, better = 0 } = {}) => {
    // Nothing to compare with: no line (the same words in every tile said nothing).
    if (now === null || before === null) return null;
    let d;
    let label;
    if (points) {
      d = Math.round((now - before) * 100);
      const sign = `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}`;
      label = plural(Math.abs(d), tx("{0} pt", sign), tx("{0} pts", sign));
    } else if (before === 0) {
      if (now === 0) return h("div", { class: "delta muted", text: tx("same as the previous {0} days", days) });
      return h("div", { class: "delta muted", text: tx("none in the previous {0} days", days) });
    } else {
      d = Math.round(((now - before) / before) * 100);
      label = `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}%`;
    }
    const tone = !d || !better ? "" : d * better > 0 ? " up" : " down";
    return h("div", { class: `delta${tone}` }, h("span", { class: "arrow", "aria-hidden": "true", text: d > 0 ? "▲" : d < 0 ? "▼" : "●" }), " ", tx("{0} vs previous {1} days", label, days));
  };
  // Out of a few ratings, now or then: no better and no worse, and it says why.
  const ratingsDelta = (cur, prev) =>
    [cur, prev].some(fewRatings) ? h("div", { class: "delta muted", text: tx("too few ratings to compare") }) : delta(helpfulShare(cur), helpfulShare(prev), { points: true, better: 1 });
  const kpi = (title, value, detail, change, href) =>
    h(
      href ? "a" : "div",
      { class: "card stat kpi", href },
      h("div", { class: "k", text: title }),
      h("div", { class: "v", text: String(value) }),
      h("div", { class: "small muted", text: detail }),
      change,
    );
  const can = (perm) => allowed(perm);
  let shown = ov.attention;
  let unheard = !!shown.nobodyAlerted && !joining;
  const attention = () => attentionCard({ ...shown, nobodyAlerted: unheard }, days, notReady, toApprove);
  const needs = livePart(attention());
  const readFigures = (background = null) => api("GET", `/overview?days=${days}&tz=${encodeURIComponent(shownZone)}`, undefined, { background });
  /** Read again once this computer is registered, or could not be; and again while it still tries. */
  const readAlerted = async () => {
    const still = registering();
    const now = await readFigures().catch(() => null);
    if (!now || !needs.el.isConnected) return;
    shown = now.attention;
    unheard = !!shown.nobodyAlerted;
    needs.put(attention());
    if (unheard) void still?.then(readAlerted);
  };
  if (ov.attention.nobodyAlerted) void joining?.then(readAlerted);
  const tilesOf = ({ current: cur, previous: prev }) => [
    kpi(tx("Conversations"), fmtNumber(cur.conversations), plural(cur.questions, tx("{0} question", fmtNumber(cur.questions)), tx("{0} questions", fmtNumber(cur.questions))), delta(cur.conversations, prev.conversations), can("conversations:read") ? "#/conversations" : null),
    kpi(
      tx("Resolved by the assistant"),
      pct(rate(cur.resolved, cur.engaged)),
      plural(cur.engaged, tx("{0} of 1 conversation with an answer", fmtNumber(cur.resolved)), tx("{0} of {1} conversations with an answer", fmtNumber(cur.resolved), fmtNumber(cur.engaged))),
      delta(rate(cur.resolved, cur.engaged), rate(prev.resolved, prev.engaged), { points: true, better: 1 }),
      `#/insights?days=${days}`,
    ),
    kpi(
      tx("Handed to a person"),
      fmtNumber(cur.handoffs),
      tx("{0} of conversations", pct(rate(cur.handoffs, cur.conversations))),
      delta(rate(cur.handoffs, cur.conversations), rate(prev.handoffs, prev.conversations), { points: true, better: -1 }),
      can("conversations:read") ? "#/inbox" : null,
    ),
    kpi(
      tx("Questions without an answer"),
      pct(rate(cur.unanswered, cur.questions)),
      plural(cur.questions, tx("{0} of 1 question without an answer", fmtNumber(cur.unanswered)), tx("{0} of {1} questions without an answer", fmtNumber(cur.unanswered), fmtNumber(cur.questions))),
      delta(rate(cur.unanswered, cur.questions), rate(prev.unanswered, prev.questions), { points: true, better: -1 }),
      `#/insights?days=${days}`,
    ),
    kpi(tx("Helpful ratings"), helpfulText(cur, pct), tx("Helpful: {0} · not helpful: {1}", fmtNumber(cur.feedbackUp), fmtNumber(cur.feedbackDown)), ratingsDelta(cur, prev), `#/insights?days=${days}`),
  ];
  const tiles = tilesOf(ov);
  const chart = livePart(dailyChart(ov.daily), { hold: true });
  const wholeExport = (props) => exportButton(tx("Download the figures of these {0} days as a spreadsheet (CSV), one row per day: conversations, questions, tokens and estimated cost.", days), () => ({ ...exportFrom, bucket: "day", by: "organisation" }), props);
  // On a phone at the end of the title's line, as an icon, as in Conversations: alone it took a row of its own.
  besideTitle(main, wholeExport({ glyph: "download" }));
  main.append(
    ...present(
      first,
      h(
        "div",
        { class: "row", style: "margin-bottom:12px" },
        periodPick(days, (d) => (location.hash = `#/overview?days=${d}`)).el,
        wholeExport({ cls: "beside-title" }),
      ),
      update,
      setup,
      figures(...tiles),
      h("div", { class: "split" }, chart.el, needs.el),
      cap?.error ? healthError(cap.error) : cap ? healthSection(cap, days) : null,
      usageDetails(usage, models, days, exportFrom),
    ),
  );
  // Its figures, the chart and what needs attention follow what happens (1.0.58), each in its place; the rest of the page
  // (health, usage, what is still to set up) is drawn again now and then, when nobody is at it.
  let drawn = from;
  const drawWhole = () => {
    // The menu's button one came by keeps the focus, and the page takes it from a phone's menu: nobody is at them, once that
    // menu is closed.
    const at = document.activeElement;
    const rests = at === document.body || at?.matches("main, .nav [aria-current=page]");
    const inUse = !rests || document.body.classList.contains("nav-open") || main.querySelector("details[open]") || getSelection()?.toString();
    // Not while the server refuses: the page stays as it is.
    if (inUse || pausedUntil() || Date.now() - drawn < WHOLE_EVERY) return;
    drawn = Date.now();
    void route();
  };
  const readAgain = async ({ current, signal }) => {
    const now = await readFigures({ signal });
    if (!current()) return false;
    tilesOf(now).forEach((next, i) => next.isEqualNode(tiles[i]) || tiles[i].replaceChildren(...next.childNodes));
    chart.put(dailyChart(now.daily));
    shown = now.attention;
    unheard = !!shown.nobodyAlerted && !registering();
    needs.put(attention());
  };
  keepCurrent(main, readAgain, { from, every: () => [60_000, 60_000], gap: 10_000, redraw: drawWhole });
  // A link from the new console's Getting started (#/overview?open=quick-setup) opens Quick setup at once, once, as
  // the assistants' links open an assistant.
  if (hashParam("open") === "quick-setup") {
    history.replaceState(null, "", days === 7 ? "#/overview" : `#/overview?days=${days}`);
    if (allowed("config:write")) opener((e, signal) => quickStart(signal))();
  }
}

/** The ratings as a figure, the same here and in Insights: a share (written by `pct`), "3 of 4" for a few, a dash for none. */
export function helpfulText(p, pct) {
  const share = helpfulShare(p);
  if (share !== null) return pct(share);
  const rated = p.feedbackUp + p.feedbackDown;
  return rated ? tx("{0} of {1}", fmtNumber(p.feedbackUp), fmtNumber(rated)) : "—";
}

/** Figures side by side, their numbers on one line whatever the length of their names (admin.css .figures). */
const figures = (...tiles) => h("div", { class: "figures" }, h("div", { class: "grid" }, ...tiles));

/** The usage export (GET /usage/export) as a CSV download, in the separator spreadsheets expect in the console's language; `glyph`: as an icon. */
function exportButton(title, query, { glyph = null, cls = "" } = {}) {
  const onclick = (e) =>
    busy(e.currentTarget, () => {
      const q = new URLSearchParams({ format: "csv", ...(csvSeparator() === ";" ? { separator: "semicolon" } : {}), ...query() });
      return downloadFile(`/usage/export?${q}`, "usage.csv").catch(showError);
    });
  return glyph ? rowAction(glyph, tx("Export"), { class: "ghost", onclick }) : h("button", { class: `btn ${cls}`.trim(), type: "button", text: tx("Export"), title, onclick });
}

/** Conversations per day; hover or focus a day for its resolved and handed-off counts. */
function dailyChart(daily) {
  const NS = "http://www.w3.org/2000/svg";
  const s = (tag, attrs = {}) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };
  const { step, most } = chartScale(Math.max(1, ...daily.map((d) => d.conversations)));
  const W = 600;
  const H = 140;
  const slot = W / daily.length;
  const bar = Math.max(2, Math.min(28, slot - 4));
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(LANG, { day: "numeric", month: "short" });
  const tip = h("div", { class: "chart-tip", hidden: true });
  const plot = h("div", { class: "chart-plot" });
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "chart", role: "group", "aria-label": tx("Conversations per day") });
  const marks = Array.from({ length: most / step + 1 }, (_, i) => i * step);
  for (const n of marks) svg.append(s("line", { x1: 0, x2: W, y1: H * (1 - n / most), y2: H * (1 - n / most), class: "axis", "vector-effect": "non-scaling-stroke" }));
  daily.forEach((d, i) => {
    const x = i * slot + (slot - bar) / 2;
    const hgt = (d.conversations / most) * H;
    const lines = [[tx("Conversations"), d.conversations], [tx("Resolved by the assistant"), d.resolved], [tx("Handed to a person"), d.handoffs]];
    const g = s("g", { class: "col", tabindex: 0, role: "img", "aria-label": `${day(d.date)}: ${lines.map(([k, v]) => `${k} ${v}`).join(", ")}` });
    g.append(s("rect", { x: i * slot, y: 0, width: slot, height: H, class: "hit" }));
    if (d.conversations) g.append(s("path", { d: roundedTop(x, H, bar, hgt, Math.min(4, bar / 2, hgt)), class: "bar" }));
    const show = () => {
      tip.replaceChildren(h("strong", { text: day(d.date) }), ...lines.map(([k, v]) => h("div", {}, `${k}: `, h("b", { text: String(v) }))));
      tip.hidden = false;
      const room = plot.clientWidth;
      const center = ((i + 0.5) / daily.length) * room;
      tip.style.left = `${Math.max(0, Math.min(room - tip.offsetWidth, center - tip.offsetWidth / 2))}px`;
    };
    g.addEventListener("mouseenter", show);
    g.addEventListener("focus", show);
    g.addEventListener("mouseleave", () => (tip.hidden = true));
    g.addEventListener("blur", () => (tip.hidden = true));
    svg.append(g);
  });
  plot.append(svg, tip);
  // Under the bars, each date below its own: every day of a week, about six over a longer period.
  const every = daily.length > 10 ? Math.ceil(daily.length / 6) : 1;
  const ticks = daily.map((d, i) => (i % every === Math.floor(every / 2) ? h("span", { style: `left:${((i + 0.5) / daily.length) * 100}%`, text: day(d.date) }) : null));
  // The scale and the dates are for the eye: each column says its day and its figures.
  const wrap = h(
    "div",
    { class: "chart-wrap" },
    h("div", { class: "chart-scale", "aria-hidden": "true" }, marks.map((n) => h("span", { text: fmtNumber(n) }))),
    plot,
    h("div", { class: "chart-ticks", "aria-hidden": "true" }, ticks),
  );
  const total = daily.reduce((n, d) => n + d.conversations, 0);
  return h("div", { class: "card" }, h("h2", { text: tx("Conversations per day") }), total ? wrap : h("p", { class: "muted", text: tx("No conversations in this period yet.") }));
}

/** The chart's scale: whole numbers in steps of 1, 2, 5, 10, 20… and at most four of them up to the highest day. */
export function chartScale(max) {
  let step = 1;
  for (let i = 0; max / step > 4; i++) step = [2, 5, 10][i % 3] * 10 ** Math.floor(i / 3);
  return { step, most: Math.ceil(max / step) * step };
}

/** A bar from the baseline up, rounded only at its data end. */
function roundedTop(x, base, w, hgt, r) {
  const y = base - hgt;
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`;
}

function attentionCard(a, days, notReady = [], toApprove = []) {
  const item = (n, text, href, detail) => h("li", {}, h("span", { class: "badge warn", text: String(n) }), " ", href ? h("a", { href, text }) : h("span", { text }), detail ? (typeof detail === "string" ? h("div", { class: "small muted clamp", text: detail }) : h("div", { class: "small muted" }, detail)) : null);
  const rows = [
    a.waitingHandoffs && allowed("conversations:read") ? item(a.waitingHandoffs, plural(a.waitingHandoffs, tx("visitor waiting for a person"), tx("visitors waiting for a person")), "#/inbox") : null,
    // The questions and answers themselves are in Insights only for roles that read conversations: others get the count.
    a.knowledgeGaps
      ? allowed("conversations:read")
        ? item(a.knowledgeGaps, plural(a.knowledgeGaps, tx("question without an answer: write the answer"), tx("questions without an answer: write the answers")), `#/insights?days=${days}`)
        : item(a.knowledgeGaps, plural(a.knowledgeGaps, tx("question without an answer"), tx("questions without an answer")))
      : null,
    a.downvoted
      ? allowed("conversations:read")
        ? item(a.downvoted, plural(a.downvoted, tx("answer rated not helpful: correct it"), tx("answers rated not helpful: correct them")), `#/insights?days=${days}`)
        : item(a.downvoted, plural(a.downvoted, tx("answer rated not helpful"), tx("answers rated not helpful")))
      : null,
    a.failedAnswers ? item(a.failedAnswers, plural(a.failedAnswers, tx("answer failed with an error"), tx("answers failed with an error")), allowed("conversations:read") ? "#/conversations" : null) : null,
    a.nobodyAlerted
      ? item("!", tx("With the console closed, nobody gets alerts of new requests"), "#/team", tx("Those who answer can turn them on from their device; or check the office e-mail in Operator hours."))
      : null,
    // In the person's words, as the pages they lead to and «Health and forecast» say it; the server's own text (English,
    // for whoever runs the server) is on those pages under «Technical details», never here.
    ...a.failedSources.map((x) => item("!", tx("Knowledge sync failed: {0}", x.name), "#/knowledge", tx("Open Knowledge and sync it again; if it fails again, check that the site or API is reachable."))),
    ...a.failedMcpServers.map((x) => item("!", tx("MCP server not reachable: {0}", x.name), "#/mcp", connectProblem({ lastError: x.error, lastErrorCode: x.code, lastErrorStatus: x.status }).why)),
    // New or changed tools are off until an Owner or Admin approves them as listed now.
    ...toApprove.map((x) =>
      item(
        x.pendingTools,
        plural(x.pendingTools, tx("tool to approve on the MCP server {0}", x.title), tx("tools to approve on the MCP server {0}", x.title)),
        `#/mcp?tools=${encodeURIComponent(x.id)}`,
        plural(x.pendingTools, tx("The assistant does not use it until an Owner or Admin approves it."), tx("The assistant does not use them until an Owner or Admin approves them.")),
      ),
    ),
    // A model that retires or a key that expires: connect the next one before the day.
    ...(a.expiringModels ?? []).map((x) =>
      item(
        "!",
        x.availability === "expired" ? tx("AI model past its end date: {0} ({1})", x.name, fmtDay(x.availableUntil)) : tx("AI model available until {1}: {0}", x.name, fmtDay(x.availableUntil)),
        "#/models",
        tx("Connect the next model before that date, then run the quality tests."),
      ),
    ),
    // Paused widgets answer nobody until someone resumes them. A channel (paused while it is off) is on its own page,
    // where its readiness check is in its form; older servers send no kind (a website widget).
    ...(a.pausedWidgets ?? []).map((x) =>
      x.kind === "channel"
        ? item("!", tx("Channel off: {0}", x.name), `#/channels?open=${encodeURIComponent(x.id)}`, channelOffText({ at: x.pausedAt, by: x.pausedBy, mode: x.mode }))
        : item("!", tx("Widget paused: {0}", x.name), `#/widgets?open=${encodeURIComponent(x.id)}`, pauseText({ at: x.pausedAt, by: x.pausedBy, mode: x.mode })),
    ),
    // One line for the websites not ready yet and one for the channels, their names under it (one per widget filled the
    // card). One opens its readiness check on its own page, several open the page.
    ...[
      [notReady.filter((w) => w.widgetKind !== "channel"), "#/widgets", tx("widget to finish before going live"), tx("widgets to finish before going live")],
      [notReady.filter((w) => w.widgetKind === "channel"), "#/channels", tx("channel to finish before going live"), tx("channels to finish before going live")],
    ].map(([list, page, one, many]) =>
      list.length
        ? item(list.length, plural(list.length, one, many), list.length === 1 ? `${page}?readiness=${encodeURIComponent(list[0].widgetId)}` : page, list.map((w) => w.widgetName).join(", "))
        : null,
    ),
  ].filter(Boolean);
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Needs attention") }),
    rows.length ? h("ul", { class: "attention" }, rows) : h("p", { class: "muted" }, h("span", { class: "badge ok", text: tx("all good") }), " ", tx("Nothing needs a person right now.")),
  );
}

// ------------------------------------------------------------------ health and forecast
// Plain-language alerts from the server (stable codes), then a few figures: who answered,
// backups, speed, daily budgets, storage and, when models have prices, an estimated cost.

const num = fmtNumber;
const seconds = fmtDuration;
const bytes = fmtBytes;
const share = (part, whole) => (whole ? new Intl.NumberFormat(LANG, { style: "percent", maximumFractionDigits: 0 }).format(part / whole) : "—");
/** A time later today. */
const clock = (iso) => new Date(iso).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
/** A time of day, with the day when it is not today. */
function when(iso) {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(LANG, today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "long", hour: "2-digit", minute: "2-digit" });
}
const money = (x) => Number(x).toLocaleString(LANG, { minimumFractionDigits: 2, maximumFractionDigits: x && Math.abs(x) < 0.01 ? 4 : 2 });

const KIND = { cloud: () => tx("Cloud model"), local: () => tx("Local model"), extractive: () => tx("Quotes only"), other: () => tx("No longer configured") };
const CAUSE = {
  key: () => tx("its API key was refused"),
  credit: () => tx("the account has no credit left"),
  rate_limit: () => tx("too many requests, or the quota is used up"),
  not_found: () => tx("the model was not found on the server"),
  timeout: () => tx("it did not answer in time"),
  server: () => tx("the provider's server returned errors"),
  other: () => tx("it could not be reached"),
};

/**
 * Stored secrets that cannot be read (saved with another SECRET_KEY), by what holds them: the alert's
 * title with their names, what to do (without its final stop), and the page where it is done (its view and permission).
 */
const UNREADABLE = {
  model_connection: (names) => [tx("AI models whose saved key cannot be read (they do not answer): {0}", names), tx("Open AI models and enter each key again"), ["models", tx("AI models"), "config:read"]],
  widget: (names) => [
    tx("Widgets whose identity secret cannot be read (signed-in users are refused, actions are not called): {0}", names),
    tx("Rotate the identity secret of each in Widgets and give the new one to your site"),
    ["widgets", tx("Widgets"), "config:read"],
  ],
  action: (names) => [tx("Actions whose saved headers cannot be read (their calls fail): {0}", names), tx("Open Actions and enter the headers of each again"), ["actions", tx("Actions"), "config:read"]],
  mcp_server: (names) => [tx("MCP servers whose saved headers cannot be read (their tools fail): {0}", names), tx("Open MCP servers and enter the headers of each again"), ["mcp", tx("MCP servers"), "config:read"]],
  source: (names) => [
    tx("Knowledge sources whose saved headers cannot be read (they are not updated): {0}", names),
    tx("Open Knowledge and enter the headers of each again"),
    ["knowledge", tx("Knowledge"), "config:read"],
  ],
  webhook: (names) => [
    tx("Webhooks whose signing secret cannot be read (nothing is delivered): {0}", names),
    tx("Rotate the signing secret of each in Webhooks and give the new one to the receiving side"),
    ["webhooks", tx("Webhooks"), "config:read"],
  ],
  channel_connection: (names) => [
    tx("Channels whose saved tokens cannot be read (they neither receive nor answer): {0}", names),
    tx("Open Messaging and enter the tokens of each again"),
    ["channels", tx("Messaging"), "config:read"],
  ],
  sso: () => [tx("The client secret of single sign-on cannot be read (nobody can sign in with it)"), tx("Enter the client secret again in Team and sign-in"), ["team", tx("Team and sign-in"), "security:manage"]],
  console_user: (names) => [
    tx("People whose authenticator app cannot be checked (they sign in with a recovery code): {0}", names),
    tx("Reset the two-step verification of each in Team and sign-in"),
    ["team", tx("Team and sign-in"), "security:manage"],
  ],
};

/** What an alert says: what happened, what it means, what to do, and where to do it. */
function alertText(a, days) {
  const p = a.params;
  switch (a.code) {
    case "model_fallbacks":
      return {
        title: tx("{0}% of answers needed a backup ({1} of {2})", p.percent, num(p.count), num(p.total)),
        meaning: p.deployment
          ? tx("The model \"{0}\" often failed ({1}), so another model or the quotes-only mode answered. The main model may have a problem with its key or its credit.", p.deployment, (CAUSE[p.cause] ?? CAUSE.other)())
          : tx("The main model often failed, so another model or the quotes-only mode answered. It may have a problem with its key or its credit."),
        action: tx("Open AI models and use Test on that model; check the key and the remaining credit with the provider."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "search_keyword_only":
      return {
        title: p.lastAt
          ? plural(p.failures, tx("Search by meaning failed once in the last hour, at {0}", clock(p.lastAt)), tx("Search by meaning failed {0} times in the last hour, the last at {1}", num(p.failures), clock(p.lastAt)))
          : plural(p.failures, tx("Search by meaning failed once in the last hour"), tx("Search by meaning failed {0} times in the last hour", num(p.failures))),
        meaning: tx("Answers found passages in your knowledge by key words only, so they may be less precise."),
        // The search (embeddings) model is set in the server's configuration, not on a console page: no link.
        action: a.target?.name
          ? tx("Ask whoever manages the server to check the search model \"{0}\" in the server's configuration: it may be stopped or unreachable.", a.target.name)
          : tx("Ask whoever manages the server to check the search model (embeddings) in the server's configuration: it may be stopped or unreachable."),
        link: null,
      };
    case "vector_index_invalid":
      return {
        title: tx("Search by meaning runs without its index"),
        meaning: tx("An earlier build of the index failed, so searching your knowledge is slower, more so as it grows."),
        technical: p.indexes || null,
        // Built again when the server starts; the server's log says why a build failed.
        action: tx("Ask whoever manages the server to restart it, which builds the index again; if this comes back, the server's log says why the build failed."),
        link: null,
      };
    case "failed_answers":
      return {
        title: tx("{0}% of answers failed ({1} of {2})", p.percent, num(p.count), num(p.total)),
        meaning:
          p.previousPercent === null
            ? tx("Visitors got an error message instead of an answer.")
            : tx("Visitors got an error message instead of an answer. In the previous {0} days: {1}%.", days, p.previousPercent),
        action: tx("Look at the failed answers in Conversations; if the share keeps growing, tell whoever runs the server."),
        link: allowed("conversations:read") ? ["#/conversations", tx("Conversations")] : null,
      };
    case "slow_first_token":
      return {
        title: tx("Answers are slow to start: the slowest ones wait {0} for the first words", seconds(p.p95Ms)),
        meaning: tx("This alert starts above {0}. Visitors may think the chat is stuck.", seconds(p.thresholdMs)),
        action: tx("The usual cause is a busy or small model: choose a faster model, or ask whoever runs the server to add capacity."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "ceiling_used_up":
      return {
        title: tx("Your organization used up today's token limit"),
        meaning: tx("Until {0} the answers of every site are quotes from your knowledge, not written answers.", when(p.resetsAt)),
        action: tx("Your provider sets this limit: ask for a higher one if this happens often."),
        link: null,
      };
    case "ceiling_runs_out_today":
      return {
        title: tx("At this pace, your organization reaches today's token limit at about {0}", clock(p.runsOutAt)),
        meaning: tx("{0} of {1} tokens used so far today. From then until {2}, answers are quotes only.", num(p.used), num(p.ceiling), when(p.resetsAt)),
        action: tx("Your provider sets this limit: ask for a higher one, or let your colleagues know that for the rest of the day answers will be quotes only."),
        link: null,
      };
    case "budget_used_up":
      return {
        title: tx("\"{0}\" used up today's token budget", p.widget),
        meaning: tx("Until {0} its answers are quotes from your knowledge, not written answers.", when(p.resetsAt)),
        action: tx("If this happens often, raise the widget's daily token budget."),
        link: allowed("config:read") ? ["#/widgets", tx("Widgets")] : null,
      };
    case "budget_runs_out_today":
      return {
        title: tx("At this pace, \"{0}\" runs out of today's token budget at about {1}", p.widget, clock(p.runsOutAt)),
        meaning: tx("{0} of {1} tokens used so far today. From then until {2}, answers are quotes only.", num(p.used), num(p.budget), when(p.resetsAt)),
        action: tx("Raise the daily budget, or let your colleagues know that for the rest of the day answers will be quotes only."),
        link: allowed("config:read") ? ["#/widgets", tx("Widgets")] : null,
      };
    case "budget_average_high":
      return {
        title: tx("\"{0}\" uses on average {1}% of its daily token budget", p.widget, p.percent),
        meaning: tx("Average of the last 7 days: {0} tokens a day out of {1}. On a busier day the budget may run out.", num(p.average), num(p.budget)),
        action: tx("Consider raising the daily budget."),
        link: allowed("config:read") ? ["#/widgets", tx("Widgets")] : null,
      };
    case "budget_trend":
      return {
        title:
          p.days === 1
            ? tx("\"{0}\" uses more tokens every day: at this pace the daily budget is reached from tomorrow", p.widget)
            : tx("\"{0}\" uses more tokens every day: at this pace the daily budget is reached in about {1} days", p.widget, p.days),
        meaning: tx("Average of the last 7 days: {0} tokens a day out of {1}.", num(p.average), num(p.budget)),
        action: tx("Plan a higher budget before then, or look at why questions are growing."),
        link: allowed("config:read") ? ["#/widgets", tx("Widgets")] : null,
      };
    case "storage_high":
      return {
        title: p.percent >= 100 ? tx("Attachment storage is full: visitors cannot attach files") : tx("Attachment storage is {0}% full", p.percent),
        meaning: tx("{0} used out of {1}.", bytes(p.used), bytes(p.cap)),
        action: tx("Ask whoever manages the server to raise the storage limit for attachments, or keep conversations for a shorter time in Settings."),
        link: null,
      };
    case "private_alias_missing":
      return {
        title: tx("Assistants with the model type \"{0}\" have no model that keeps the data in-house", typeName(p.alias)),
        meaning: tx("They answer with quotes from your knowledge only, so nothing leaves your network."),
        action: tx("Connect a model on your network for this type, or ask whoever manages the server to configure one."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "alias_missing":
      return {
        title: tx("No model serves the type \"{0}\": its assistants use the models of the type \"{1}\"", typeName(p.alias), typeName("standard")),
        meaning: p.count > 5 ? plural(p.count - 5, tx("Used by {0} and 1 more.", p.assistants), tx("Used by {0} and {1} more.", p.assistants, num(p.count - 5))) : tx("Used by {0}.", p.assistants),
        action: tx("Connect a model for this type, or give these assistants another type. Only the type \"{0}\" keeps the data on your network.", typeName("private")),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "private_outside_only":
      return {
        title: tx("No model on your network is left to answer the type \"{0}\"", typeName(p.alias)),
        meaning: tx("Its questions go to the outside services trusted with private data."),
        action: tx("Connect a model on your network for this type, or check its order in AI models."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "private_outside_first":
      return {
        title: tx("A model outside your network answers the type \"{0}\" first", typeName(p.alias)),
        meaning: tx("By the saved order, its questions go first to an outside service trusted with private data."),
        action: tx("To have a model on your network answer first, move it to the top of the order in AI models."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "model_unreachable":
      return {
        title: tx("The model \"{0}\" cannot be called from this server", p.deployment ?? a.target?.name ?? ""),
        meaning: tx("This server refuses its address, so it never answers, whatever type it is used for."),
        action:
          p.fix === "address"
            ? tx("This server never calls this address (for example a cloud metadata service): give the model another address in AI models.")
            : tx("This server does not call addresses on your network: ask whoever manages the server to allow it."),
        technical: p.fix === "address" ? null : "OUTBOUND_ALLOW_PRIVATE_NETWORKS=true",
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "private_model_dropped":
      return {
        title: tx("The model \"{0}\" is not used for the type \"{1}\"", p.deployment ?? a.target?.name ?? "", typeName(p.alias)),
        meaning: tx("It is outside your network and not marked as trusted with private data, so it never gets the questions of this type."),
        action:
          p.source === "server"
            ? tx("It is set in the server's configuration: ask whoever manages the server to take it off this type or, if this provider may receive private data, to mark it as trusted with private data.")
            : tx("Take this type off the model or, if this provider may receive private data, mark it as trusted with private data."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "model_order_ignored":
      return {
        title: tx("The saved order of the type \"{0}\" is not used", typeName(p.alias)),
        meaning: tx("It leaves no model that can answer now (one may have lost its key), so the usual order answers."),
        action: tx("Open AI models and check the order of this type."),
        link: allowed("config:read") ? ["#/models", tx("AI models")] : null,
      };
    case "origin_public_suffix":
      return {
        title: tx("\"{0}\" allows {1}, which lets no site in", p.widget, p.entry),
        meaning: tx("A * on a shared ending such as .co.uk or .github.io would cover anyone's site, so it is ignored."),
        action: tx("Replace it with your own domain, such as https://*.example.co.uk."),
        link: allowed("config:read") ? ["#/widgets", tx("Widgets")] : null,
      };
    case "secret_unreadable": {
      const names = p.count > 5 ? plural(p.count - 5, tx("{0} and 1 more", p.names), tx("{0} and {1} more", p.names, num(p.count - 5))) : p.names;
      const [title, action, [view, page, perm]] = UNREADABLE[p.kind]?.(names) ?? [tx("Saved keys or secrets cannot be read: {0}", names), tx("Enter them again where they are set"), []];
      return {
        title,
        meaning: tx("Saved with another server key, for example in a restored backup."),
        action: tx("{0}, or have whoever manages the server add the previous key.", action),
        technical: "SECRET_KEY, SECRET_KEY_PREVIOUS",
        link: view && allowed(perm) ? [`#/${view}`, page] : null,
      };
    }
    case "source_sync_failed":
      return {
        title: tx("The knowledge source \"{0}\" could not be updated", p.source),
        // documents: what the source still holds (servers before 1.0.44 leave it out).
        meaning: p.documents === 0 ? tx("No page has been read: the assistant has no content from this source.") : tx("Answers use the last copy that was read."),
        technical: p.error ?? null,
        action: tx("Open Knowledge and sync it again; if it fails again, check that the site or API is reachable."),
        link: ["#/knowledge", tx("Knowledge")],
      };
    case "source_list_refused": {
      // The words of the source's own list (its shorterList), which is accepted in Knowledge.
      const list = { ...p, held: p.measure === "held" };
      return {
        title: p.outside ? tx("The knowledge source \"{0}\" has a new address, and documents outside it", p.source) : tx("The knowledge source \"{0}\" lists much less than before", p.source),
        meaning: listWords(list).lists(list),
        action: p.outside
          ? tx("In Knowledge, delete them only if the new address is right; otherwise correct it.")
          : tx("Accept the shorter list only if the source really lists less now, for example after pages were taken down on purpose; otherwise there is nothing to do."),
        link: ["#/knowledge", tx("Knowledge")],
      };
    }
    case "source_sync_partial": {
      const r = partialRead(p.reason, p.type, p, !!p.goneRemoved);
      // The pages found gone that the read removed come first, as under the source's status.
      const gone = p.goneRemoved ? partialRead("gone_removed", p.type, { count: p.goneRemoved }).said : "";
      return {
        title: tx("The knowledge source \"{0}\" was read only in part", p.source),
        meaning: sentences(gone, r?.said ?? ""),
        action: r?.todo ?? tx("Open Knowledge and check the source."),
        link: ["#/knowledge", tx("Knowledge")],
      };
    }
    default:
      return { title: a.code, meaning: "", action: "", link: null };
  }
}

function alertList(alerts, days) {
  if (!alerts.length) return h("p", { class: "muted" }, h("span", { class: "badge ok", text: tx("all good") }));
  return h(
    "ul",
    { class: "health" },
    alerts.map((a) => {
      const t = alertText(a, days);
      return h(
        "li",
        { class: a.severity },
        h("div", {}, h("span", { class: `badge ${a.severity === "critical" ? "bad" : "warn"}`, text: a.severity === "critical" ? tx("urgent") : tx("to watch") }), " ", h("strong", { text: t.title })),
        t.meaning ? h("p", { class: "small", text: t.meaning }) : null,
        t.technical ? technicalDetails(t.technical) : null,
        h("p", { class: "small muted" }, h("span", { text: tx("What to do: {0}", t.action) }), t.link ? [" ", h("a", { class: "lone-link", href: t.link[0], text: t.link[1] })] : null),
      );
    }),
  );
}

/** The health section when the capacity report failed: the error, readable, in its place. */
function healthError(err) {
  return h(
    "section",
    { class: "card", "aria-labelledby": "health-title" },
    h("h2", { id: "health-title", text: tx("Health and forecast") }),
    h("p", { text: tx("The health report could not be loaded.") }),
    errorNotice(err),
  );
}

/** The daily limits that are set, one shape for both: the provider's ceiling for the whole organization first, then each widget's budget. */
const limitsOf = (cap) => [
  ...(cap.ceiling ? [{ ...cap.ceiling, id: "", name: tx("For the whole organization"), whole: true }] : []),
  ...cap.budgets.filter((b) => b.budget).map((b) => ({ ...b, id: b.widgetId, name: b.widgetName, limit: b.budget })),
];

function healthSection(cap, days) {
  const cur = cap.current;
  const stat = (k, v, ...detail) => h("div", { class: "card stat kpi" }, h("div", { class: "k", text: k }), h("div", { class: "v", text: String(v) }), h("div", { class: "figure-more" }, detail.filter(Boolean).map((d) => (d instanceof Node ? d : h("div", { class: "small muted", text: d })))));
  const kinds = cur.byKind;
  const answered = kinds.cloud + kinds.local + kinds.extractive + kinds.other;
  // Who answered most is the figure; the others are listed under it with their shares.
  const [most, ...others] = Object.keys(KIND)
    .filter((k) => kinds[k])
    .sort((a, b) => kinds[b] - kinds[a]);
  const who = stat(
    tx("Who answered"),
    most ? share(kinds[most], answered) : "—",
    most ? KIND[most]() : null,
    others.length ? h("ul", { class: "kinds small muted" }, others.map((k) => h("li", {}, h("span", { text: KIND[k]() }), h("b", { text: share(kinds[k], answered) })))) : null,
  );
  // The one closest to its end: a widget's budget, or the ceiling the provider set for them all.
  const limits = limitsOf(cap);
  const top = limits.find((b) => b.whole && b.usedUp) ?? limits.reduce((a, b) => (!a || b.usedToday / b.limit > a.usedToday / a.limit ? b : a), null);
  const budgetCard = top
    ? stat(
        tx("Daily token budget"),
        // Someone limited to some sites is told that the ceiling is used up, not its figures.
        top.limit === null ? share(1, 1) : share(top.usedToday, top.limit),
        top.limit === null
          ? tx("For the whole organization")
          : top.whole
            ? tx("Whole organization: {0} of {1} tokens today", num(top.usedToday), num(top.limit))
            : tx("\"{0}\": {1} of {2} tokens today", top.name, num(top.usedToday), num(top.limit)),
        top.usedUp ? tx("Used up: quotes only until {0}", when(top.resetsAt)) : top.runsOutAt ? tx("Runs out at about {0}", clock(top.runsOutAt)) : tx("Lasts the day at this pace"),
        top.limit === null ? null : tx("Last 7 days: {0} of the budget on average", share(top.averageDaily, top.limit)),
      )
    : stat(tx("Daily token budget"), "—", tx("No daily limit."));
  const st = cap.storage;
  const storageCard = stat(
    tx("Attachments stored"),
    st.attachmentCap ? share(st.attachmentBytes, st.attachmentCap) : bytes(st.attachmentBytes),
    // Someone limited to some sites gets their sites' files only, without the organization's limit, which counts every site.
    st.attachmentCap ? tx("{0} of {1}", bytes(st.attachmentBytes), bytes(st.attachmentCap)) : me?.widgetScope ? tx("Files of your sites only.") : tx("No storage limit."),
    tx("Sources: {0} · documents: {1} · passages: {2}", num(st.sources), num(st.documents), num(st.chunks)),
  );
  const costCard = cap.cost
    ? stat(
        tx("Estimated cost"),
        money(cap.cost.period),
        tx("About {0} a day · about {1} in the next 30 days", money(cap.cost.dailyAverage), money(cap.cost.next30Days)),
        cap.cost.partial ? tx("Some answers came from models without a price: the real cost is higher.") : tx("In the currency of the prices you entered."),
      )
    : null;
  return h(
    "section",
    { class: "card", "aria-labelledby": "health-title" },
    h("h2", { id: "health-title", text: tx("Health and forecast") }),
    h("p", { class: "muted small", text: tx("Last {0} days", days) }),
    alertList(cap.alerts, days),
    figures(
      stat(tx("Answers"), num(cur.answers), tx("Failed: {0} ({1})", num(cur.failed), share(cur.failed, cur.answers)), tx("Previous {0} days: {1}", days, num(cap.previous.answers))),
      who,
      stat(
        tx("Answered by a backup"),
        num(cur.failovers),
        helpLine(tx("backup model used"), tx("Answers where a model failed and the next one took over."), "small muted"),
        cur.extractiveNoModel ? tx("Quotes only because no model could answer: {0}", num(cur.extractiveNoModel)) : null,
        cur.extractiveBudget ? tx("Quotes only because the budget was used up: {0}", num(cur.extractiveBudget)) : null,
        cur.helperFailovers ? tx("Background tasks moved to a backup model: {0} (answers not affected)", num(cur.helperFailovers)) : null,
      ),
      stat(
        tx("Time to the first words"),
        cur.p50FirstTokenMs === null ? "—" : seconds(cur.p50FirstTokenMs),
        tx("typical wait"),
        cur.p95FirstTokenMs === null ? null : tx("{0} for the slowest 5%", seconds(cur.p95FirstTokenMs)),
      ),
      budgetCard,
      storageCard,
      costCard,
    ),
    healthDetails(cap),
  );
}

/** Per model and per widget, folded away. */
function healthDetails(cap) {
  const withCost = cap.cost !== null;
  const models = cap.deployments.length
    ? h(
        "table",
        { class: "stacked" },
        h(
          "thead",
          {},
          h("tr", {}, [tx("Model"), tx("Kind"), tx("Answers"), tx("Failed over"), tx("First words (slowest 5%)"), withCost ? tx("Estimated cost") : null].filter(Boolean).map((t) => h("th", { scope: "col", text: t }))),
        ),
        h(
          "tbody",
          {},
          cap.deployments.map((d) =>
            h(
              "tr",
              { "data-id": d.id },
              h("td", {}, h("strong", { text: d.kind === "extractive" ? tx("Quotes only") : d.name }), d.model && d.kind !== "extractive" ? h("div", { class: "small muted mono", text: d.model }) : null),
              h("td", { "data-label": tx("Kind") }, h("span", { class: "badge", text: KIND[d.kind]() })),
              h("td", { "data-label": tx("Answers"), text: num(d.answers) }),
              h("td", { "data-label": tx("Failed over") }, num(d.failedOver), d.helperFailedOver ? h("div", { class: "small muted", text: tx("background tasks: {0}", num(d.helperFailedOver)) }) : null),
              h("td", { "data-label": tx("First words (slowest 5%)"), text: d.p95FirstTokenMs === null ? "—" : seconds(d.p95FirstTokenMs) }),
              withCost ? h("td", { "data-label": tx("Estimated cost"), text: d.cost === null ? "—" : money(d.cost) }) : null,
            ),
          ),
        ),
      )
    : null;
  const limited = limitsOf(cap);
  const over = !!cap.ceiling?.usedUp;
  const budgets = limited.length
    ? h(
        "table",
        { class: "stacked" },
        h("thead", {}, h("tr", {}, [tx("Widget"), tx("Used today"), tx("At this pace"), tx("Last 7 days, on average")].map((t) => h("th", { scope: "col", text: t })))),
        h(
          "tbody",
          {},
          limited.map((b) =>
            h(
              "tr",
              { "data-id": b.id },
              h("td", {}, h("strong", { text: b.name })),
              h("td", { "data-label": tx("Used today"), text: b.limit === null ? "—" : tx("{0} of {1} ({2})", num(b.usedToday), num(b.limit), share(b.usedToday, b.limit)) }),
              // Past the ceiling, a widget with tokens left answers with quotes too.
              h("td", { "data-label": tx("At this pace") }, b.usedUp || over ? h("span", { class: "bad", text: b.usedUp ? tx("Used up until {0}", when(b.resetsAt)) : tx("Quotes only until {0}", when(b.resetsAt)) }) : b.runsOutAt ? tx("Runs out at about {0}", clock(b.runsOutAt)) : tx("Lasts the day")),
              h("td", { "data-label": tx("Last 7 days, on average"), text: b.limit === null ? "—" : `${num(b.averageDaily)} (${share(b.averageDaily, b.limit)})` }),
            ),
          ),
        ),
      )
    : null;
  if (!models && !budgets) return null;
  return h(
    "details",
    { class: "fold box health-details" },
    h("summary", {}, h("h2", { text: tx("By model and by widget") })),
    models ? h("h3", { text: tx("By model") }) : null,
    models,
    budgets ? h("h3", { text: tx("Daily token budget by widget") }) : null,
    budgets ? h("p", { class: "muted small", text: tx("The count starts again every day at {0}.", clock(limited[0].resetsAt)) }) : null,
    budgets,
  );
}

/** Technical numbers, folded away: tokens, speed and which models answer, and the usage export with its choices. */
function usageDetails(usage, models, days, exportFrom) {
  const stat = (k, v) => h("div", { class: "card stat" }, h("div", { class: "v", text: String(v) }), h("div", { class: "k", text: k }));
  // Another number of days draws the page again: this part stays open, with the choices made in it.
  const before = document.querySelector(".page:not(.pending) .usage-part");
  const chosen = (name, first) => before?.querySelector(`[name=${name}]`).value ?? first;
  const bucket = h(
    "select",
    { name: "bucket" },
    [["hour", tx("One row per hour")], ["day", tx("One row per day")], ["month", tx("One row per month")]].map(([v, t]) => h("option", { value: v, text: t, selected: v === chosen("bucket", "day") })),
  );
  const by = h(
    "select",
    { name: "by" },
    [["organisation", tx("For the whole organization")], ["assistant", tx("Per assistant")], ["widget", tx("Per widget")], ["connection", tx("Per AI model")]].map(([v, t]) => h("option", { value: v, text: t, selected: v === chosen("by", "organisation") })),
  );
  return h(
    "details",
    { class: "card fold usage-part", open: before?.open },
    h("summary", {}, h("h2", { text: tx("Usage and performance") })),
    h("p", { class: "muted small", text: tx("Last {0} days", days) }),
    h(
      "div",
      { class: "row toolbar filters" },
      filterField(tx("One row per"), bucket),
      filterField(tx("Split by"), by),
      exportButton(tx("Download the figures of these {0} days as a spreadsheet (CSV): conversations, questions, tokens and estimated cost.", days), () => ({ ...exportFrom, bucket: bucket.value, by: by.value })),
    ),
    h(
      "div",
      { class: "grid" },
      // From the usage ledger: answers of deleted conversations count too (the health report counts those stored).
      stat(tx("Answers (deleted ones too)"), fmtNumber(usage.runs)),
      stat(tx("Failed"), fmtNumber(usage.failedRuns)),
      stat(tx("Tokens in / out"), `${fmtNumber(usage.inputTokens)} / ${fmtNumber(usage.outputTokens)}`),
      stat(tx("First words (typical wait)"), usage.p50FirstTokenMs ? fmtDuration(usage.p50FirstTokenMs) : "—"),
      stat(tx("First words (slowest 5%)"), usage.p95FirstTokenMs ? fmtDuration(usage.p95FirstTokenMs) : "—"),
    ),
    h("h2", { text: tx("Model types") }),
    h("p", { class: "muted small", text: tx("Each assistant uses a model type. Its models are tried in order; those without credentials are skipped.") }),
    h(
      "table",
      { class: "stacked model-types" },
      headRow(tx("Type"), tx("Models (in the order they take over)")),
      h(
        "tbody",
        {},
        models.map((m) =>
          h(
            "tr",
            { "data-id": m.alias },
            h("td", {}, aliasName(m.alias)),
            h("td", { "data-label": tx("Models (in the order they take over)") }, m.deployments.flatMap((d) => [modelMark(d), " "])),
          ),
        ),
      ),
    ),
  );
}

/** A model of an alias in words: the quotes-only mode by its meaning, one connected here by its model, others by name and model. */
const deploymentName = (d) => (d.model === "extractive" ? tx("Quotes only") : d.connected || d.id === d.model ? d.model : `${d.id} · ${d.model}`);

/** A model in its type's row; one that is skipped says why in words, not only by its colour. */
const modelMark = (d) =>
  h(
    "span",
    { class: `badge as-is${d.available ? " ok" : ""}`, title: d.available ? tx("available") : null },
    `${deploymentName(d)}${d.vision ? tx(" · sees images") : ""}`,
    d.available ? srOnly(`, ${tx("available")}`) : ` · ${tx("not configured")}`,
  );

/** Getting started: what is still missing before visitors get good answers. Hidden once everything is done. */
async function setupCard(models) {
  const [sources, assistantsList, widgetsList, usage30] = await Promise.all([api("GET", "/sources"), api("GET", "/assistants"), api("GET", "/widgets"), api("GET", "/usage?days=30")]);
  const realModel = models.some((m) => m.deployments.some((d) => d.available && d.model !== "extractive"));
  const docs = sources.reduce((n, x) => n + (x.documentCount ?? 0), 0);
  const local = (o) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o) || o === "*";
  const liveWidget = widgetsList.some((w) => (w.allowedOrigins ?? []).some((o) => !local(o)));
  const steps = [
    [realModel, tx("Connect an AI model"), tx("Without a model the assistant answers only with quotes from your knowledge."), "models"],
    [docs > 0, tx("Add your knowledge"), tx("A website (start page), a sitemap, files or documents pushed through the API."), "knowledge"],
    [assistantsList.length > 0, tx("Set up an assistant"), tx("Greeting, suggested questions, tone and where to hand off when it cannot help."), "assistants"],
    [liveWidget, tx("Allow your website"), tx("Add your site to a widget and paste the code into its pages."), "widgets"],
    [usage30.runs > 0, tx("Get the first questions"), tx("Open your site and ask something, or use Try on the widget."), "widgets"],
  ];
  if (steps.every(([done]) => done)) return null;
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Getting started · {0} of {1} done", steps.filter(([d]) => d).length, steps.length) }),
    (assistantsList.length && liveWidget) || !allowed("config:write")
      ? null
      : h(
          "div",
          { class: "row", style: "margin:4px 0 12px" },
          // One Quick setup at a time, also on a double click during a slow read (see opener).
          h("button", { class: "btn primary", type: "button", onclick: opener((e, signal) => quickStart(signal)), text: tx("Quick setup") }),
          h("span", { class: "muted small", text: tx("Website, assistant and embed code in one step.") }),
        ),
    h(
      "ol",
      { class: "steps" },
      steps.map(([done, title, hint, view]) =>
        h(
          "li",
          { class: done ? "done" : "" },
          h("span", { class: `badge ${done ? "ok" : "warn"}`, text: done ? tx("done") : tx("to do") }),
          " ",
          view && !done ? h("a", { href: `#/${view}`, text: title }) : h("strong", { text: title }),
          done ? null : h("div", { class: "muted small", text: hint }),
        ),
      ),
    ),
  );
}


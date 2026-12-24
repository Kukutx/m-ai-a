// ------------------------------------------------------------------ inbox (live handoffs)
// 1.0.51: three panes, as in mature help desks. Views on the left, what needs a person now first; the list of the view,
// each request with the site and assistant it came from; the conversation with a quiet composer and quick replies.
// Filters (site, assistant, search) and saved views for teams with many sites; everything else stays behind a click.
import { allowed, me } from "../lib/auth.js";
import { LANG, numberText, plural, tx } from "../lib/i18n.js";
import { announce, api, ask, busy, busySubmit, changedWhileSaving, confirmAction, errorNotice, errorText, field, fmtDate, fmtElapsed, fmtNumber, guardUnsaved, h, icon, maskedText, modal, notice, placeMenu, present, rowMenu, safely, showError, sign, whenShown } from "../lib/ui.js";
import { clock, toast } from "../lib/saving.js";
import { draftOf, dropDraft, keepDraft } from "../lib/drafts.js";
import { HAND_LOOK, handAt, keepCurrent } from "../lib/live.js";
import { route } from "../lib/nav.js";
import { presenceBox } from "../lib/presence.js";
import { alertSettings, checkWaitingNow, chime, countSince, saveAlertSettings, showWith } from "../lib/waiting.js";
import { alertsOn, alertsPanel, answers, blockedText, notificationsSupported, turnAlertsOn } from "../lib/alerts.js";
import { readMarker, readPosition, readSince, reminderSwitch } from "../lib/reminders.js";
import { correctButton } from "./answers.js";
import { attachmentThumbs, endedBadge, endedText, messageBody, runTraces, traceButton, waitedSince, waitedText, waitParts, waitState } from "./conversations.js";
import { outsideHoursBanner } from "./hours.js";
import { passedNotes, teamEventsOf, teamHistory, teamWords, transferDialog } from "./teams.js";
import { answerWait, holderName, isMine, noteCard, noteDialog, notesOf, readsNotes, rowMark } from "./inboxNotes.js";
import { channelName, channelTexts, deliveryLine, deliveryState, eventLine, onChannel, personAddress, personLabel, personText, windowBar, windowOpen, windowUntil } from "./channels.js";
import { INBOX_LAST, quickReplies } from "./replies.js";
import { mailReplyButton, mailReplyMark } from "./inboxMailReply.js";
import { keepSendInRow } from "./inboxTools.js";
import { identitySignal, onIdentityChange } from "../lib/session.js";
import { filterPanel, onTyped } from "../lib/filters.js";
import { CHANNELS_FEW, channelOrder, channelRail, fromText, siteDot, sitesNamed, sourceSelects, sources } from "../lib/sites.js";
import { loadMarkdown } from "../lib/markdown.js";
import { followEvents } from "../lib/follow.js";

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
const HOUR = 3_600_000;
/** The widest a wait gets on its row, which says whole hours after the first: the room it keeps there. */
const LONGEST_WAIT = fmtElapsed(HOUR - 60_000);

/** Why no draft could be written (409 `details.reason`). */
const DRAFT_PROBLEMS = () => ({
  no_model: tx("Drafting needs a language model: connect one under AI models."),
  no_visitor_message: tx("The person has not written anything yet."),
  no_new_visitor_message: tx("The person has not written since the team's last reply."),
  draft_failed: tx("The model did not return a draft. Try again, or check the model under AI models."),
});

/** What the person left with the leave-a-contact form (1.0.49): e-mail and phone as links, then their message. */
function contactLine(k, channel = null) {
  // Left on a channel (1.0.52): no e-mail or phone, the chat is the way back.
  if (channel && !k.email && !k.phone) return h("div", { class: "small", dir: "auto", text: tx("Request left {0}: reply in this chat.", onChannel(channel.provider)) });
  const parts = [
    k.email ? h("a", { href: `mailto:${k.email}`, dir: "ltr", text: k.email }) : null,
    k.phone ? h("a", { href: `tel:${k.phone.replace(/[^\d+]/g, "")}`, dir: "ltr", text: k.phone }) : null,
  ].filter(Boolean);
  return h(
    "div",
    { class: "ib-contact", dir: "auto" },
    h("span", { text: `${tx("Contact left:")} ` }),
    ...parts.flatMap((a, i) => (i ? [" · ", a] : [a])),
    k.message ? h("span", { class: "muted", dir: "auto", text: ` — ${k.message}` }) : null,
  );
}
/**
 * Who asked: a person on a channel by name and number (to those who may reply), a signed-in person by their id, else
 * «Anonymous person» (1.0.54: no longer with a short code, which told an operator nothing; the full id is in its tip).
 */
const subjectText = (c) => (c.channel ? personText(c.channel) : c.subjectKind === "anonymous" ? tx("Anonymous person") : c.subjectId.slice(0, 40));
// A request's title: its first question. None yet when the person asked for someone from the team before writing
// anything (the button in the chat): said so, in the list and above the conversation alike.
const titleText = (c) => maskedText(c?.title) || tx("A person asks to talk to someone on the team");

/** Whether a text cut on its line has room for less than a letter and its «…»: a piece of a letter would show (inbox.css). */
const noRoom = (el) => el.scrollWidth > el.clientWidth + 1 && el.getBoundingClientRect().width < 24;

/**
 * Whether a request's group and its history show (1.0.55): with groups, or when it is in one, or when it had one (the
 * server's `hasTeamHistory`: its group deleted since, or every group gone; the moves stay readable).
 */
export const showsTeam = (state, teams = me?.teams?.count) => !!(teams || state?.team || state?.hasTeamHistory);

/**
 * Whether a request's reason only repeats its title: the same words, or the title and more (spaces and case aside). The
 * whole reason stays in the conversation's header.
 */
export const repeats = (reason, title) => {
  const plain = (t) => t.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return !!reason && !!title && !!plain(title) && plain(reason).startsWith(plain(title));
};

/**
 * What changed in the open conversation while it was shown (1.0.47), said above it. Ended with nobody joining: a reply
 * still reaches the person, on a messaging channel there, on a website while their chat is open. Else the one thing that
 * happened, with the name of whoever has it now; `before`: the request as the page shows it.
 */
export function changedText(latest, ended, before = null) {
  // Closed by somebody on the team: it did not end with nobody joining.
  if (latest.handoffEnded === "resolved") return latest.handoffResolvedBy ? tx("{0} resolved the request meanwhile.", latest.handoffResolvedBy) : tx("The request was resolved meanwhile.");
  if (!ended) {
    if (latest.mode === "human" && isMine(latest)) return tx("The request is in your charge now.");
    if (latest.mode === "human" && latest.assignee?.name)
      return before?.mode === "human" ? tx("The request is now in the charge of {0}.", holderName(latest)) : tx("{0} took the request over meanwhile.", holderName(latest));
    if (latest.waitingSince && before?.mode === "human") return tx("The request is waiting again: nobody is in charge of it.");
    return tx("This conversation changed meanwhile: someone took it over, handed it back or resolved it.");
  }
  return latest.channel
    ? tx("The request ended meanwhile with nobody joining. You can still reply {0}.", onChannel(latest.channel.provider))
    : tx("The request ended meanwhile with nobody joining. A reply still reaches the person while their chat is open.");
}

/** The name people see when this person answers: set in My account and kept with the account, else the first name. */
export const visitorName = () => me?.visitorName ?? "";

/**
 * The name people see when this person answers (1.0.51), kept with the account: on My account, and in a dialog from a
 * conversation (1.0.54), so the operator stays where they were. Empty: the first name, never the whole name nor the
 * e-mail address. `onSaved` runs after a save.
 */
export function nameForm(onSaved = () => {}, { dialog = false } = {}) {
  const first = () => (me.publicName ? "" : (me.visitorName ?? ""));
  const input = h("input", { name: "publicName", "data-label": tx("Name people see"), maxlength: 80, autocomplete: "off", value: me.publicName ?? "", placeholder: first() });
  const out = h("div");
  const hint = () => (first() ? tx("When you answer in the Inbox, on every device. Empty: your first name, {0}.", first()) : tx("When you answer in the Inbox, on every device."));
  const help = h("span", { text: hint() });
  const form = h(
    "form",
    {
      class: dialog ? "ib-name-dlg" : "row",
      style: dialog ? null : "align-items:flex-end",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          out.replaceChildren();
          try {
            Object.assign(me, await api("PUT", "/me/public-name", { publicName: input.value.trim() || null }));
            if (!changedWhileSaving(form, input)) input.value = me.publicName ?? "";
            input.placeholder = first();
            help.textContent = hint();
            saved();
            toast(tx("Saved at {0}", clock()));
            onSaved();
          } catch (err) {
            out.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("div", { style: dialog ? null : "flex:1 1 260px;max-width:420px" }, field(tx("Name people see"), input, help)),
    dialog
      ? h(
          "div",
          { class: "row end" },
          h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: () => form.closest("dialog")?.close() }),
          h("button", { class: "btn primary", type: "submit", text: tx("Save") }),
        )
      : h("button", { class: "btn", type: "submit", text: tx("Save") }),
  );
  // Typed and not saved: closing the dialog or leaving the page asks first, as for every form.
  const saved = guardUnsaved(form);
  return h("div", { class: "ib-name-form" }, form, out);
}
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

/** The request the address names, on the Inbox; null on any other page. */
const addressId = () => (location.hash.startsWith("#/inbox?") ? new URLSearchParams(location.hash.split("?")[1]).get("c") : null);

/** Whether the Inbox's filters are open: kept while the console is open, so choosing in them does not close them. */
let filtersOpen = false;
/** The channels' order in the column of views: set when the Inbox first opens in this console, then kept (channelOrder). */
let railOrder = null;
/** The channels that had requests waiting, as they came in: they stay in the column until none waits anywhere, so taking a request moves none. */
let railKept = new Set();
/**
 * Where the focus goes once the next conversation is drawn and on screen: its heading or its reply box. Kept until it
 * is done, since a page drawn meanwhile can be replaced before it shows (a send that took the conversation over draws
 * the page again), and for a few seconds at most.
 */
let focusNext = null;
const wantFocus = (to) => (focusNext = { to, at: Date.now() });
/**
 * After a choice in the list or in the views (a view, a channel, a filter, the search) the focus stays on the same control
 * of the page drawn next: `find` gives it there, in that page's box. `typing`: the search as it was, whose text goes on.
 */
const wantControl = (find, typing = null) => (focusNext = { to: "control", find, typing, at: Date.now() });
/** A click that opens this page's link elsewhere (a new tab) leaves this one as it is. */
const elsewhere = (e) => e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
/**
 * What is being written in an open request's reply box when one's own action on it (taking it over, resolving it,
 * handing it back) draws the page again: the reply box drawn anew takes its text, cursor and focus, and the conversation
 * stays where it was read (redraw). Taken by the very next drawing of the Inbox, for that request only.
 */
let carried = null;
/** The conversation on screen: the page drawn again on the same request, whatever the reason, takes from it what is written and where it is read. */
let paneNow = null;
// A request just resolved from its page (redraw): said once above the list the person is back in, with a way to it.
let resolvedNote = null;
/**
 * The request open keeps its row, where it was, while it stays open (1.0.55): taken over from «Waiting», it no longer
 * belongs there, but the rows under the pointer do not move; it leaves the list once another request or view opens.
 */
let openRow = null;
/** Where the list was read (its view and filters, how far down; on a phone, where the page scrolls, how far that), for the page drawn next. */
let listRead = null;
/** The lines each row of the list has (keepLines): kept while the same list is drawn again. */
let listLines = null;
/** The list on screen, with the requests ticked in it: the same list drawn again, after one's own action say, keeps them. */
let listNow = null;
// Requests left out of a bulk «Resolve» because a colleague took them over during its question: named once above the list.
let bulkSkipped = null;
/** What has or last had the focus, and what had it just before. */
let lastFocused = null;
let focusedBefore = null;
document.addEventListener("focusin", (e) => {
  focusedBefore = e.relatedTarget;
  lastFocused = e.target;
});
// Someone else signs in in this tab: the Inbox opens for them as for anyone new (filters closed, the channels' order set
// from their own requests, no focus left to move from the one before). Where it was goes too (replies.js).
onIdentityChange(() => {
  filtersOpen = false;
  railOrder = null;
  railKept = new Set();
  focusNext = null;
  openRow = null;
  listRead = null;
  listLines = null;
  listNow = null;
  paneNow = null;
  heldPlace = null;
});
/** Focuses `el` once its page is on screen (a page is drawn hidden, then shown), then runs `done`. */
function focusWhenShown(el, done, tries = 60) {
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    if (el.closest(".page.pending")) return tries ? focusWhenShown(el, done, tries - 1) : undefined;
    el.focus({ preventScroll: true });
    done();
  });
}
/**
 * A second press on the place of a button already pressed: a double press, or one made because nothing seemed to happen.
 * What it asked for is done or on its way, and another button may stand there by then («Hand back» where «Take over» was),
 * so it does nothing: from the first press until a moment after the page shows the change. Another place, a dialog, the
 * keyboard and a later press work as ever; whoever pressed elsewhere meanwhile, or opened another request, comes back to
 * the place on purpose.
 */
const PRESS_AGAIN_MS = 1000;
let heldPlace = null;
/** Holds the place of `button`, on the request `id`; returns what lets it go, after `ms`. */
function holdPlace(button, id = null) {
  const r = button?.getBoundingClientRect?.();
  if (!r?.width) return () => {};
  const mine = (heldPlace = { left: r.left - 8, right: r.right + 8, top: r.top - 8, bottom: r.bottom + 8, id, until: Infinity });
  return (ms) => (mine.until = performance.now() + ms);
}
for (const type of ["mousedown", "click"])
  document.addEventListener(
    type,
    (e) => {
      const p = heldPlace;
      if (!p || !e.detail || e.target.closest?.("dialog")) return;
      const there = e.clientX >= p.left && e.clientX <= p.right && e.clientY >= p.top && e.clientY <= p.bottom;
      if (!there || performance.now() > p.until) return void (heldPlace = null);
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );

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
/** How many views a person keeps in this browser. */
const VIEWS_MAX = 30;
// Every group's requests, or only those of the caller's groups and the general queue (1.0.56). Someone who belongs to a
// group sees theirs, until they choose otherwise: the last choice is kept, per person, in this browser. Without a group of
// one's own, every request, as before. The address says it (`team=mine`, `groups=all`) wherever a choice is possible, so a
// link or the way back shows the same list. Every group's is not a value of `team`: a console before 1.0.56 (a tab left
// open, a return to it) would look for a group of that name, and find nobody waiting.
const teamKey = () => `m-ai-a-admin-inbox-team:${me?.id ?? ""}`;
const hasOwnTeam = () => !!(me?.teams?.count && me.teams.mine);
/** The filter by group for the address's `params` ("" : every request). */
function teamShown(params) {
  const asked = params.get("team");
  if (!me?.teams?.count || params.get("groups") === "all") return "";
  if (asked || !hasOwnTeam()) return asked ?? "";
  try {
    return localStorage.getItem(teamKey()) === "all" ? "" : "mine";
  } catch {
    return "mine";
  }
}
/** What the address says of the filter by group `team`. */
const teamInAddress = (team) => (team ? { team } : hasOwnTeam() ? { groups: "all" } : {});
/**
 * Keeps the choice `v`. An address that says nothing of it follows the last choice: the one being left says first which list
 * it showed, so the way back shows that list again.
 */
const keepTeam = (v) => {
  const p = new URLSearchParams(location.hash.split("?")[1] ?? "");
  if (hasOwnTeam() && !p.has("team") && !p.has("groups")) {
    for (const [k, x] of Object.entries(teamInAddress(teamShown(p)))) p.set(k, x);
    document.querySelector(`main > .page[data-route="${CSS.escape(location.hash)}"]`)?.setAttribute("data-route", `#/inbox?${p}`);
    history.replaceState(history.state, "", `#/inbox?${p}`);
  }
  try {
    localStorage.setItem(teamKey(), v || "all");
  } catch {}
};
/** Keeps `list` in this browser: false when it refuses (storage off or full), and then nothing changed. */
function storeViews(list) {
  try {
    localStorage.setItem(viewsKey(), JSON.stringify(list.slice(0, VIEWS_MAX)));
    return true;
  } catch {
    return false;
  }
}

/** A row at the foot of the column of views: its icon, its name and, when it has one, its value now (inbox.css). */
function footRow(tag, attrs, name, label, value = null) {
  return h(tag, { class: "ib-foot-link", ...attrs }, icon(name), h("span", { class: "ib-foot-text" }, h("span", { class: "ib-foot-name", text: label }), value === null ? null : [" ", h("span", { class: "ib-foot-value", text: value })]));
}

/**
 * Alerts on this computer and the sound, in a dialog behind a click (1.0.55: the notification is the person's, per
 * computer); for people who answer, with whether they are on here, as the bell in the list's title row.
 */
function alertsBox() {
  const b = footRow("button", { type: "button", onclick: () => modal(tx("Alerts"), alertsBody()) }, "bell", tx("Alerts"), answers() ? "" : null);
  if (answers()) {
    b.classList.add("ib-foot-alerts");
    drawAlertsRow(b);
  }
  return b;
}
function drawAlertsRow(b) {
  const on = alertsOn();
  b.title = on ? tx("Alerts: on for this device") : tx("Alerts: off for this device");
  b.querySelector(".icon").replaceWith(icon(on ? "bell" : "belloff"));
  // «on» and «off» are said of the alerts (plural where the language has it).
  b.querySelector(".ib-foot-value").textContent = on ? tx("on") : tx("off");
}

function alertsBody() {
  const sound = h("input", { type: "checkbox", checked: alertSettings().sound });
  sound.onchange = () => {
    saveAlertSettings({ sound: sound.checked });
    // A sample now, which also lets the browser play sounds later.
    if (sound.checked) chime();
  };
  return h(
    "div",
    { class: "ib-more-body" },
    answers() ? alertsPanel({ onChange: () => (checkWaitingNow(), drawBells()) }) : null,
    h("label", { class: "check" }, sound, tx("Sound when a request comes, while the console is open")),
    answers() ? reminderSwitch() : null,
  );
}

/** In the list's title row, for people who answer: a bell that says whether alerts are on here and opens them. */
function alertsButton() {
  if (!answers()) return null;
  const b = h("button", { class: "btn ghost ib-bell", type: "button", onclick: () => modal(tx("Alerts"), alertsBody()) });
  drawBell(b);
  return b;
}
function drawBell(b) {
  const on = alertsOn();
  const label = on ? tx("Alerts: on for this device") : tx("Alerts: off for this device");
  b.classList.toggle("on", on);
  b.setAttribute("aria-label", label);
  b.title = label;
  b.replaceChildren(icon(on ? "bell" : "belloff"));
}
/** After alerts were turned on or off here: what on screen shows it says so, and the offer goes once they are on. */
function drawBells() {
  document.querySelectorAll(".ib-bell").forEach(drawBell);
  document.querySelectorAll(".ib-foot-alerts").forEach(drawAlertsRow);
  if (alertsOn()) document.querySelectorAll(".ib-alerts-offer").forEach((o) => o.remove());
}

const OFFER_CLOSED = () => `m-ai-a-admin-alerts-offer:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
/**
 * Above the list, for people who answer, until they turn alerts on here or close it: one line with the button that turns
 * them on (the browser asks only after that click). What alerts do is said in the dialog behind the bell.
 */
function alertsOffer() {
  if (!answers() || !notificationsSupported() || alertsOn() || Notification.permission === "denied") return null;
  try {
    if (localStorage.getItem(OFFER_CLOSED())) return null;
  } catch {}
  const box = h("div", { class: "notice ib-alerts-offer", role: "region", "aria-label": tx("Alerts") });
  const close = h("button", {
    class: "ib-x",
    type: "button",
    "aria-label": tx("Close"),
    title: tx("Close"),
    text: "×",
    onclick: () => {
      try {
        localStorage.setItem(OFFER_CLOSED(), "1");
      } catch {}
      box.remove();
    },
  });
  const note = h("span", { class: "ib-offer-note", role: "status" });
  const text = h("span", { class: "ib-offer-text", id: "ib-offer-text", text: tx("Alerts for new requests") });
  const turnOn = h("button", {
    class: "btn",
    type: "button",
    "aria-describedby": text.id,
    text: tx("Turn on"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        note.textContent = "";
        const r = await turnAlertsOn();
        if (!r.on) {
          note.textContent = blockedText() ?? tx("The browser did not allow notifications. Try again and choose Allow.");
          return;
        }
        // The offer goes: the focus on the bell, which says they are on.
        const bell = box.closest(".ib-listpane")?.querySelector(".ib-bell");
        checkWaitingNow();
        drawBells();
        bell?.focus({ preventScroll: true });
        toast(tx("Notifications are on for this device."));
      }),
  });
  box.append(text, turnOn, close, note);
  return box;
}

/** When a request counts as unanswered: the organization's setting, for those who may change it. */
function staleSetting(hours) {
  if (!allowed("security:manage")) return null;
  const time = new Intl.NumberFormat(LANG, { style: "unit", unit: "hour", unitDisplay: "short" }).format(hours);
  return footRow("button", { type: "button", onclick: () => modal(tx("Unanswered after"), staleBody(hours)) }, "hours", tx("Unanswered after"), time);
}

function staleBody(hours) {
  const input = h("input", { type: "number", min: 1, max: 720, value: hours, style: "width:6em", "aria-label": tx("Hours") });
  const note = h("span", { class: "muted", "aria-live": "polite" });
  const form = h(
    "form",
    {
      class: "ib-more-body",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const n = Number(input.value);
          if (!Number.isInteger(n) || n < 1 || n > 720) return (note.textContent = tx("From 1 to 720 hours."));
          try {
            await api("PATCH", "/settings", { inboxStaleHours: n });
            saved();
            form.closest("dialog")?.close();
            route();
          } catch (err) {
            note.textContent = errorText(err);
          }
        }),
    },
    h("span", { class: "muted", text: tx("A request nobody took for this long goes to Unanswered. Nothing is closed by itself: it may hold a contact to call back.") }),
    h("div", { class: "row" }, input, h("span", { text: tx("hours") })),
    note,
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: () => form.closest("dialog")?.close() }),
      h("button", { class: "btn primary", type: "submit", text: tx("Save") }),
    ),
  );
  const saved = guardUnsaved(form);
  return form;
}

export async function inbox(main) {
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const openId = params.get("c");
  if (openId && heldPlace?.id && heldPlace.id !== openId) heldPlace = null;
  // Drawn again on the same request, after one's own action (redraw) or for any other reason, a colleague's change, say: what
  // is being written and where it is read stay.
  const carry = carried ?? (openId && paneNow?.id === openId && paneNow.pane.isConnected ? paneNow.carry() : null);
  carried = null;
  const resolved = resolvedNote;
  resolvedNote = null;
  const skipped = bulkSkipped;
  bulkSkipped = null;
  // Its height from the first moment it shows (inbox.css), also while what it needs is read.
  main.closest(".page")?.classList.add("ib-page");
  await adoptBrowserName();
  // What the page shows is asked for from here on.
  const from = Date.now();
  const tab = params.get("tab") ?? "waiting";
  const site = params.get("site") ?? "";
  const assistant = params.get("assistant") ?? "";
  const q = params.get("q") ?? "";
  // 1.0.55: «mine», the caller's groups and the general queue (only with groups).
  const team = teamShown(params);
  const filtered = !!(site || assistant || q);
  const state = { tab, c: openId, site, assistant, q, team };
  /**
   * One's own actions on the open request: how many are running, and whether one changed it. Until the page is drawn again
   * with what it changed, what the server tells of the request is no news (checkOnce, the conversation's events), and its
   * other buttons are off (`tell`, conversationPane).
   */
  const running = { acts: 0, changed: false };
  const own = {
    tell: () => {},
    // What somebody else changed meanwhile, for the open request's header (conversationPane).
    now: () => {},
    // This person has read more of the open request: its row (conversationPane).
    read: () => {},
    get acts() {
      return running.acts;
    },
    set acts(n) {
      running.acts = n;
      own.tell();
    },
    get changed() {
      return running.changed;
    },
    set changed(on) {
      running.changed = on;
      own.tell();
    },
  };
  /** The page drawn again with what one's own action changed. */
  const drawAgain = async () => {
    own.changed = true;
    let later = null;
    try {
      later = await route();
    } finally {
      // Still this page: it could not be drawn again, and says what changes as before. Under the question about leaving it
      // is drawn once that is answered (admin.js).
      void Promise.resolve(later?.drawn).finally(() => (own.changed = false));
    }
  };
  /** The address of a list: its view, what narrows it and the request open. */
  const addressOf = ({ tab, site, assistant, q, team, c }) => `#/inbox?${new URLSearchParams(Object.entries({ tab, site, assistant, q, ...teamInAddress(team), c }).filter(([, x]) => x))}`;
  const go = (next, quiet = false) => {
    const hash = addressOf({ ...state, ...next });
    // After one's own action the address follows without asking about leaving what is written: the page drawn again
    // keeps it (act).
    if (!quiet) location.hash = hash;
    else if (location.hash !== hash) history.pushState(null, "", hash);
  };
  const filterQuery = (everyTeam = false) => {
    const p = new URLSearchParams();
    if (site) p.set("widgetId", site);
    if (assistant) p.set("assistantId", assistant);
    if (q) p.set("q", q);
    if (team && !everyTeam) p.set("team", team);
    return p.toString();
  };
  // The counts beside the views; with only the caller's groups shown, those of every group too (`everywhere`). By the
  // page itself (`background`) asked one after the other (readAgain).
  const readCounts = async (background = null) => {
    const read = (query) => api("GET", `/conversations/counts${query ? `?${query}` : ""}`, undefined, { background }).catch(() => null);
    const mine = read(filterQuery());
    const [own, all] = await Promise.all([mine, team === "mine" ? (background ? mine.then((n) => n && read(filterQuery(true))) : read(filterQuery(true))) : null]);
    return own && { ...own, everywhere: all };
  };
  /** Whether every number had an answer. */
  const allCounted = (n) => !!n && (team !== "mine" || !!n.everywhere);
  const withFilters = (base) => [base, filterQuery()].filter(Boolean).join("&");
  // Where «← Inbox» on Quick replies goes back to: this list, with its view, channel and open request.
  try {
    sessionStorage.setItem(INBOX_LAST, location.hash);
  } catch {}

  // What the page needs, at once: the counts, the sites' and assistants' names, the hours (only for roles that may read them).
  const [counts, src, hoursView] = await Promise.all([
    readCounts(),
    sources(),
    allowed("config:read") ? api("GET", "/operator-hours").catch(() => null) : null,
    // Groups made, or a first colleague added, since the console opened: their filter and «Transfer to…» without a reload.
    me && !me.teams?.count ? api("GET", "/me").then((m) => m?.teams && Object.assign(me, { teams: m.teams, colleagues: m.colleagues }), () => null) : null,
  ]);
  // Groups made meanwhile, the caller in one of them: drawn again, on theirs.
  if (teamShown(params) !== team) {
    [carried, resolvedNote, bulkSkipped] = [carry, resolved, skipped];
    return inbox(main);
  }
  const hours = counts?.staleHours ?? 24;
  const views = VIEWS(hours);
  const view = views.find((v) => v.id === tab) ?? views[0];
  const { widgets, assistants, siteName } = src;
  const fetchPage = (after, background = null) => api("GET", `/conversations?limit=${PAGE}&${withFilters(view.query)}${after ? `&cursor=${encodeURIComponent(after)}` : ""}`, undefined, { background });
  // The request open, read with the list: its page is drawn once, whole.
  const [first, conv] = await Promise.all([
    fetchPage(),
    openId
      ? api("GET", `/conversations/${encodeURIComponent(openId)}`).catch((err) => {
          if (err?.status !== 404) throw err;
          return null;
        })
      : null,
  ]);
  // The request open keeps its row where it was (openRow), with what it is now; the others as the server gives them.
  const listKey = JSON.stringify([view.id, site, assistant, q, team]);
  /** As it was last read: a colleague may have taken it since (checkOnce). */
  let openNow = conv;
  const keepOpen = (fresh) => {
    if (!openId || openRow?.id !== openId || openRow.key !== listKey || fresh.some((c) => c.id === openId)) return fresh;
    const out = [...fresh];
    out.splice(Math.min(openRow.at, out.length), 0, openNow?.id === openId ? openNow : openRow.item);
    return out;
  };
  let items = keepOpen(first.items);
  /** When the list shown was asked for. */
  let listAskedAt = from;
  let cursor = first.nextCursor;
  const canReply = allowed("conversations:reply");

  // ------------------------------------------------------------ views (left)
  /** Chosen in the column of views: the focus stays on the choice, or on the button that opens the views in a panel. */
  const wantRail = (...selectors) => wantControl((box) => [".ib-views-btn", ...selectors.map((s) => `.ib-rail ${s}`)].map((s) => box.querySelector(s)).find(Boolean));
  /** A view's number; none when there is nothing in it, as for the channels and the groups. */
  const countOf = (v, from = counts) => from?.[v.count] || null;
  /** This list's address, with `change`. */
  const hrefOf = ({ c = null, ...change }) => addressOf({ ...state, tab: view.id, ...change, c });
  const viewLink = (v, from = counts) => {
    const n = countOf(v, from);
    const current = v.id === view.id;
    return h(
      "a",
      {
        class: `ib-view${current ? " current" : ""}${v.warn && n ? " warn" : ""}${v.urgent && n ? " urgent" : ""}`,
        href: hrefOf({ tab: v.id }),
        "aria-current": current ? "page" : "false",
        "data-view": v.id,
        title: v.hint ?? "",
        onclick: (e) => elsewhere(e) || wantRail(`[data-view="${v.id}"]`),
      },
      h("span", { class: "ib-view-name", text: v.label }),
      n === null ? null : h("span", { class: "ib-count", text: fmtNumber(n) }),
    );
  };
  // Channels (a website's widget or a messaging channel), only when there are several: those with requests waiting
  // first, then by name. Set as the page is drawn: a channel stays where the eye left it while the counts change.
  const bySite = counts?.waitingBySite ?? {};
  // Set from every request waiting: counts narrowed by an assistant or a search would set another order, so with those
  // the order is only for this page until one is drawn without them.
  const order = channelOrder(widgets, bySite, railOrder);
  if (!assistant && !q) {
    railOrder = order;
    const waits = order.filter((id) => bySite[id]);
    if (counts) railKept = new Set(waits.length ? [...railKept, ...waits] : []);
  }
  const chans = channelRail(widgets, bySite, site, CHANNELS_FEW, order, railKept);
  // The channels' numbers as last read (the refresh reads them again).
  let lastBy = bySite;
  const waitingText = (n) => tx("{0} waiting", fmtNumber(n));
  // A channel's number is of its requests waiting, in every view: said in its tip and to screen readers.
  const siteCount = (n) => (n ? h("span", { class: "ib-count quiet", title: waitingText(n), "aria-label": waitingText(n), text: fmtNumber(n) }) : null);
  // What kind of channel: a website's chat or a messaging channel.
  const kindMark = (w) =>
    h("span", { class: "ib-kind", title: w.kind === "channel" ? tx("Messaging channel") : tx("Website") }, icon(w.kind === "channel" ? "channels" : "globe"));
  const siteLink = (w, by = lastBy) =>
    h(
      "a",
      {
        class: `ib-view ib-site${w.id === site ? " current" : ""}`,
        href: hrefOf({ site: w.id === site ? "" : w.id }),
        "aria-current": w.id === site ? "true" : "false",
        "data-site": w.id,
        onclick: (e) => {
          if (elsewhere(e)) return;
          wantRail(`.ib-sites > .ib-views > [data-site="${CSS.escape(w.id)}"]`, ".ib-more > summary");
          if (!moreBox.contains(e.currentTarget)) return;
          // The list closes with the choice: a second press there is not one on what was under it.
          holdPlace(e.currentTarget)(PRESS_AGAIN_MS);
          moreSites.open = false;
        },
        title: w.id === site ? `${w.name} · ${tx("Show every channel")}` : tx("Only {0}", w.name),
      },
      kindMark(w),
      h("span", { class: "ib-view-name", dir: "auto", text: w.name }),
      siteCount(by[w.id]),
    );
  // Not in sight: the idle ones and those the column has no room for (fitChannels). The group's name then says how many
  // channels there are and opens the list of all of them. Requests that start waiting out of sight meanwhile are counted
  // on it until the page is drawn again, which brings that channel in sight.
  let behind = chans.hidden;
  const moreText = (by) => present(h("span", { class: "ib-more-name", text: tx("Channels ({0})", fmtNumber(widgets.length)) }), siteCount(behind.reduce((sum, w) => sum + (by[w.id] ?? 0), 0)));
  const moreList = h("div", { class: "ib-views" });
  const moreSearch = widgets.length > CHANNELS_FEW ? h("input", { type: "search", placeholder: tx("Search channels"), "aria-label": tx("Search channels") }) : null;
  const moreNone = h("p", { class: "ib-more-none", role: "status" });
  const moreBox = h("div", { class: "ib-more-box" }, moreSearch, moreList, moreNone);
  const moreSites = widgets.length > 1 ? h("details", { class: "ib-more", hidden: !behind.length }, h("summary", {}, ...moreText(bySite)), moreBox) : null;
  const sitesName = h("div", { class: "ib-rail-label", hidden: !!behind.length, text: tx("Channels") });
  const mine = savedViews();
  // With groups (1.0.55): everything, or only the caller's groups and the general queue. Everyone still sees all.
  // While only the caller's show, «All groups» says how many wait in all, as the menu does. What «My groups» also has is
  // said under it (1.0.56), the whole of it in its tip.
  const teamLinks = (from = counts) =>
    [["", teamWords().all], ["mine", teamWords().mine]].map(([v, label]) =>
      h(
        "a",
        {
          class: `ib-view${team === v ? " current" : ""}`,
          href: hrefOf({ team: v }),
          "aria-current": team === v ? "true" : "false",
          "data-team": v || "all",
          title: v ? teamWords().mineTip : "",
          onclick: (e) => (keepTeam(v), elsewhere(e) || wantRail(`[data-team="${v || "all"}"]`)),
        },
        h("span", { class: "ib-view-name" }, label, ...(v ? [" ", h("small", { class: "ib-view-also", text: teamWords().mineAlso })] : [])),
        v ? null : siteCount(from?.everywhere?.waiting),
      ),
    );
  const rail = h(
    "nav",
    { class: "ib-rail", "aria-label": tx("Inbox views") },
    h("div", { class: "ib-views" }, views.map((v) => viewLink(v))),
    me?.teams?.count ? h("div", { class: "ib-rail-group ib-teams" }, h("div", { class: "ib-rail-label", text: teamWords().title }), h("div", { class: "ib-views" }, teamLinks())) : null,
    widgets.length > 1
      ? h("div", { class: "ib-rail-group ib-sites" }, sitesName, moreSites, h("div", { class: "ib-views" }, chans.shown.map((w) => siteLink(w))))
      : null,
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
                h("a", { class: "ib-view", href: addressOf(v), dir: "auto", text: v.name }),
                h("button", { class: "ib-x", type: "button", "aria-label": tx("Remove the view {0}", v.name), text: "×", onclick: () => (storeViews(mine.filter((_, j) => j !== i)), route()) }),
              ),
            ),
          ),
        )
      : null,
    // First: whether I count as available for visitors (1.0.55), for those who answer.
    h("div", { class: "ib-rail-foot" }, canReply ? presenceBox() : null, alertsBox(), staleSetting(hours), canReply ? footRow("a", { href: "#/replies" }, "actions", tx("Quick replies")) : null),
  );

  // ------------------------------------------------------------ list (middle)
  const list = h("div", { class: "ib-list", role: "list" });
  const nodes = new Map();
  /** Rows no longer in the list, kept where they are while someone's hand is at it (arrange). */
  const gone = new Set();
  // Each request picked, with how it was handled when picked (1.0.55): a bulk close sends that, so one that changed
  // hands before the close was asked stays as it is and is named, even when a refresh drew the change on its row.
  const selected = new Map();
  const emptyText = filtered
    ? tx("Nothing here with these filters.")
    : view.id === "waiting"
      ? tx("Nobody is waiting. Requests appear here as soon as someone asks for a person.")
      : view.id === "unanswered"
        ? tx("Every request has been taken within {0} hours.", fmtNumber(hours))
        : tx("No requests here.");
  // Nobody waits for the caller's groups (1.0.56), or nobody for that long, while others do elsewhere: said, with the way there.
  // The same in every view and with filters: an empty list says that only the caller's groups were looked at. «Mine» has
  // every request the caller handles, whatever its group, so nothing is left out there.
  const nobody = team === "mine" && (view.id !== "mine" || !filtered);
  const offices = me?.teams?.label === "offices";
  const nobodyText = () => {
    if (view.id === "mine") return offices ? tx("You are not handling any request, in any office.") : tx("You are not handling any request, in any group.");
    if (filtered) return offices ? tx("Nothing for your offices with these filters.") : tx("Nothing for your groups with these filters.");
    if (view.id === "waiting") return offices ? tx("Nobody is waiting for your offices.") : tx("Nobody is waiting for your groups.");
    if (view.id === "unanswered") return offices ? tx("Nobody has been waiting over {0} h for your offices.", fmtNumber(hours)) : tx("Nobody has been waiting over {0} h for your groups.", fmtNumber(hours));
    if (view.id === "active") return offices ? tx("No request in progress for your offices.") : tx("No request in progress for your groups.");
    return offices ? tx("No request resolved in the last 30 days for your offices.") : tx("No request resolved in the last 30 days for your groups.");
  };
  const others = nobody ? h("a", { class: "btn", href: hrefOf({ team: "" }), onclick: () => keepTeam("") }) : null;
  const drawOthers = (from) => {
    if (!others) return;
    const n = from?.everywhere && countOf(view, from.everywhere);
    others.hidden = !n;
    others.textContent = `${teamWords().all} (${fmtNumber(n ?? 0)})`;
  };
  drawOthers(counts);
  const empty = h(
    "p",
    { class: "ib-empty" },
    h("span", { text: nobody ? nobodyText() : emptyText }),
    others,
  );
  const more = h("button", { class: "btn ghost", type: "button", style: "margin:8px auto;display:flex", text: tx("Load more"), hidden: true });
  const staleMs = hours * 3600_000;
  // Ticked to be taken over or resolved together: in the views where that can be done.
  const pickable = canReply && view.id !== "resolved";
  let lastPicked = null;
  // On a touch screen, which has no pointer to show a row's tick box, the rows have none until «Select» asks for them
  // (inbox.css); then a tap anywhere on a row ticks it, and «×» ends it.
  let picking = false;
  // Those ticked were just handled together: the page drawn with that starts with none.
  let handled = false;
  const pickButton = pickable
    ? h("button", { class: "btn ghost ib-pick", type: "button", "aria-pressed": "false", "aria-label": tx("Select"), title: tx("Select"), onclick: () => (picking ? clearPicked() : pick(true)) }, icon("pick"), h("span", { text: tx("Select") }))
    : null;
  const pick = (on, focus = on) => {
    picking = on;
    list.classList.toggle("picking", on);
    pickButton.setAttribute("aria-pressed", String(on));
    pickButton.classList.toggle("on", on);
    drawBulk();
    if (focus) list.querySelector(".ib-check")?.focus({ preventScroll: true });
  };
  const bulkBar = h("div", { class: "ib-bulk", hidden: true });
  /** What the bar was drawn for: the same ones, and it stays as it is, with the focus on its buttons. */
  let bulkFor = "";
  const drawBulk = () => {
    const ids = [...selected.keys()];
    const now = `${picking} ${ids.join()}`;
    if (now === bulkFor) return;
    bulkFor = now;
    bulkBar.hidden = !ids.length && !picking;
    if (bulkBar.hidden) return bulkBar.replaceChildren();
    const focused = [...bulkBar.children].indexOf(document.activeElement);
    const each = async (button, fn, done, list = ids) =>
      busy(button, async () => {
        const letGo = holdPlace(button);
        let ok = 0;
        const failed = [];
        // The open request may be one of them.
        own.acts++;
        for (const id of list) {
          try {
            // false: left out on purpose (not counted, not a failure).
            if ((await fn(id)) !== false) ok++;
          } catch (err) {
            failed.push(errorText(err));
          }
        }
        selected.clear();
        handled = true;
        checkWaitingNow();
        toast(done(ok));
        if (failed.length) showError(failed[0]);
        try {
          await drawAgain();
        } finally {
          own.acts--;
          handled = false;
          letGo(PRESS_AGAIN_MS);
        }
      });
    const parts = present(
      h("span", { class: "ib-bulk-n", text: tx("Selected: {0}", fmtNumber(ids.length)) }),
      pickable
        ? h("button", {
            class: "btn",
            type: "button",
            disabled: !ids.length,
            text: tx("Take over"),
            onclick: (e) => each(e.currentTarget, (id) => api("POST", `/conversations/${encodeURIComponent(id)}/assign`, {}), (n) => tx("{0} taken over.", fmtNumber(n))),
          })
        : null,
      pickable
        ? h("button", {
            class: "btn",
            type: "button",
            disabled: !ids.length,
            text: tx("Resolve"),
            onclick: async (e) => {
              const b = e.currentTarget;
              // How each one was handled when it was picked (1.0.55): the server closes only those still so, under the
              // request's lock, so one a colleague or a key took over, or one that changed otherwise, stays as it is and is named.
              const picked = new Map(selected);
              const seen = new Map(items.map((c) => [c.id, c]));
              // A reply not sent goes with its request; the one open keeps it in its box.
              const unsent = ids.filter((id) => id !== openId && draftOf(id)).length;
              const question = ask(plural(ids.length, tx("Close {0} request?"), tx("Close {0} requests?")), fmtNumber(ids.length));
              if (unsent) question.rest = [question.rest, plural(unsent, tx("Your reply not sent will be deleted."), tx("Your {0} replies not sent will be deleted.", fmtNumber(unsent)))].filter(Boolean).join(" ");
              if (!(await confirmAction(question, tx("Resolve"), { danger: false }))) return;
              const taken = [];
              const close = async (id) => {
                const c = seen.get(id);
                const assignment = picked.get(id);
                try {
                  // Never without what this page read: the server would refuse it.
                  if (!assignment) throw Object.assign(new Error("changed"), { status: 409, details: { reason: "request_changed" } });
                  await api("POST", `/conversations/${encodeURIComponent(id)}/release`, { resolve: true, ifAssignment: assignment });
                  if (id !== openId) dropDraft(id);
                } catch (err) {
                  const reason = err?.status === 409 ? err.details?.reason : null;
                  if (reason !== "already_handled" && reason !== "request_changed" && reason !== "refresh") throw err;
                  taken.push({ c: c ?? { id }, reason });
                  bulkSkipped = { titles: taken.map((x) => `«${titleText(x.c)}»`), taken: taken.every((x) => x.reason === "already_handled") };
                  return false;
                }
              };
              each(b, close, (n) => tx("{0} closed.", fmtNumber(n)), ids);
            },
          })
        : null,
      h("button", { class: "btn ghost ib-bulk-x", type: "button", "aria-label": tx("Clear selection"), title: tx("Clear selection"), text: "×", onclick: clearPicked }),
    );
    bulkBar.replaceChildren(...parts);
    if (focused >= 0) bulkBar.children[focused]?.focus({ preventScroll: true });
  };
  // «×»: nothing ticked any more, and the focus back on the last tick, or on «Select».
  const clearPicked = () => {
    selected.clear();
    for (const el of list.querySelectorAll(".ib-item.picked")) {
      el.classList.remove("picked");
      el.querySelector(".ib-check").checked = false;
    }
    if (!picking) {
      drawBulk();
      return lastPicked?.focus({ preventScroll: true });
    }
    pick(false);
    pickButton.focus({ preventScroll: true });
  };
  // The titles more than one row of the list has.
  let twins = new Set();
  const itemOf = (c) => {
    let el = nodes.get(c.id);
    if (!el) {
      const check = h("input", { type: "checkbox", class: "ib-check", "aria-label": tx("Select") });
      check.onchange = () => {
        // The row as drawn now, not as it was when its row was made.
        if (check.checked) selected.set(c.id, (items.find((x) => x.id === c.id) ?? c).assignment);
        else selected.delete(c.id);
        el.classList.toggle("picked", check.checked);
        lastPicked = check;
        drawBulk();
      };
      const open = h("a", { class: "ib-open", href: "#" });
      // Opened from the list (by click or Enter): the conversation's heading takes the focus.
      open.addEventListener("click", () => picking || wantFocus("heading"));
      // While choosing, a row is ticked and not opened, by Enter on its link too; the focus goes to its box.
      const tickRow = (e) => {
        if (!picking || e.target === check) return;
        e.preventDefault();
        check.focus({ preventScroll: true });
        check.click();
      };
      el = h("div", { class: "ib-item", role: "listitem", "data-id": c.id, onclick: tickRow }, pickable ? check : null, open);
      nodes.set(c.id, el);
    }
    const open = el.querySelector(".ib-open");
    open.href = hrefOf({ c: c.id });
    el.classList.toggle("current", c.id === openId);
    el.classList.toggle("is-gone", gone.has(c.id));
    if (gone.has(c.id)) el.title = tx("No longer in this list");
    else el.removeAttribute("title");
    if (c.id === openId) open.setAttribute("aria-current", "true");
    else open.removeAttribute("aria-current");
    const check = el.querySelector(".ib-check");
    if (check) {
      check.setAttribute("aria-label", tx("Select: {0}", titleText(c)));
      check.disabled = gone.has(c.id);
    }
    // In the waiting views, how long the request has waited (see waitedSince); elsewhere, while somebody has it, how long
    // the person has waited for an answer, else the last activity.
    const since = (view.id === "waiting" || view.id === "unanswered") && c.waitingSince ? waitedSince(c) : null;
    const waits = since ? null : answerWait(c);
    const age = since ? Date.now() - Date.parse(since) : waits;
    // The minutes after the first hour are in its tip: the title keeps the room.
    const time = waits > HOUR ? fmtElapsed(waits - (waits % HOUR)) : age !== null ? fmtElapsed(age) : shortWhen(c.updatedAt);
    const late = age !== null && age > staleMs ? tx("Unanswered over {0} h", fmtNumber(hours)) : null;
    const timeTip = (
      since
        ? [tx("Waiting since {0}", fmtDate(since)), late]
        : waits
          ? [tx("Waiting for an answer for {0}, since {1}", fmtElapsed(waits), fmtDate(c.unansweredSince)), late, `${tx("Last activity")}: ${fmtDate(c.updatedAt)}`]
          : [fmtDate(c.updatedAt), waitedText(c)]
    )
      .filter(Boolean)
      .join(" · ");
    // In the list's short form (a time today, a day this year), as the row's time: with who closed it, the whole date
    // would be cut; the whole text is its tip.
    const ended = since ? null : endedText(c, shortWhen);
    // The request open that ended keeps its row where it was (openRow), as tall as it was.
    const endsHere = !!ended && view.id !== "resolved" && c.id === openId;
    const from = fromText(src, c);
    // Where it came from, only where the list can hold more than one (1.0.54): with a channel or an assistant chosen,
    // or only one of them, the same name on every row is noise.
    const chanName = !site && widgets.length > 1 ? (src.siteName.get(c.widgetId) ?? "") : "";
    // A person on a channel (1.0.52): who writes is the row's name, as in a messaging app, with the channel's mark; the
    // request (or the first question) goes below. Those who may not see who it is read the question, as for anyone else.
    const person = c.channel && (c.channel.name || c.channel.address) ? personLabel(c.channel) : null;
    const title = person ?? titleText(c);
    // The reason for the request, unless it only repeats the title above it: then who asked.
    const reason = c.handoffReason && !repeats(c.handoffReason, c.title) ? maskedText(c.handoffReason) : null;
    // Two rows with the same title: who asked before the reason, where it is known.
    const asker = reason && !person && c.subjectKind !== "anonymous" && twins.has(titleText(c)) ? subjectText(c) : null;
    const second = [asker, reason ?? (person ? titleText(c) : subjectText(c))].filter(Boolean).join(" · ");
    // One's own reply, written and not sent; in the request open the reply box shows it.
    const draft = c.id !== openId && !!draftOf(c.id);
    const mark = rowMark(c);
    // Who handles it, or how it ended while it was open here, before what was asked: on a line of its own it would make the
    // row taller than the others, and the rows under it would move. Not «You» in Mine or beside one's own draft, nor beside
    // a mark that names them.
    const holder = c.mode === "human" && !((view.id === "mine" || draft) && isMine(c)) && !mark?.matches(".ib-unopened") ? holderName(c) : null;
    const key = JSON.stringify([c.requestNumber ?? null, draft, mark?.textContent, mark?.title, holder, c.assignee?.fullName, timeTip, endsHere, asker, c.title, c.handoffReason, c.subjectId, c.mode, c.assignee?.name, time, ended, !!c.handoffOutsideHours, !!c.handoffContact, from, chanName, c.channel ?? null, c.team?.name ?? null]);
    if (el.dataset.key !== key) {
      el.dataset.key = key;
      const line1 = h(
        "span",
        { class: "ib-line1" },
        // Two lines, then «…»: the whole text is its tip.
        // A person on a channel with no name: «Person on Telegram», and their id in the tip.
        h("span", { class: "ib-title", dir: "auto", title: person && personAddress(c.channel) && personAddress(c.channel) !== title ? `${title} · ${personAddress(c.channel)}` : title, text: title }),
        // Where the wait takes the last activity's place, and grows, it keeps the room of the longest one: the title beside
        // it never wraps anew. A clock before it: «2 min» alone reads as two minutes ago, among times of day. Over its time:
        // by another sign, with its words in the tip.
        h(
          "span",
          { class: `ib-time${waits ? " waits" : ""}${late ? " late" : ""}`, title: timeTip, "data-widest": inCharge ? LONGEST_WAIT : null },
          waits
            ? [h("span", { class: "sr-only", text: tx("Waiting for {0}", fmtElapsed(waits)) }), h("span", {}, late ? sign("late", late) : icon("hours"), h("span", { "aria-hidden": "true", text: time }))]
            : [late ? sign("late", late) : null, time],
        ),
      );
      const line2 = h(
        "span",
        // An anonymous person's full id in the tip, to tell two of them apart.
        { class: "ib-line2", dir: "auto", title: reason || c.channel || c.subjectKind !== "anonymous" ? second : `${second} · ${c.subjectId}` },
        // Its number, as colleagues say it: first, so that it is never cut.
        c.requestNumber ? [h("span", { class: "ib-no", text: numberText(c.requestNumber) }), " "] : null,
        draft ? h("span", { class: "badge warn as-is ib-draft", title: tx("Your reply, not sent yet. It is kept while this page is open."), text: tx("Draft") }) : null,
        // One's own filled, a colleague's by name: told apart before they are read.
        holder ? h("span", { class: `badge as-is ib-by ${isMine(c) ? "ib-own" : "ok"}`, dir: "auto", title: c.assignee?.fullName ?? c.assignee?.name ?? holder, text: holder }) : null,
        endsHere ? h("span", { class: `${endedBadge(c)} ib-by`, title: endedText(c), text: ended }) : null,
        mark,
        // The channel's mark before what they asked: the name above keeps the whole width.
        c.channel ? h("span", { class: "ib-chan", text: channelName(c.channel.provider) }) : null,
        h("span", { class: "ib-said", dir: "auto", text: second }),
      );
      const group = c.team ? h("span", { class: "badge ib-team", title: `${teamWords().one}: ${c.team.name}`, dir: "auto", text: c.team.name }) : null;
      // The third line only when it has something to say; it wraps rather than running past the column.
      const third = present(
        // The channel, its mark and name as one, on a line of its own (the assistant is in its tip and in the
        // conversation's header); how it ended and the wait go below.
        // Its group (1.0.55), when it has one, on the same line: a row with a group is as tall as one without.
        chanName ? h("span", { class: "ib-from", title: from }, siteDot(c.widgetId), h("span", { class: "ib-from-site", dir: "auto", text: chanName }), group) : group,
        // Cut with «…» where the column is narrow (a tablet with larger text): whole in its tip, as the title and reason.
        ended && !endsHere ? h("span", { class: endedBadge(c), title: endedText(c), text: ended }) : null,
        // How long the person waited, on a request that ended without anyone joining (1.0.47).
        ended && !endsHere && waitedText(c) ? h("span", { class: "ib-waited", title: waitedText(c), text: waitedText(c) }) : null,
        // The person left an e-mail or a phone (1.0.49): the team gets back to them. The most useful badge, shown first.
        c.handoffContact ? h("span", { class: "badge warn", text: c.channel && !c.handoffContact.email && !c.handoffContact.phone ? tx("Request left") : tx("Contact left") }) : null,
        c.handoffOutsideHours ? h("span", { class: "badge", text: tx("Left outside hours") }) : null,
      );
      open.replaceChildren(h("span", { class: "ib-text" }, line1, line2), ...(third.length ? [h("span", { class: "ib-line3" }, third)] : []));
    }
    return el;
  };
  /** Scrolls `box`, and nothing else, until `el` is in its sight. */
  const intoSight = (box, el) => {
    if (!el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 12;
    else if (r.top < b.top) box.scrollTop -= b.top - r.top + 12;
  };
  let openInSight = !!openId;
  // Only the browser knows where a text wraps: each row's lines are counted once drawn, and again when the column's width or
  // the fonts change. The same list drawn again (a refresh, one's own action) keeps them: who handles a request, or a wait
  // of one figure more, makes no row taller, and the rows under it do not move.
  const keepLines = () => {
    const width = list.clientWidth;
    const rows = [...nodes].map(([id, el]) => ({ id, el, title: el.querySelector(".ib-title"), text: el.querySelector(".ib-text") }));
    if (!rows.length || !width) return;
    const height = parseFloat(getComputedStyle(rows[0].title).lineHeight);
    // By width: a page being drawn can have another for a moment.
    if (listLines?.key !== listKey) listLines = { key: listKey, at: new Map() };
    const known = `${width} ${height}`;
    const again = listLines.at.has(known);
    if (!again) listLines.at.set(known, new Map());
    const of = listLines.at.get(known);
    const lines = (el) => Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
    const fresh = rows.filter((r) => !of.has(r.id));
    for (const { el, text } of fresh) {
      for (const name of ["--title-lines", "--text-lines"]) el.style.removeProperty(name);
      text.classList.remove("short");
    }
    for (const r of fresh) of.set(r.id, { title: lines(r.title), text: 1 });
    // Free to take two lines while counted, and without the marks before it that go once read or sent: they make no row
    // taller and leave no empty line; on one line the text gives way to them.
    const free = fresh.filter((r) => of.get(r.id).title === 1);
    for (const { text } of free) text.classList.add("short", "bare");
    for (const { id, text } of free) of.get(id).text = lines(text.querySelector(".ib-line2"));
    for (const { text } of free) text.classList.remove("bare");
    for (const { id, el, text } of rows) {
      text.classList.toggle("short", of.get(id).text > 1);
      el.style.setProperty("--title-lines", of.get(id).title);
      el.style.setProperty("--text-lines", of.get(id).text);
    }
    // Beside a mark, the text has the room left on the line.
    const said = rows.map(({ text }) => text.querySelector(".ib-said"));
    const unseen = said.map(noRoom);
    said.forEach((el, i) => el.classList.toggle("ib-unseen", unseen[i]));
    // Counted before the fonts were there: counted again with them.
    if (!again && document.fonts?.status === "loading") document.fonts.ready.then(() => ((listLines = null), keepLines()));
  };
  let listWidth = 0;
  new ResizeObserver(() => {
    if (list.clientWidth !== listWidth) {
      listWidth = list.clientWidth;
      keepLines();
    }
    // The request open stays in sight when the list gets lower (the page shown after another, a smaller window), unless
    // the person has scrolled away from it.
    if (openInSight) intoSight(list, nodes.get(openId));
  }).observe(list);
  // The request waiting longest, a press away: in the pane with nothing open, and in the head of the lists of what people
  // handle, there also with a request open and on a phone. Drawn with the list. One link each, its address changed in
  // place: the focus stays on it across refreshes.
  const inCharge = view.id === "mine" || view.id === "active";
  const oldestLink = h("a", { class: "btn primary", onclick: () => wantFocus("heading"), text: tx("Open the one waiting longest") });
  const nextLink = inCharge ? h("a", { class: "btn ghost ib-next", title: tx("Open the one waiting longest"), "aria-label": tx("Open the one waiting longest"), onclick: () => wantFocus("heading") }, icon("hours")) : null;
  const oldestSlot = h("p", { class: "ib-oldest" }, oldestLink);
  // With no request in the list, the list says so and this side stays empty: the same is not said twice.
  const none = h("div", { class: "ib-none" }, icon("inbox"), h("p", { text: tx("Choose a request on the left.") }), oldestSlot);
  const longestWait = () => {
    if (view.id === "waiting" || view.id === "unanswered") return items[0];
    // Requests somebody has go by their last change: here the one whose person waits longest, once the list is read whole;
    // the one already open is passed over.
    if (!inCharge || cursor) return null;
    return items.filter((c) => c.id !== openId && !gone.has(c.id) && answerWait(c)).sort((a, b) => Date.parse(a.unansweredSince) - Date.parse(b.unansweredSince))[0];
  };
  const drawOldest = () => {
    const oldest = longestWait();
    for (const link of present([oldestLink, nextLink])) if (oldest) link.href = hrefOf({ c: oldest.id });
    oldestSlot.hidden = !oldest;
    if (nextLink) nextLink.hidden = !oldest;
    none.hidden = !items.length;
  };
  const drawList = () => {
    const focused = [...nodes].find(([, el]) => el.contains(document.activeElement))?.[0];
    items = items.map((c) => readSince(c, listAskedAt));
    const titles = items.map(titleText);
    twins = new Set(titles.filter((t, i) => titles.indexOf(t) !== i));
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
    // Nothing in the view and nothing that narrows it: no search and no filters over it until a request comes. Not while
    // someone is using them.
    const used = searched || !filters.hidden || filtersButton === document.activeElement;
    listPane.classList.toggle("ib-bare", !items.length && !filtered && !used);
    keepLines();
    more.hidden = !cursor;
    if (pickButton) pickButton.hidden = !items.length;
    if (picking && !items.length) pick(false);
    drawBulk();
    drawOldest();
    const place = openId ? items.findIndex((c) => c.id === openId) : -1;
    if (place >= 0) openRow = { id: openId, key: listKey, at: place, item: items[place] };
    if (focused && nodes.has(focused) && !nodes.get(focused).contains(document.activeElement)) nodes.get(focused).querySelector(".ib-open")?.focus({ preventScroll: true });
  };
  own.read = () => list.isConnected && drawList();
  let kept = null;
  more.onclick = safely(async () => {
    arrange(true);
    const page = await fetchPage(cursor);
    const known = new Set(items.map((c) => c.id));
    items = [...items, ...page.items.filter((c) => !known.has(c.id))];
    cursor = page.nextCursor;
    drawList();
    // A round asked before has the list without them.
    kept?.drop();
  });

  // Search and filters: the search always there, the rest behind «Filters».
  const search = h("input", { type: "search", class: "ib-search", value: q, placeholder: tx("Search requests"), "aria-label": tx("Search requests") });
  // In use since the focus was on it, on this page or on the one it was drawn from.
  let searched = !!focusNext?.typing;
  search.addEventListener("focus", () => (searched = true));
  let typing;
  /** What narrows the list in the address now: ahead of this page while the next one is read. */
  const asked = () => {
    if (!location.hash.startsWith("#/inbox")) return { q };
    const p = new URLSearchParams(location.hash.split("?")[1] ?? "");
    return { tab: p.get("tab") ?? "waiting", site: p.get("site") ?? "", assistant: p.get("assistant") ?? "", q: p.get("q") ?? "", team: teamShown(p) };
  };
  /** The list with `change`, on top of what was chosen and typed before it. */
  const narrowTo = (change) => {
    clearTimeout(typing);
    search.dataset.asked = search.value;
    go({ ...asked(), q: search.value.trim(), ...change, c: null });
  };
  const find = () => {
    clearTimeout(typing);
    if (search.value.trim() === asked().q) return;
    // What is typed while the list is read goes on in the page drawn with it, with the cursor.
    wantControl((box) => box.querySelector(".ib-search"), search);
    narrowTo({});
  };
  const findSoon = () => {
    clearTimeout(typing);
    typing = setTimeout(() => search.isConnected && find(), 400);
  };
  onTyped(search, { soon: findSoon, now: find, stop: () => clearTimeout(typing) });
  const saveName = h("input", { placeholder: tx("Name of the view"), maxlength: 40, "aria-label": tx("Name of the view") });
  const saveView = h(
    "form",
    { class: "row", hidden: true, onsubmit: (e) => {
      e.preventDefault();
      const name = saveName.value.trim();
      if (!name) return saveName.focus();
      const others = savedViews().filter((v) => v.name !== name);
      // Said «saved» only once it is: a view past the limit, or one the browser refuses, keeps the name typed.
      if (others.length >= VIEWS_MAX) {
        toast(tx("You have {0} views: remove one before saving another.", VIEWS_MAX), { tone: "warn" });
        return saveName.focus();
      }
      if (!storeViews([...others, { name, tab: view.id, site, assistant, q, team }])) {
        toast(tx("The view could not be saved: this browser keeps no more data for the console."), { tone: "warn" });
        return saveName.focus();
      }
      toast(tx("View saved."));
      route();
    } },
    saveName,
    h("button", { class: "btn primary", type: "submit", text: tx("Save") }),
  );
  // Closed until asked for (1.0.54), active filters or not: «Filters (1)» says one is on, and the channel chosen is
  // marked in the column of views. Over the list, which does not move. Once opened it stays open while the page changes with
  // what is chosen in it, until a click elsewhere or Escape.
  const filters = h(
    "div",
    { class: "filters ib-filters", hidden: !filtersOpen },
    ...sourceSelects(src, { site, assistant }, (change) => choose(change), { channels: true }),
    filtered ? h("button", { class: "btn ghost", type: "button", text: tx("Save as a view"), onclick: () => ((saveView.hidden = false), saveName.focus()) }) : null,
    filtered ? h("button", { class: "btn ghost", type: "button", text: tx("Clear filters"), onclick: () => (wantControl((box) => box.querySelector(".ib-filters-btn")), (search.value = ""), narrowTo({ site: "", assistant: "" })) }) : null,
    saveView,
  );
  const choose = (change) => {
    const at = [...filters.querySelectorAll("select")].indexOf(document.activeElement);
    wantControl((box) => box.querySelectorAll(".ib-filters select")[at] ?? box.querySelector(".ib-filters-btn"));
    narrowTo(change);
  };
  const filterCount = [site, assistant].filter(Boolean).length;
  const filtersControl = filterPanel(filters, { count: filterCount, open: filtersOpen, onShow: (open) => (filtersOpen = open), cls: "ib-filters-btn" });
  const filtersButton = widgets.length > 1 || assistants.length > 1 || filterCount ? filtersControl.button : null;
  const listTitle = h("h2", { text: view.heading ?? view.label });
  const n = countOf(view);
  const listCount = h("span", { class: "muted", hidden: n === null || n === undefined, text: n === null || n === undefined ? "" : fmtNumber(n) });
  // The caller's groups, named and removable here where the views are behind the list's title (a narrower window,
  // inbox.css). The filters chosen are counted by their button, as on every page: nothing comes between it and its panel.
  const teamChip =
    team === "mine"
      ? h(
          "span",
          { class: "ib-chip", title: teamWords().mineTip },
          h("span", { dir: "auto", text: teamWords().mine }),
          h("button", { type: "button", class: "ib-chip-x", title: teamWords().all, "aria-label": teamWords().all, text: "×", onclick: () => (keepTeam(""), wantControl((box) => box.querySelector(".ib-views-btn") ?? box.querySelector(".ib-view.current")), narrowTo({ team: "" })) }),
        )
      : null;
  // Requests that came in since the last refresh (tick): their rows lit up a moment, and a way to them when they land out
  // of sight (in «Waiting», at the end: the longest waiting first). The way goes once the row is in sight.
  const newPill = h("button", { class: "btn ib-newpill", type: "button", hidden: true });
  let newRow = null;
  const inSight = (el) => {
    const b = el.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    return b.top < Math.min(box.bottom, innerHeight) && b.bottom > Math.max(box.top, 0);
  };
  newPill.addEventListener("click", () => {
    arrange(true);
    newRow?.scrollIntoView({ block: "nearest" });
    newRow?.querySelector(".ib-open")?.focus({ preventScroll: true });
    newPill.hidden = true;
  });
  const seen = () => {
    if (!list.isConnected) return removeEventListener("scroll", seen);
    if (!newPill.hidden && newRow && (!newRow.isConnected || inSight(newRow))) newPill.hidden = true;
  };
  list.addEventListener("scroll", seen, { passive: true });
  addEventListener("scroll", seen, { passive: true });
  const pillText = (n, up) =>
    (newPill.textContent = up
      ? plural(n, tx("{0} new request ↑", fmtNumber(n)), tx("{0} new requests ↑", fmtNumber(n)))
      : plural(n, tx("{0} new request ↓", fmtNumber(n)), tx("{0} new requests ↓", fmtNumber(n))));
  const showNew = (ids) => {
    const rows = ids.map((cid) => nodes.get(cid)).filter(Boolean);
    for (const r of rows) {
      r.classList.remove("ib-new");
      void r.offsetWidth;
      r.classList.add("ib-new");
    }
    const out = rows.filter((r) => !inSight(r));
    newRow = out[0] ?? rows[0] ?? null;
    newPill.hidden = !out.length;
    if (out.length) pillText(out.length, newRow.getBoundingClientRect().top < list.getBoundingClientRect().top);
  };
  const resolvedBox = resolved
    ? h("div", { class: "notice ok ib-resolved", role: "status", tabindex: "-1" }, h("span", { dir: "auto", text: tx("Request resolved: {0}.", resolved.title) }), " ", h("a", { href: `#/inbox?${new URLSearchParams({ tab: "resolved", c: resolved.id })}`, text: tx("Open") }))
    : null;
  const listPane = h(
    "section",
    { class: "ib-listpane", "aria-label": view.heading ?? view.label },
    h(
      "div",
      { class: "ib-listhead" },
      // The notices first: what comes and goes under them (the search, with the first request) moves none of them.
      ...present(outsideHoursBanner(hoursView, new Date(), { short: true })),
      alertsOffer(),
      resolvedBox,
      skipped
        ? h(
            "div",
            { class: "notice warn ib-skipped", role: "status" },
            skipped.taken ? tx("Not resolved, a colleague took them over meanwhile: {0}.", skipped.titles.join(", ")) : tx("Not resolved, they changed meanwhile: {0}.", skipped.titles.join(", ")),
          )
        : null,
      // What the actions for the requests ticked stand in for; the notices over it stay.
      h("div", { class: "ib-listtop" }, h("div", { class: "ib-listtitle" }, listTitle, listCount, nextLink, filtersButton, pickButton, alertsButton()), search, teamChip ? h("div", { class: "ib-chips" }, teamChip) : null, filters, bulkBar),
    ),
    list,
    more,
    newPill,
  );
  drawList();

  // ------------------------------------------------------------ conversation (right)
  const pane = h("section", { class: "ib-pane", "aria-label": tx("Conversation") });
  const box = h("div", { class: `ib${openId ? " has-open" : ""}` }, rail, listPane, pane);
  // A narrower window has no room for a column of views (1.0.56): the list's title is a button with the view's name and
  // number that opens them in a panel over the page (a popover: a click elsewhere closes it, and so does Escape, with the
  // focus back on the button). A choice in it closes it at once; the switch stays under the finger. The same limit as inbox.css.
  const inPanel = matchMedia("(width<1280px),(width<75em)");
  const viewsButton = h("button", { class: "ib-views-btn", type: "button", title: tx("Inbox views"), "aria-expanded": "false" }, h("span", { class: "ib-views-name", text: view.heading ?? view.label }));
  // A double click opens the panel, once.
  viewsButton.addEventListener("click", (e) => e.detail > 1 && e.preventDefault());
  const placeViews = () => {
    const had = document.activeElement === viewsButton;
    if (inPanel.matches) {
      rail.popover = "auto";
      viewsButton.popoverTargetElement = rail;
      viewsButton.append(listCount);
      listTitle.replaceChildren(viewsButton);
    } else {
      rail.popover = null;
      rail.removeAttribute("style");
      listTitle.replaceChildren(view.heading ?? view.label);
      listTitle.after(listCount);
      if (had) rail.querySelector(".ib-view.current")?.focus({ preventScroll: true });
    }
  };
  let placed = inPanel.matches;
  placeViews();
  new ResizeObserver(() => {
    if (placed === inPanel.matches) return;
    placed = inPanel.matches;
    placeViews();
  }).observe(box);
  // Its size is known once it is open: placed then, and drawn from the next frame.
  rail.addEventListener("beforetoggle", (e) => {
    if (e.newState === "open") rail.style.visibility = "hidden";
  });
  // In a low window the panel covers the button it opens from: the second press of a double click there lands on a view,
  // and chooses none. Only a press that begins in the panel counts.
  let pressed = false;
  rail.addEventListener("mousedown", (e) => (pressed ||= e.detail < 2), true);
  rail.addEventListener("toggle", (e) => {
    const open = e.newState === "open";
    pressed = false;
    viewsButton.setAttribute("aria-expanded", String(open));
    rail.style.maxHeight = "";
    if (!open) return;
    fitChannels();
    placeMenu(rail, viewsButton.getBoundingClientRect(), { start: true });
    // The list of every channel opens in its place: the panel grows down to the window's edge, no further, and scrolls inside.
    rail.style.maxHeight = `${Math.floor(innerHeight - 8 - rail.getBoundingClientRect().top)}px`;
    rail.style.visibility = "";
    rail.querySelector(".ib-view.current")?.focus({ preventScroll: true });
  });
  rail.addEventListener(
    "click",
    (e) => {
      if (!inPanel.matches) return;
      if (e.detail > 1 && !pressed) {
        e.preventDefault();
        e.stopPropagation();
      } else if (e.target.closest("a, button.ib-foot-link")) rail.hidePopover();
    },
    true,
  );
  main.append(box);
  filtersControl.listen();
  // What was chosen or typed on the page before: the focus stays there, and what was typed since goes on. Being typed on a
  // page still on screen, it does however long the list took to read.
  const wanted = focusNext?.find && (focusNext.typing?.isConnected || Date.now() - focusNext.at < 5000) ? focusNext : null;
  if (wanted)
    whenShown(box, () => {
      if (focusNext !== wanted) return;
      focusNext = null;
      const to = wanted.find(box);
      // Gone somewhere else meanwhile: the focus is left there.
      const from = wanted.typing;
      if (!to || (from && lastFocused !== from)) return;
      to.focus({ preventScroll: true });
      // Nothing typed since, and the address has other words (Back while the list was read): those.
      if (!from || (from.value === from.dataset.asked && from.value.trim() !== q)) return;
      to.value = from.value;
      to.setSelectionRange(from.selectionStart, from.selectionEnd, from.selectionDirection);
      if (to.value.trim() !== q) findSoon();
    });
  // The same list with the same request open, or none any more: what is ticked in it by the time this page shows stays ticked,
  // each with how it was handled when it was ticked; the open one, whose change is on screen, with how it is now.
  const before = listNow?.key === listKey && listNow.list.isConnected && (!openId || openId === listNow.openId) ? listNow : null;
  whenShown(box, () => {
    const ticks = before?.ticks();
    listNow = { key: listKey, list, openId, ticks: () => (handled ? null : { picking, selected }) };
    if (!ticks || !pickable) return;
    for (const [id, how] of ticks.selected) {
      const row = nodes.get(id);
      if (!row) continue;
      selected.set(id, id === openId ? (conv ?? items.find((c) => c.id === id)).assignment : how);
      row.classList.add("picked");
      row.querySelector(".ib-check").checked = true;
    }
    if (ticks.picking && items.length) pick(true, false);
    else drawBulk();
  });
  // On a phone the page scrolls, not the list: back from a request, the list is where it was left, its row in sight.
  const phone = matchMedia("(max-width:900px)");
  const left = paneNow?.id;
  if (!openId && phone.matches && document.querySelector("main > .page:not(.pending) .ib.has-open"))
    whenShown(box, () => {
      scrollTo(0, listRead?.key === listKey ? (listRead.page ?? 0) : 0);
      // The browser's own Back too: the focus on the row of the request left.
      if (left && !focusNext && !resolvedBox) nodes.get(left)?.querySelector(".ib-open").focus({ preventScroll: true });
      const row = list.querySelector(".ib-item:focus-within") ?? null;
      if (row && !inSight(row)) row.scrollIntoView({ block: "center" });
    });
  // Resolved from its page: the focus on what says so (it was left on the page), with **Open** next.
  if (resolvedBox) focusWhenShown(resolvedBox, () => {});
  // The list is drawn anew with the page: it stays where it was read, with the request open (from a link, say) in sight,
  // before the page shows, so no row moves under the pointer.
  const placeList = () => {
    keepLines();
    if (listRead?.key === listKey) list.scrollTop = listRead.top;
    if (openId) intoSight(list, nodes.get(openId));
  };
  placeList();
  // Again once the page shows: the first drawing after another page has another height until then.
  requestAnimationFrame(() => {
    placeList();
    const read = () => {
      if (!list.isConnected || list.closest(".pending")) return;
      listRead = { key: listKey, top: list.scrollTop, page: listRead?.key === listKey ? listRead.page : 0 };
      const row = nodes.get(openId);
      openInSight = !!row && inSight(row);
    };
    list.addEventListener("scroll", read, { passive: true });
  });
  if (!openId) {
    const readPage = () => {
      if (!list.isConnected) return removeEventListener("scroll", readPage);
      if (!list.closest(".pending") && phone.matches) listRead = { key: listKey, top: list.scrollTop, page: scrollY };
    };
    addEventListener("scroll", readPage, { passive: true });
  }

  // The column of views never scrolls while there is a way to fit it (1.0.56): the channels of channelRail in sight when all
  // fit, else only those with requests waiting and the one chosen, as many as fit, in their order; what waits in the others
  // is counted beside the group's name. Measured again when the column's height or width changes. In the panel of a narrower
  // window (above) it is the same, for the panel's height.
  const fitChannels = () => {
    const links = [...(rail.querySelector(".ib-sites > .ib-views")?.children ?? [])];
    if (!moreSites || !rail.clientHeight) return;
    // Open in the column the list lies over it and takes no room (fitList).
    if (inPanel.matches) moreSites.open = false;
    moreList.style.maxHeight = "0";
    const byId = new Map(widgets.map((w) => [w.id, w]));
    const off = new Set();
    const over = () => rail.scrollHeight > rail.clientHeight;
    const draw = () => {
      for (const a of links) a.classList.toggle("ib-off", off.has(a));
      behind = [...links.filter((a) => off.has(a)).map((a) => byId.get(a.dataset.site)), ...chans.hidden];
      moreSites.hidden = !behind.length;
      sitesName.hidden = !moreSites.hidden;
      if (moreSites.hidden) moreSites.open = false;
      moreSites.querySelector("summary").replaceChildren(...moreText(lastBy));
    };
    draw();
    if (over()) {
      for (const a of links) if (a.dataset.site !== site && !lastBy[a.dataset.site]) off.add(a);
      draw();
    }
    for (const a of links.toReversed()) {
      if (!over()) break;
      if (a.dataset.site === site || off.has(a)) continue;
      off.add(a);
      draw();
    }
    fitList();
  };
  // The list of every channel goes down to the end of the column, or of the panel, and no further: as many whole rows as
  // there is room for, the others scrolled to under the search.
  const fitList = () => {
    moreList.style.maxHeight = moreBox.style.minHeight = "";
    const over = rail.scrollHeight - rail.clientHeight + (inPanel.matches ? 0 : 8);
    if (!moreSites.open || !moreList.firstChild || over <= 0) return;
    const { top } = moreList.firstChild.getBoundingClientRect();
    const ends = [...moreList.children].map((a) => a.getBoundingClientRect().bottom - top);
    const tall = moreBox.offsetHeight;
    moreList.style.maxHeight = `${Math.ceil(ends.findLast((end) => end <= ends.at(-1) - over) ?? ends[0])}px`;
    // In the column nothing of what it lies over shows under it.
    if (!inPanel.matches) moreBox.style.minHeight = `${tall - over}px`;
  };
  if (moreSites) {
    // Fitted before the page shows; again when the column, or its foot (the switch is read after the page), changes size.
    const foot = rail.querySelector(".ib-rail-foot");
    if (!inPanel.matches) fitChannels();
    let size = "";
    const fit = new ResizeObserver(() => {
      const now = `${rail.clientWidth}x${rail.clientHeight}x${foot?.offsetHeight ?? 0}`;
      if (now === size || inPanel.matches) return;
      size = now;
      fitChannels();
    });
    fit.observe(rail);
    if (foot) fit.observe(foot);
    // Every channel, those with requests waiting first; in that order until it closes. In the column it closes with a choice,
    // when the focus leaves it (it would hide what the focus went to), with a click elsewhere and with Escape from anywhere
    // on the page: the focus goes back to the group's name only from inside it. In the panel it opens in its place.
    const dropped = () => moreSites.open && !inPanel.matches;
    const summary = moreSites.querySelector("summary");
    let every = [];
    const drawSites = () => {
      const found = sitesNamed(every, moreSearch?.value ?? "");
      moreList.replaceChildren(...found.map((w) => siteLink(w)));
      moreList.scrollTop = 0;
      moreNone.textContent = found.length ? "" : tx("No channel with this name.");
      fitList();
    };
    summary.addEventListener("click", (e) => {
      e.preventDefault();
      // A double click opens it, once.
      if (e.detail > 1) return;
      moreSites.open = !moreSites.open;
      if (!moreSites.open) return;
      const byId = new Map(widgets.map((w) => [w.id, w]));
      every = channelOrder(widgets, lastBy).map((id) => byId.get(id));
      if (moreSearch) moreSearch.value = "";
      drawSites();
      // Ready to type, where that opens no keyboard over the list.
      if (matchMedia("(hover:hover)").matches) moreSearch?.focus({ preventScroll: true });
    });
    moreSearch?.addEventListener("input", drawSites);
    moreSearch?.addEventListener("keydown", (e) => e.key === "Enter" && moreList.children.length === 1 && moreList.firstChild.click());
    moreSites.addEventListener("focusout", (e) => {
      if (dropped() && e.relatedTarget instanceof Node && !moreSites.contains(e.relatedTarget)) moreSites.open = false;
    });
    main.addEventListener("click", (e) => {
      if (dropped() && !moreSites.contains(e.target)) moreSites.open = false;
    });
    const onEscape = (e) => {
      if (!moreSites.isConnected) return document.removeEventListener("keydown", onEscape);
      if (e.key !== "Escape" || e.defaultPrevented || !dropped()) return;
      const inside = moreSites.contains(document.activeElement);
      moreSites.open = false;
      if (inside) summary.focus();
    };
    document.addEventListener("keydown", onEscape);
  }

  if (!openId) pane.append(none);
  else {
    // Not one this person can open (another site's, or deleted): said where it would be, with the list kept.
    // Back to the list: the focus on the row of the request left.
    const back = () => (wantControl((box) => box.querySelector(`.ib-item[data-id="${CSS.escape(openId)}"] .ib-open`)), go({ c: null }));
    // Deleted, or not theirs any more: nothing can be sent there.
    if (!conv) dropDraft(openId);
    if (conv) await conversationPane(pane, conv.id, conv, canReply, { src, siteName, own, drawAgain, back, follow: (next, quiet) => go({ tab: next ?? view.id }, quiet), toList: () => go({ c: null }, true), carried: carry?.id === openId ? carry : null, changed: () => checkOpen() });
    else
      pane.append(
        h(
          "div",
          { class: "ib-none", role: "status" },
          h("p", { text: tx("This conversation is not here: it may be on a channel you do not work on, or it was deleted.") }),
          h("p", {}, h("a", { class: "btn", href: "#", onclick: (e) => (e.preventDefault(), go({ c: null })), text: tx("Back to the requests") })),
        ),
      );
  }

  // Refresh the queue and the counts while the page is open, without redrawing what someone is using.
  const stateOf = (c) => JSON.stringify([c.mode ?? null, c.assignee?.id ?? null, c.assignee?.name ?? null, c.handoffRequestedAt ?? null, c.handoffResolvedAt ?? null, c.handoffReleasedAt ?? null, c.handoffEnded ?? null]);
  let stale = null;
  // What the page shows of the request, or was told and put away.
  let told = conv && stateOf(conv);
  let shownAs = conv;
  /**
   * The open request changed (taken over, handed back, resolved, the wait ended): drawn again when nobody is working on
   * the page, else said above it with a way to the latest. Asked by the list's refresh and, at once, by the open
   * request's events; one at a time. True when the page is drawn again.
   */
  const waits = new WeakSet();
  const checkOnce = async () => {
    // One's own action changes it, or just did (own): the page is drawn again with that, and it is no news.
    const quiet = () => stale || own.acts > 0 || own.changed || !list.isConnected;
    if (!conv || quiet()) return false;
    const latest = await api("GET", `/conversations/${encodeURIComponent(openId)}`);
    if (quiet() || stateOf(latest) === told) return false;
    // Nothing changes under an open dialog, nor while the address is another page's already: looked at again once it closes.
    const dialog = document.querySelector("dialog[open]");
    if (dialog) {
      if (!waits.has(dialog)) dialog.addEventListener("close", () => setTimeout(() => (waits.delete(dialog), checkOpen().catch(() => {}))), { once: true });
      waits.add(dialog);
      return false;
    }
    if (addressId() !== openId) return false;
    const active = document.activeElement;
    // Nor while choosing, or with requests ticked, wherever the focus is.
    if (!picking && !selected.size && (!active || active === document.body || active === main || !main.contains(active))) {
      route();
      return true;
    }
    // Ended with nobody joining (1.0.47): on a website a reply still reaches the person while their chat is open; on
    // a messaging channel it goes out there, as the line above the reply box says.
    const said = changedText(latest, latest.handoffEnded !== conv.handoffEnded && endedText(latest), shownAs);
    own.now(latest);
    // Its row too, where the list no longer holds it and the page keeps it there (keepOpen).
    openNow = latest;
    const at = items.findIndex((c) => c.id === openId);
    if (at >= 0) items[at] = latest;
    drawList();
    // Under the header, over the messages: nothing on the page moves (inbox.css).
    stale = h(
      "div",
      { class: "notice warn row ib-stale", role: "status" },
      h("span", { text: said }),
      h("button", {
        class: "btn",
        type: "button",
        text: tx("Show the latest"),
        onclick: () => {
          // Back to what one was writing.
          if (pane.querySelector(".ib-input")?.value.trim()) wantFocus("reply");
          route();
        },
      }),
      h("button", { class: "ib-x", type: "button", "aria-label": tx("Close"), title: tx("Close"), text: "×", onclick: () => (stale.remove(), (stale = null), (told = stateOf(latest)), (shownAs = latest)) }),
    );
    (pane.querySelector(".ib-head-top") ?? pane).append(stale);
    return false;
  };
  let checking = null;
  const checkOpen = () => (checking ??= checkOnce().finally(() => (checking = null)));
  /** The list as far as it was read: { fresh, next, asked }; `asked`: when. */
  const readList = async (background) => {
    const pages = Math.max(1, Math.ceil(items.length / PAGE));
    const began = Date.now();
    const fresh = [];
    let next = null;
    for (let i = 0; i < pages; i++) {
      const page = await fetchPage(next, background);
      fresh.push(...page.items);
      next = page.nextCursor;
      if (!next) break;
    }
    return { fresh, next, asked: began };
  };
  // Every request waiting is in this list: the menu's number is read from it.
  const everyWaiting = view.id === "waiting" && !filterQuery();
  /** The numbers as they were when the list was last read. */
  let listed = counts;
  /** The list as last read ({ fresh, next }), while someone's hand is at the rows (lib/live.js handAt). */
  let latest = null;
  let arranging = null;
  /** The one the rows show already, as far as they may; and the new ones the button is about: their place is above. */
  let laid = null;
  let above = [];
  /** New ones said to a screen reader already. */
  const announced = new Set();
  /** Someone is at the rows, or at a question about them: a dialog over the page, their own action on its way. */
  const atRows = () => handAt(list) || !!document.querySelector("dialog[open]") || own.acts > 0;
  /**
   * The latest list takes its place. While someone is at the rows (atRows) none of them moves: what changed in a row shows
   * in it, one no longer in the list stays there, pale, and new ones come in only after the last; a button says how many
   * others there are. `asked`: the button, or «Load more».
   */
  const arrange = (asked) => {
    clearTimeout(arranging);
    if (!latest || !list.isConnected) return;
    const free = asked === true || !atRows();
    if (!free && laid === latest) return void (arranging = setTimeout(arrange, HAND_LOOK));
    const fresh = keepOpen(latest.fresh);
    const now = new Map(fresh.map((c) => [c.id, c]));
    const here = new Set(items.map((c) => c.id));
    const after = fresh.map((c) => here.has(c.id)).lastIndexOf(true);
    const last = fresh.slice(after + 1);
    // The button's own words go with those it was about.
    if (above.length) newPill.hidden = true;
    above = fresh.slice(0, after + 1).filter((c) => !here.has(c.id));
    const stay = fresh.filter((c) => here.has(c.id));
    const still = !above.length && stay.length === items.length && stay.every((c, i) => c.id === items[i].id);
    // Rows that only moved up from the next page, which was not on the screen, are not news.
    const news = cursor ? above : [...above, ...last];
    const unheard = news.filter((c) => !announced.has(c.id)).length;
    news.forEach((c) => announced.add(c.id));
    gone.clear();
    cursor = latest.next;
    listAskedAt = latest.asked;
    if (still || free) {
      items = fresh;
      latest = null;
      above = [];
      drawList();
      if (news.length) showNew(news.map((c) => c.id));
    } else {
      laid = latest;
      for (const c of items) {
        if (now.has(c.id)) continue;
        gone.add(c.id);
        // Its tick goes at once: what the bar does is for the others.
        selected.delete(c.id);
        const el = nodes.get(c.id);
        el?.classList.remove("picked");
        if (el?.querySelector(".ib-check")) el.querySelector(".ib-check").checked = false;
      }
      items = [...items.map((c) => now.get(c.id) ?? c), ...last];
      drawList();
      if (last.length && news.includes(last[0])) showNew(last.map((c) => c.id));
      if (above.length) {
        newRow = null;
        newPill.hidden = false;
        pillText(above.length, true);
      }
      // As soon as the hand has gone.
      arranging = setTimeout(arrange, HAND_LOOK);
    }
    if (unheard) announce(plural(unheard, tx("{0} new conversation in this list.", fmtNumber(unheard)), tx("{0} new conversations in this list.", fmtNumber(unheard))));
  };
  /** One round of the page's refresh (lib/live.js): the list, the numbers beside the views, the menu's and the title's, drawn at once. */
  const readAgain = async ({ at, all, request, ids, signal, current }) => {
    // «Mine» and «Active» hold what people handle: a request that is not in them changes them only with their number.
    const theirs = all || !request || (view.id !== "mine" && view.id !== "active") || items.some((c) => ids.has(c.id));
    // One thing asked at a time: every console reads at about the same moment, and holds one place on the server at most.
    // The number of requests waiting and those beside the views change with a request, not with a message in one.
    const list = theirs ? readList({ signal }) : null;
    const numbers = request ? Promise.resolve(list).then(() => readCounts({ signal })) : null;
    const rows = list ?? numbers.then((now) => (now && countOf(view, now) === countOf(view, listed) ? null : readList({ signal })));
    const lent = everyWaiting ? { at: Date.now(), items: rows.then((r) => (r.next ? null : r.fresh)), signal } : null;
    lent?.items.catch(() => {});
    const read = Promise.all([rows, numbers]);
    // The menu's number: from the list, when every request waiting is in it.
    const number = !request ? null : lent ? countSince(at, lent, true) : read.then(() => countSince(at, null, true), () => {});
    if (request) showWith(Promise.allSettled([read, number]), 1500);
    const [found, now] = await read;
    // Another tab may be asking for it: the list does not wait for long.
    if (number) await Promise.race([number, new Promise((go) => setTimeout(go, 1000))]);
    if (!current()) return false;
    if (found) {
      latest = found;
      arrange();
      if (request) listed = now;
    }
    if (now) drawCounts(now);
    // Its own events tell of the request open; read again with the slow check too, in case.
    if (all || (request && ids.has(openId))) checkOpen().catch(() => {});
    // The numbers without an answer: the round is not over (lib/live.js).
    if (request && !allCounted(now)) throw new Error("the numbers had no answer");
  };
  /** The counts beside the views, in place: every number on the page at once (the views, the channels, the list's own), so none disagree. */
  const drawCounts = (now) => {
    for (const v of views) {
      const link = rail.querySelector(`[data-view="${v.id}"]`);
      if (!link) continue;
      const next = viewLink(v, now);
      if (next.isEqualNode(link)) continue;
      const focused = link === document.activeElement;
      link.replaceWith(next);
      if (focused) next.focus({ preventScroll: true });
    }
    // The channels keep their places: only their numbers change.
    const by = now.waitingBySite ?? {};
    lastBy = by;
    for (const a of rail.querySelectorAll(".ib-site[data-site]")) {
      a.querySelector(".ib-count")?.remove();
      const c = siteCount(by[a.dataset.site]);
      if (c) a.append(c);
    }
    rail.querySelector(".ib-more > summary")?.replaceChildren(...moreText(by));
    const all = rail.querySelector('[data-team="all"]');
    all?.querySelector(".ib-count")?.remove();
    all?.append(...present([siteCount(now.everywhere?.waiting)]));
    drawOthers(now);
    if (!inPanel.matches && rail.scrollHeight > rail.clientHeight) fitChannels();
    const m = countOf(view, now);
    listCount.hidden = m === null || m === undefined;
    listCount.textContent = listCount.hidden ? "" : fmtNumber(m);
  };
  // Someone who asked for a person before writing anything: what they write to the assistant meanwhile names their request,
  // and the stream does not tell of it.
  const unnamed = () => items.some((c) => !c.title && c.waitingSince && Date.now() - Date.parse(c.waitingSince) < 10 * 60_000);
  kept = keepCurrent(list, readAgain, {
    from,
    owed: !allCounted(counts),
    light: unnamed,
    // A message changes the time and the place of a request in this list; one that is not in it is further down in what
    // people handle, when there is more of it.
    messages: (id, e) => items.some((c) => c.id === id) || (!!cursor && (view.id === "active" || (view.id === "mine" && e.kind === "message"))),
    number: true,
    redraw: drawList,
    // One's own action draws the page again when it ends.
    held: () => own.acts > 0 || own.changed,
  });
}

/** A day line between messages of different days; times alone otherwise. */
const dayOf = (iso) => new Date(iso).toDateString();
const timeOf = (iso) => new Date(iso).toLocaleTimeString(document.documentElement.lang || undefined, { hour: "2-digit", minute: "2-digit" });
const dateOf = (iso) => new Date(iso).toLocaleDateString(document.documentElement.lang || undefined, { weekday: "short", day: "numeric", month: "short" });

/**
 * What is open (a «Details») or in focus under `root`, to give to a copy of it drawn anew: `back(copy)` opens the same and
 * focuses the same control, found where it was with the same kind and text (a «Details» heading may say a new time).
 * False when the focus was there and its control is not.
 */
function held(root) {
  const path = (el) => {
    const p = [];
    for (let n = el; n !== root; n = n.parentElement) p.unshift([...n.parentElement.children].indexOf(n));
    return p;
  };
  const open = [...root.querySelectorAll("details[open]")].map(path);
  const active = document.activeElement;
  const had = active && root.contains(active) ? { at: path(active), tag: active.tagName, text: active.textContent } : null;
  return (copy) => {
    const at = (p) => p.reduce((n, i) => n?.children[i] ?? null, copy);
    for (const p of open) {
      const d = at(p);
      if (d?.tagName === "DETAILS") d.open = true;
    }
    if (!had) return true;
    const el = at(had.at);
    if (!el || el.tagName !== had.tag || (el.tagName !== "SUMMARY" && el.textContent !== had.text)) return false;
    if (el !== document.activeElement) {
      if (!el.matches("a[href], button, input, select, textarea, summary, [tabindex]")) el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
    return true;
  };
}

/**
 * «The person sees you as Anna · Change»: the name of My account, which a dialog changes without leaving the
 * conversation (1.0.54; My account has it too). Drawn again in place once saved.
 */
function nameLine() {
  const change = h("button", {
    class: "ib-link",
    type: "button",
    text: visitorName() ? tx("Change") : tx("Set your name"),
    onclick: () => {
      const dlg = modal(
        tx("Your name in replies"),
        nameForm(
          () => {
            dlg.close();
            // Drawn again with the new name; the focus stays on «Change», where it was.
            const next = nameLine();
            line.replaceWith(next);
            next.querySelector(".ib-link")?.focus();
          },
          { dialog: true },
        ),
      );
    },
  });
  // «· Change» stays with the name before it: the line breaks earlier, never just before it.
  const line = h(
    "div",
    { class: "ib-as" },
    visitorName() ? tx("The person sees you as {0}", visitorName()) : tx("The person sees the team's name"),
    h("span", { class: "ib-nowrap" }, "\u00a0·\u00a0", change),
  );
  return line;
}

/** An open request follows its own stream for this long in a tab nobody looks at. */
const UNSEEN_MS = 60_000;

async function conversationPane(pane, id, conv, canReply, ctx) {
  const thread = h("div", { class: "ib-thread", "aria-live": "off" });
  const state = conv;
  /** The messages drawn: how many, and the newest (the page holds the latest 200, so a new one may keep the count). */
  let drawnKey = null;
  // The reads of the messages, one at a time (set with the live updates, at the end).
  let refresh = () => draw();
  // A channel conversation (1.0.52): the provider's reply window (WhatsApp: 24 hours after the person's last message)
  // and what became of each text sent, so a reply's fate shows before and after it is written.
  const provider = state?.channel?.provider ?? null;
  let chan = null;
  // The channel state is read again until then (a reply's text is queued just after it), and while texts are kept or being sent.
  let chanUntil = 0;
  // One short line about the window and what waits or failed: above the reply box, or in the header for who may not reply.
  const bar = h("div", { class: "chan-bar-slot", "aria-live": "polite" });
  const sendHint = h("span", { class: "ib-hint" });
  // Each reply's delivery line, by message id, filled from the channel state.
  const slots = new Map();
  // The thread scrolls by itself on a wide screen; on a phone the page scrolls, the reply box staying at hand.
  const scroller = () => {
    if (getComputedStyle(thread).overflowY !== "visible") return thread;
    let el = thread.parentElement;
    while (el && !(/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)) el = el.parentElement;
    return el ?? document.scrollingElement;
  };
  const atThreadEnd = () => {
    const s = scroller();
    return s.scrollHeight - s.scrollTop - s.clientHeight < 40;
  };
  const toThreadEnd = () => {
    const s = scroller();
    s.scrollTop = s.scrollHeight;
  };
  // A page still being prepared is hidden, the one before it still on screen: nothing is scrolled from it (scroller()
  // would find the page before's). It is placed once it shows (the open rule, under draw()).
  const live = () => !thread.closest(".page.pending");
  // On a phone the room for the messages starts under the row that stays in sight (inbox.css), where it stays once the
  // page scrolls (under the console's bar in a short window, where the row scrolls away); on a wider screen at the
  // thread's top.
  const viewTop = (s) => {
    if (s === thread) return thread.getBoundingClientRect().top;
    const row = thread.parentElement.querySelector(".ib-head-top");
    if (row && getComputedStyle(row).position === "sticky") return parseFloat(getComputedStyle(row).top) + row.getBoundingClientRect().height;
    // A short window: the row scrolls away with the rest, the room starts under the console's bar.
    return Math.max(0, document.querySelector(".mobilebar")?.getBoundingClientRect().bottom ?? 0);
  };
  /**
   * Where the newest message is in sight: at the end of the conversation, or, when it is taller than the room between the
   * row in sight and the reply box, where it starts just under the row. A wider screen: the thread's end.
   */
  const newestAt = (s) => {
    const max = s.scrollHeight - s.clientHeight;
    const last = [...thread.querySelectorAll(".ib-msg")].at(-1);
    if (s === thread || !last) return max;
    const gap = parseFloat(getComputedStyle(thread).rowGap) || 0;
    return Math.max(0, Math.min(max, Math.round(s.scrollTop + last.getBoundingClientRect().top - viewTop(s) - gap)));
  };
  // Where the page itself put it: that scroll is heard a frame later, when the reply box may have grown again, and is no
  // move of the reader's.
  let placedAt = null;
  const toNewest = () => {
    const s = scroller();
    if (s === thread) toThreadEnd();
    else s.scrollTop = newestAt(s);
    placedAt = s.scrollTop;
  };
  const atNewest = () => {
    const s = scroller();
    return s === thread ? atThreadEnd() : Math.abs(s.scrollTop - newestAt(s)) < 2;
  };
  /** At the newest message or a few pixels from it: a new one is then brought in sight. */
  const nearNewest = () => anchor.newest || atThreadEnd() || Math.abs(scroller().scrollTop - newestAt(scroller())) < 40;
  /** Where the room for the messages ends: at the reply box. */
  const viewBottom = (s) => (s === thread ? thread.getBoundingClientRect().bottom : (form?.getBoundingClientRect().top ?? innerHeight));
  /**
   * What the reader is at, noted as they scroll, so a phone turned or a window made wider or narrower (across 900 px too)
   * keeps it: the newest message, the top of the request, or the message they were reading, where it was.
   */
  let anchor = { newest: true };
  const noteAnchor = () => {
    if (!live() || !pane.isConnected) return;
    seeUnseen();
    const s = scroller();
    if (atNewest() || (anchor.newest && s.scrollTop === placedAt)) return (anchor = { newest: true });
    if (s.scrollTop < 2) return (anchor = { top: true });
    // The first message that starts in the room, else the one that fills it (a long one, partly above).
    const top = viewTop(s);
    const bottom = viewBottom(s);
    const msgs = [...thread.querySelectorAll(".ib-msg[data-id]")];
    const msg =
      msgs.find((m) => m.getBoundingClientRect().top >= top - 1 && m.getBoundingClientRect().top < bottom) ?? msgs.find((m) => m.getBoundingClientRect().bottom > top);
    anchor = msg ? { id: msg.dataset.id, offset: msg.getBoundingClientRect().top - top } : { newest: true };
  };
  const toAnchor = () => {
    const s = scroller();
    if (anchor.newest) return toNewest();
    if (anchor.top) return (s.scrollTop = 0);
    const msg = thread.querySelector(`.ib-msg[data-id="${CSS.escape(anchor.id)}"]`);
    if (msg) s.scrollTop += msg.getBoundingClientRect().top - viewTop(s) - anchor.offset;
  };
  /**
   * What came in while the person reads further up: the place read stays, and a button over the reply box counts it and goes
   * to it, as in a chat. A message counts until it is in sight. What one writes oneself (the greeting of taking over) does not.
   */
  const unseen = new Set();
  let shownMsgs = [];
  // What colleagues wrote beside it, as last read: the thread goes on without it when it cannot be read.
  let notes = [];
  /** The notes that count as read: none while a message is still further down, which one written after it would mark as read. */
  const notesSeen = () => (unseen.size ? [] : notes);
  // The name alone would take a colleague of the same name for oneself: only what comes with one's own action.
  const ours = (m) => (wrote > 0 || ctx.own.acts > 0 || ctx.own.changed || acted) && !!m.author && m.author.name === visitorName();
  let acted = false;
  const msgOf = (mid) => thread.querySelector(`.ib-msg[data-id="${CSS.escape(mid)}"]`);
  const newButton = h("button", { class: "btn ib-newmsg", type: "button", hidden: true, onclick: () => toUnseen() });
  const drawUnseen = () => {
    const n = unseen.size;
    newButton.hidden = !n;
    if (n) newButton.textContent = plural(n, tx("{0} new message ↓", fmtNumber(n)), tx("{0} new messages ↓", fmtNumber(n)));
    seen.mark(readPosition(state, shownMsgs.filter((m) => !unseen.has(m.id)), notesSeen()), !n);
  };
  const seeUnseen = () => {
    if (!unseen.size) return;
    const bottom = viewBottom(scroller()) - 16;
    const was = unseen.size;
    for (const mid of unseen) if (!(msgOf(mid)?.getBoundingClientRect().top >= bottom)) unseen.delete(mid);
    if (unseen.size !== was) drawUnseen();
  };
  const missed = (msgs) => {
    const was = unseen.size;
    for (const m of msgs) if (!ours(m)) unseen.add(m.id);
    seeUnseen();
    if (unseen.size > was) announce(plural(unseen.size, tx("{0} new message", fmtNumber(unseen.size)), tx("{0} new messages", fmtNumber(unseen.size))));
    drawUnseen();
  };
  /** To the first of them, or to the newest when they are all in sight from there. */
  const toUnseen = () => {
    const s = scroller();
    const first = [...unseen].map(msgOf).find(Boolean);
    const gap = parseFloat(getComputedStyle(thread).rowGap) || 0;
    const at = first ? Math.round(s.scrollTop + first.getBoundingClientRect().top - viewTop(s) - gap) : Infinity;
    s.scrollTop = Math.min(newestAt(s), Math.max(0, at));
    // Those still further down stay counted, and the button leads to them.
    seeUnseen();
    if (!first) return;
    first.tabIndex = -1;
    first.focus({ preventScroll: true });
  };
  /** How the conversation is read now, for the page that takes this one's place. */
  const readAt = () => ({ anchor, unseen: new Set(unseen), known: new Set(shownMsgs.map((m) => m.id)), whole: lines.classList.contains("open") });
  const hintText = () => {
    // A closed reply window is said once, in the line above the reply field.
    if (provider && chan?.window && !windowOpen(chan.window)) return tx("Ctrl+Enter to send");
    if (provider) return tx("Ctrl+Enter to send. The person gets your reply {0}.", onChannel(provider));
    // On a website, a person who no longer waits (the request ended) follows the conversation only while their chat is open.
    return conv.handoffEnded ? tx("The person sees it only if their chat is still open.") : tx("Ctrl+Enter to send");
  };
  /** A sentence takes the room of the tools' names in a narrow box (inboxTools.js), the shortcut alone does not. */
  const drawHint = () => {
    sendHint.textContent = hintText();
    sendHint.classList.toggle("ib-sentence", sendHint.textContent !== tx("Ctrl+Enter to send"));
  };
  /**
   * The focus on what became of text `id` (after «Try again» or «Withdraw reply»): its delivery line, or the channel's own
   * line once that was sent (it then has none). What it says is read out unless it is `said` already; returns that.
   */
  const focusState = (id, said = null) => {
    const shown = [...thread.querySelectorAll("[data-out]")].filter((el) => el.dataset.out.split(" ").includes(id));
    const line = shown.find((el) => el.classList.contains("delivery")) ?? shown[0];
    if (!line) return;
    const now = line.classList.contains("delivery") ? line.textContent : tx("Sent");
    if (line !== document.activeElement) {
      line.tabIndex = -1;
      line.focus({ preventScroll: said !== null });
    }
    if (now !== said) announce(now);
  };
  // The text a button is acting on: its own handler moves the focus once done, so a redraw meanwhile leaves it.
  let acting = null;
  // What each slot, the bar and the channel's own lines show now: drawn again only when that changes.
  const drawn = new WeakMap();
  let eventsKey = null;
  /** Puts `next` in `box` unless it shows the same already; what was open or in focus there stays. False: the focus was lost. */
  const swapIn = (box, next) => {
    const key = next ? next.outerHTML : "";
    if (drawn.get(box) === key) return true;
    drawn.set(box, key);
    const back = held(box);
    box.replaceChildren(...present(next));
    return back(box);
  };
  /** The first text of the reply or line the focus is in, when it lost the focus: it then moves to what that text shows. */
  const outOf = (el) => el?.closest?.("[data-out]")?.dataset.out.split(" ")[0] ?? null;
  /**
   * What is open or in focus in the thread, by the message or channel line it belongs to: given back once the thread is
   * drawn anew (a new message), so an opened «Details» and the focus on a button stay where they were.
   */
  const keepThread = () => {
    const keyOf = (a) => (a.matches(".ib-msg[data-id]") ? `msg:${a.dataset.id}` : a.matches(".chan-event[data-out]") ? `out:${a.dataset.out}` : null);
    const active = document.activeElement;
    const kept = [...thread.children].filter((a) => keyOf(a) && (a.querySelector("details[open]") || a.contains(active))).map((a) => [keyOf(a), held(a), a.contains(active) ? outOf(active) : null]);
    return () => {
      for (const [k, back, out] of kept) {
        const a = [...thread.children].find((el) => keyOf(el) === k);
        if (!(a && back(a)) && out && out !== acting) focusState(out);
      }
    };
  };
  /** A button on a text of the channel: the action, then the channel state read again (sent or changed meanwhile shows there). */
  const textAction = (text, path, confirm) => (o) =>
    h("button", {
      class: "btn",
      type: "button",
      text,
      onclick: (e) =>
        busy(e.currentTarget, async () => {
          if (confirm && !(await confirmAction(...confirm))) return;
          try {
            await api("POST", `/conversations/${id}/channel/outgoing/${o.id}/${path}`);
          } catch (err) {
            if (err.code !== "conflict") showError(errorText(err));
          }
          chanUntil = Date.now() + 15_000;
          acting = o.id;
          try {
            await loadChannel();
          } finally {
            acting = null;
          }
          // The button went with the state it acted on: the focus moves to what the text shows now, read out.
          focusState(o.id);
        }),
    });
  const actions = canReply
    ? {
        withdraw: textAction(tx("Withdraw reply"), "cancel", [tx("Withdraw this reply? It is not sent, even if the person writes again."), tx("Withdraw reply"), { danger: false }]),
        retry: textAction(tx("Try again"), "retry", null),
      }
    : {};
  const drawChannel = () => {
    if (!chan) return;
    // Whether the newest message is in sight, read before anything above or below it changes its height (on a phone
    // where the open rule put it, not within some pixels of the end, so a request opened at the start of a long newest
    // message does not jump).
    const atEnd = live() && atNewest();
    // A text's line with the focus (after «Try again» or «Withdraw reply») keeps it when drawn again; a new state is read out.
    const had = document.activeElement?.matches?.("[data-out]") && thread.contains(document.activeElement) ? document.activeElement : null;
    const focused = had ? { id: had.dataset.out.split(" ")[0], said: had.classList.contains("delivery") ? had.textContent : tx("Sent") } : null;
    drawHint();
    // The person asks for no more messages (STOP, or blocked the channel): nothing is offered to send again.
    const stopped = !!chan.thread?.optedOutAt;
    // The counts are of replies, one each (a long one goes in several texts); the channel's own lines show theirs in place.
    const counts = { kept: 0, failed: 0 };
    const count = (items) => {
      const st = deliveryState(items);
      if (st) counts[st]++;
    };
    // A button whose line changed under the focus: the focus moves to what that text shows now.
    const lost = [];
    const losing = document.activeElement;
    for (const [mid, slot] of slots) {
      const items = chan.byMessage.get(mid);
      if (items) count(items);
      // A withdrawn reply was never sent: its bubble is muted.
      slot.parentElement?.classList.toggle("withdrawn", !!items?.length && items.every((o) => o.state === "cancelled"));
      const was = slot.contains(losing) ? outOf(losing) : null;
      if (!swapIn(slot, items ? deliveryLine(items, { ...actions, stopped, sent: true }) : null) && was) lost.push(was);
    }
    // The lines the channel sent by itself (who joined, handed back, closed), in their place among the messages: in the
    // order they were sent among the replies (who joined goes before the reply it was queued with), by time otherwise.
    const shown = [...thread.querySelectorAll(".ib-msg[data-at]")];
    const planned = [];
    for (const items of chan.lines) {
      const at = items[0].createdAt;
      if (shown.length && at < shown[0].dataset.at) continue;
      const next = shown.find((el) => (chan.order.has(el.dataset.id) ? chan.order.get(el.dataset.id) > chan.order.get(items[0].id) : el.dataset.at > at));
      let day = next?.previousElementSibling;
      while (day?.classList.contains("chan-event")) day = day.previousElementSibling;
      const before = day?.classList.contains("ib-day") && dayOf(at) !== dayOf(next.dataset.at) ? day : next;
      planned.push([eventLine(items, "ib-event", { withdraw: null, retry: actions.retry, stopped }), before]);
    }
    // Placed again only when one of them or its place changed.
    const key = planned.map(([line, before]) => `${before ? (before.dataset.id ?? before.textContent) : ""}\n${line.outerHTML}`).join("\n");
    if (key !== eventsKey) {
      eventsKey = key;
      const old = new Map([...thread.querySelectorAll(".chan-event")].map((el) => [el.dataset.out, [held(el), el.contains(losing) ? outOf(losing) : null]]));
      for (const el of thread.querySelectorAll(".chan-event")) el.remove();
      for (const [line, before] of planned) {
        if (before) before.before(line);
        else thread.append(line);
        const [back, was] = old.get(line.dataset.out) ?? [];
        if (back && !back(line) && was) lost.push(was);
      }
    }
    swapIn(bar, windowBar(provider, chan.window, counts));
    if (atEnd) toNewest();
    if (focused) focusState(focused.id, focused.said);
    for (const out of lost) if (out !== acting && out !== focused?.id) focusState(out);
  };
  const loadChannel = async () => {
    const now = await channelTexts(id);
    if (!pane.isConnected) return;
    // Read again at the next refresh when it cannot be read now; the pane works without it.
    if (now) chan = now;
    drawChannel();
  };
  const answerActions = (...buttons) => (present(buttons).length ? h("span", { class: "ib-msg-acts" }, buttons) : null);
  // Who wrote: a person on a channel by name, else as the list says it («Anonymous person»); a team member by name.
  const who = (m) => (m.role === "user" ? (provider ? personLabel(state.channel) : subjectText(state)) : m.author ? m.author.name : tx("Assistant"));
  // What this person has seen of it, for the e-mail reminder (lib/reminders.js): sent while the page is in front of them.
  const seen = readMarker(id, () => pane.isConnected && live(), () => ctx.own.read());
  const draw = async () => {
    const [msgs, beside, moved] = await Promise.all([api("GET", `/conversations/${id}/messages?limit=200`), readsNotes() ? notesOf(id) : null, teamEvents, loadMarkdown()]);
    notes = beside ?? notes;
    const key = `${msgs.items.length}:${msgs.items.at(-1)?.id ?? ""}:${notes.map((n) => n.id).join()}`;
    const changed = key !== drawnKey;
    const first = drawnKey === null;
    let giveBack = null;
    if (changed) {
      drawnKey = key;
      const traces = await runTraces(id);
      giveBack = keepThread();
      slots.clear();
      let day = null;
      const out = [];
      const had = new Set([...thread.querySelectorAll(".ib-msg")].map((el) => el.dataset.id));
      const dayLine = (at) => {
        if (dayOf(at) === day) return;
        day = dayOf(at);
        out.push(h("div", { class: "ib-day", text: dateOf(at) }));
      };
      // Each note at its time, among the messages; one written before the oldest message shown comes first. Those it was
      // passed on with too, where the header has no room for them (inbox.css).
      const left = [...notes, ...passedNotes(moved)].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const notesUntil = (at) => {
        while (left.length && (at === null || Date.parse(left[0].createdAt) <= Date.parse(at))) {
          const note = left.shift();
          if (note.card) {
            // No day of its own: on a wide screen it does not show.
            out.push(note.card(dayOf(note.createdAt) === day ? timeOf(note.createdAt) : fmtDate(note.createdAt)));
            continue;
          }
          dayLine(note.createdAt);
          out.push(noteCard(id, note, () => refresh()));
        }
      };
      msgs.items.forEach((m, i) => {
        notesUntil(m.createdAt);
        dayLine(m.createdAt);
        const kind = m.role === "user" ? "visitor" : m.author ? "person" : "ai";
        const slot = provider && m.role !== "user" ? h("div", { class: "ib-slot" }) : null;
        if (slot) slots.set(m.id, slot);
        out.push(
          h(
            "div",
            { class: `ib-msg ${kind}`, "data-at": m.createdAt, "data-id": m.id },
            h(
              "div",
              { class: "ib-msg-who" },
              h("span", { dir: "auto", text: who(m) }),
              h("time", { datetime: m.createdAt, title: fmtDate(m.createdAt), text: timeOf(m.createdAt) }),
              mailReplyMark(m),
              // The answer's buttons as one group: on a narrow screen they go under who wrote together, not one by one.
              answerActions(traceButton(traces.get(m.id)), correctButton(msgs.items, i, state?.assistantId, traces.get(m.id), msgs.corrections)),
            ),
            h("div", { class: "ib-msg-body" }, messageBody(m, traces.get(m.id)), attachmentThumbs(id, m)),
            slot,
          ),
        );
      });
      // Asked for someone from the team before writing anything (the button in the chat): said, not an empty pane.
      if (!msgs.items.length) out.push(h("p", { class: "ib-empty", text: tx("The person has not written anything yet.") }));
      const follow = first || wrote || (live() && nearNewest());
      notesUntil(null);
      thread.replaceChildren(...out);
      shownMsgs = msgs.items;
      eventsKey = null;
      // A new message: the newest in sight, for who was there. Who reads further up stays there, and is told of it
      // (missed). The first drawing is placed once the page shows (the open rule), except a thread that scrolls by itself (a
      // wider screen), placed at once as before.
      if (first ? scroller() === thread : live()) {
        if (follow) toNewest();
        else {
          toAnchor();
          missed(msgs.items.filter((m) => !had.has(m.id)));
        }
      }
      chanUntil = Date.now() + 15_000;
    }
    seen.mark(readPosition(state, msgs.items.filter((m) => !unseen.has(m.id)), notesSeen()), !unseen.size);
    if (provider) {
      if (changed || !chan || chan.kept || chan.waiting || Date.now() < chanUntil) await loadChannel();
      // The window closes with time alone.
      else drawChannel();
    }
    giveBack?.();
  };
  /**
   * After one's own action on this request, drawn again with what it changed (the header and its buttons, the reply box's
   * hint, the list) and moved to `nextTab`: what is being written meanwhile, its cursor and where the conversation is read
   * stay, with the draft's parts still to fill in, taken when the new page takes this one's place (carried), and nothing
   * asks about leaving. Left meanwhile (the list, another request, another page, what was written given up): nothing is
   * drawn again and the person stays there. A dialog opened meanwhile (the name, say) is finished first: the page changes
   * once it closes, not under it.
   */
  const own = ctx.own;
  /** True when the page was drawn again. */
  const redraw = async (nextTab, toList = false) => {
    // The change one's own action made, heard on the stream, is not news on this page.
    own.changed = true;
    // Once a dialog open meanwhile is closed, the question about leaving too: its answer puts the address back, or goes there.
    const dialog = document.querySelector("dialog[open]");
    if (dialog) return void dialog.addEventListener("close", () => setTimeout(() => redraw(nextTab, toList)), { once: true });
    if (addressId() !== id) {
      // Not for the request the person went to. Whoever is still on this page goes on with it.
      own.changed = false;
      if (focusNext?.to === "reply") focusNext = null;
      return;
    }
    // Left and opened again meanwhile: what is written is in the reply box on screen now, not in this one.
    const shown = pane.isConnected ? input : document.querySelector(`main > .page[data-route="${CSS.escape(location.hash)}"] .ib-pane .ib-input`);
    // Resolved with nothing being written: back to the list, which says so (resolvedNote).
    if (toList && !shown?.value.trim()) {
      resolvedNote = { id, title: titleText(state) };
      ctx.toList();
      await ctx.drawAgain();
      return true;
    }
    const latest = pane.isConnected ? carry() : paneNow?.id === id ? paneNow.carry() : null;
    carried = latest && { ...latest, acted: true };
    ctx.follow(nextTab, true);
    await ctx.drawAgain();
    return true;
  };
  /**
   * One's own action on the request, by `button`, until the page shows what it changed: meanwhile no other starts on what the
   * page still shows, and a second press on the same place counts once (holdPlace).
   */
  const act = async (button, fn, nextTab, toList = false) => {
    if (own.acts || own.changed) return;
    const letGo = holdPlace(button, id);
    let drawn = false;
    own.acts++;
    try {
      // False: the person chose not to go on.
      if ((await fn()) === false) return;
      checkWaitingNow();
      drawn = await redraw(nextTab, toList);
    } catch (err) {
      showError(errorText(err));
    } finally {
      own.acts--;
      letGo(drawn ? PRESS_AGAIN_MS : 0);
    }
  };
  // Replies and notes of one's own, each from its sending until it is drawn: the newest in sight, wherever the conversation was read.
  let wrote = 0;
  const noteAdded = () => (wrote++, drawSent());
  /** Sent: until the read that begins now draws it, but no longer than a moment: a slow server holds no button. */
  const drawSent = () => Promise.race([Promise.resolve(refresh()).catch(() => {}).finally(() => wrote--), new Promise((go) => setTimeout(go, 1000))]);
  /** Sent, on a request drawn again with what it changed: the page that takes this one's place opens at the reply too. */
  const redrawAtReply = () => {
    toNewest();
    anchor = { newest: true };
    checkWaitingNow();
    wantFocus("reply");
    return redraw();
  };
  /** What the page that takes this one's place needs of it: the reply box, the draft's parts still to fill in and where it is read. */
  const carry = () => ({ id, from: form ? input : null, toFill: () => toFill, reading: readAt });
  /** The reply box of this request on screen: this one, or the one of the page drawn again meanwhile. */
  const boxNow = () => (pane.isConnected ? input : paneNow?.id === id && paneNow.pane.isConnected ? paneNow.pane.querySelector(".ib-input") : null);
  const human = state?.mode === "human";
  /**
   * Someone else is handling it (409 `already_handled`, with their name): asks before taking it from
   * them. True when taken over with `force`, false when the person chose not to; other errors are thrown.
   */
  const takeFromOther = async (err) => {
    const reason = err.details?.reason;
    if (err.status !== 409 || (reason && reason !== "already_handled")) throw err;
    // Named as the rows name them, two of the same first name told apart; else as the refusal does.
    const now = await api("GET", `/conversations/${id}`).catch(() => null);
    const who = now?.assignee?.name && !isMine(now) ? holderName(now) : err.details?.assignee;
    if (!(await confirmAction(ask(tx("{0} is already handling this conversation. Take it over anyway?"), who || tx("Someone else")), tx("Take over anyway"), { advised: false }))) return false;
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
  // Opened from the list or after a send, the focus comes here (focusNext): screen readers start at the heading.
  const heading = h("h2", { dir: "auto", tabindex: "-1", text: titleText(state) });
  // On a phone the row that stays says also which request it is and whose, as two may have the same title. The lines that
  // scroll say it too: screen readers read it there.
  const which = (c) => [c?.requestNumber ? numberText(c.requestNumber) : null, c?.mode === "human" ? holderName(c) : null].filter(Boolean).join(" · ");
  const whichPart = h("p", { class: "ib-head-which", dir: "auto", "aria-hidden": "true", text: which(state) });
  // Who asks, whole, then where from (channel · assistant); then how long they have waited and why, the wait first:
  // a line each, so the messages keep their room on a laptop; «Show all» opens both whole when either is cut.
  const asker = provider ? personText(state.channel, from) : subjectText(state);
  // A channel's address (a number, a username) when the name shown is not it.
  const address = provider && !asker.includes(personAddress(state.channel)) ? personAddress(state.channel) : null;
  // The wait, then the reason in its own direction (an Arabic reason starts at the right and is cut at its end).
  const wait = waitState(state);
  // Each thing it says in a part of its own: on one line a part is there whole or not at all (measureWhy).
  const sayWait = (c) => waitPart.replaceChildren(...waitParts(c).map((text, i) => h("span", { text: i ? ` · ${text}` : text })));
  const waitPart = wait ? h("span", { class: "ib-head-wait" }) : null;
  if (waitPart) sayWait(state);
  const statusPart = h("span", { text: wait });
  const reasonPart = state?.handoffReason ? h("span", { class: "ib-head-reason", dir: "auto", text: maskedText(state.handoffReason) }) : null;
  const whyLine = waitPart || reasonPart ? h("div", { class: "ib-head-why" }, waitPart, waitPart && reasonPart ? " " : null, reasonPart) : null;
  const person = h("span", { class: "ib-head-person", text: asker });
  // The channel's mark goes with its name, as in the rows, held to its first word when the line wraps.
  const fromPart = from ? h("span", { class: "ib-head-from" }, h("span", { class: "ib-nowrap" }, siteDot(state.widgetId), from.split(" ")[0]), from.includes(" ") ? from.slice(from.indexOf(" ")) : null) : null;
  const lines = h(
    "div",
    { class: "ib-head-lines" },
    // The person is never cut (inbox.css): where from gives way first. Whole, each wraps word by word, and the «·»
    // after the person ends their part, so a line never starts with it.
    h("div", { class: "ib-head-meta", dir: "auto", title: [state?.requestNumber ? numberText(state.requestNumber) : null, asker, address ?? (provider ? null : state?.subjectId), from].filter(Boolean).join(" · ") }, state?.requestNumber ? [h("span", { class: "ib-head-no", text: numberText(state.requestNumber) }), " "] : null, person, fromPart ? " " : null, fromPart),
    whyLine,
  );
  const whyAll = h("button", {
    class: "ib-link ib-head-all",
    type: "button",
    hidden: true,
    "aria-expanded": "false",
    text: tx("Show all"),
    onclick: () => {
      const before = whyAll.getBoundingClientRect().top;
      const open = lines.classList.toggle("open");
      wholeTitle.hidden = !open || !cut(heading);
      whyAll.textContent = open ? tx("Show less") : tx("Show all");
      whyAll.setAttribute("aria-expanded", String(open));
      // It stays where it was pressed, so a second press closes: the lines grow under it. A title shown whole above it
      // moves it by that much.
      Object.assign(whyAll.style, { alignSelf: open ? "start" : "", marginTop: "" });
      measureWhy();
      if (open) whyAll.style.marginTop = `${Math.max(0, Math.round((before - whyAll.getBoundingClientRect().top) * 10) / 10)}px`;
    },
  });
  // A title cut past its two lines (look.css): shown whole under the row with «Show all», or a tap on it, and hidden again.
  // Read out once, from the heading.
  const wholeTitle = h("p", { class: "ib-head-whole", dir: "auto", hidden: true, "aria-hidden": "true", text: titleText(state) });
  heading.addEventListener("click", () => (cut(heading) || !wholeTitle.hidden) && whyAll.click());
  // On a wide screen, the request's details in a column of their own beside the conversation, as mature help desks
  // show them (inbox.css: when the pane holds the conversation's column and about 320 px more); the header then keeps
  // the title, the buttons and the name. Each line only when there is something to say.
  const siteLabel = ctx.src.siteName.get(state?.widgetId);
  const asstLabel = ctx.src.assistantName.get(state?.assistantId);
  // With groups (1.0.55), or passed to a colleague: what happened to it, read once for the header and the details.
  const teamEvents = showsTeam(state) ? teamEventsOf(id) : null;
  // The line that says which group it is in: only where there are any.
  const grouped = !!(me?.teams?.count || state?.team);
  const detail = (label, ...value) => (value.some(Boolean) ? [h("dt", { text: label }), h("dd", { dir: "auto" }, ...value)] : []);
  const details = h(
    "aside",
    { class: "ib-details", "aria-label": tx("Details") },
    h("h3", { text: tx("Details") }),
    h(
      "dl",
      {},
      ...detail(tx("Request"), state?.requestNumber ? numberText(state.requestNumber) : null),
      ...detail(tx("Who asks"), asker, address ? h("div", { class: "muted", dir: "ltr", text: address }) : null),
      ...detail(tx("Channel"), siteLabel ? siteDot(state.widgetId) : null, siteLabel),
      ...detail(tx("Assistant"), asstLabel),
      ...detail(tx("Status"), wait ? statusPart : null),
      ...(grouped ? detail(teamWords().one, state?.team?.name ?? teamWords().none) : []),
      ...detail(tx("Reason"), state?.handoffReason ? maskedText(state.handoffReason) : null),
    ),
    state?.handoffContact ? contactLine(state.handoffContact, state.channel) : null,
    teamEvents ? teamHistory(teamEvents) : null,
  );
  // The buttons for the request's state; the first is its main action (on a phone the only one beside the title).
  // The reply box takes the focus at once, before the server answers: what is typed meanwhile goes there and stays with
  // its cursor when the request is drawn again (redraw).
  // Resolved: taken over again only to reopen it, not the step it waits for, and said so.
  const reopens = !!state?.handoffResolvedAt && !human;
  const takeButton = () =>
    h("button", {
      class: reopens ? "btn" : "btn primary",
      type: "button",
      "data-other": reopens ? undefined : tx("To assistant"),
      text: reopens ? tx("Reopen") : tx("Take over"),
      title: reopens ? tx("The request opens again, handled by you.") : undefined,
      onclick: (e) => {
        if (form && !e.currentTarget.hasAttribute("aria-busy")) input.focus({ preventScroll: true });
        const button = e.currentTarget;
        return busy(button, () => act(button, async () => ((await takeOver()) === false ? false : wantFocus("reply"))));
      },
    });
  /**
   * Resolve or hand back the request as this page shows it: the server refuses (409) when it was taken over (by someone
   * else, a key, or forced) or changed otherwise meanwhile; then it is left as it is, said, and drawn again as it is now.
   */
  const release = (resolve) => async () => {
    try {
      // Never without what this page read: the server would refuse it.
      if (!state.assignment) throw Object.assign(new Error("changed"), { status: 409, details: { reason: "request_changed" } });
      await api("POST", `/conversations/${id}/release`, { resolve, ifAssignment: state.assignment });
    } catch (err) {
      const reason = err?.status === 409 ? err.details?.reason : null;
      if (reason !== "already_handled" && reason !== "request_changed" && reason !== "refresh") throw err;
      const who = reason === "already_handled" && typeof err.details?.assignee === "string" && err.details.assignee ? err.details.assignee : null;
      showError(
        who
          ? tx("{0} took this request over meanwhile: it was left as it is.", who)
          : reason === "already_handled"
            ? tx("Someone took this request over meanwhile: it was left as it is.")
            : tx("This request changed meanwhile: it was left as it is."),
      );
      checkWaitingNow();
      await redraw();
      return false;
    }
  };
  const press = (button, ...action) => busy(button, () => act(button, ...action));
  const resolveButton = () => h("button", { class: "btn", type: "button", text: tx("Resolve"), title: tx("The request is closed."), onclick: (e) => press(e.currentTarget, release(true), "resolved", true) });
  // In a narrow conversation only its first words show (inbox.css), its whole name for screen readers.
  const handBackButton = () =>
    h(
      "button",
      {
        class: "btn",
        type: "button",
        "aria-label": tx("Hand back to assistant"),
        "data-other": tx("Take over"),
        title: tx("The assistant answers again and the request goes back to Waiting, for a colleague to pick up."),
        // The buttons are others then: the focus goes to the request's title, as after a transfer.
        onclick: (e) => press(e.currentTarget, async () => ((await release(false)()) === false ? false : wantFocus("heading")), "waiting"),
      },
      h("span", { class: "ib-long", text: tx("Hand back to assistant") }),
      h("span", { class: "ib-short", text: tx("To assistant") }),
    );
  // Taken over, the conversation stays open (in Mine) with the focus in the reply box, as after a reply. Handled by a
  // person, the main action closes it; waiting, it is taking it over (a request resolved can only be taken over again).
  // To another group (1.0.55) or to a colleague, with a note: a request waiting, or one a person handles (as the
  // caller sees it now). Not where there is nobody to pass it to.
  const openRequest = human || (!!state?.waitingSince && !state?.handoffResolvedAt);
  /** The transfer itself, asked from its dialog's `button`: one's own action too. */
  const moving = async (send, button) => {
    const letGo = holdPlace(button, id);
    own.acts++;
    try {
      await send();
      own.changed = true;
    } finally {
      own.acts--;
      letGo(PRESS_AGAIN_MS);
    }
  };
  const transferButton = () =>
    h("button", {
      class: "btn",
      type: "button",
      text: teamWords().transfer,
      onclick: (e) =>
        busy(e.currentTarget, async () => {
          if (own.acts || own.changed) return;
          // Moved, the focus goes to the request's title: the button that opened the window is gone.
          await transferDialog(state, (person) => (checkWaitingNow(), person === undefined || wantFocus("heading"), redraw(person ? "active" : "waiting")), moving, provider ? windowUntil(provider, chan?.window) : null);
        }),
    });
  const moves = canReply && openRequest && (me?.teams?.count || me?.colleagues) ? [transferButton()] : [];
  const taking = !canReply ? null : human ? handBackButton() : takeButton();
  const closing = canReply && (human || !state?.handoffResolvedAt) ? resolveButton() : null;
  // One order before and after taking over: Take over or Hand back, Transfer, Resolve. On a phone the next step comes first
  // (Take over, then Resolve), as wide as either, and Transfer after it, so it keeps its place there too.
  const allButtons = present([taking, ...moves, closing]);
  const mainButton = human ? closing : taking;
  const others = present([...moves, human ? taking : closing]);
  const buttons = canReply ? h("div", { class: "ib-buttons" }, ...allButtons) : null;
  // While one's own action is on its way the others would do nothing: off until the page shows what it changed.
  own.tell = () => {
    const off = own.acts > 0 || own.changed;
    for (const b of allButtons) if (!b.hasAttribute("aria-busy")) b.disabled = off;
    // «⋯» shows what goes on with an action that it holds.
    const dots = more?.querySelector(".row-more");
    if (!dots) return;
    const its = off && others.some((b) => b.hidden && b.hasAttribute("aria-busy"));
    dots.disabled = off && !its;
    if (its) dots.setAttribute("aria-busy", "true");
    else dots.removeAttribute("aria-busy");
  };
  // Somebody else changed it meanwhile, and what is being written here keeps the page as it is (checkOnce): the header says
  // how it is now, and taking it over is no longer what one is asked to do.
  own.now = (latest) => {
    const now = waitState(latest);
    if (now) statusPart.textContent = now;
    if (now && waitPart && waitPart.textContent !== now) {
      sayWait(latest);
      measureWhy();
    }
    whichPart.textContent = which(latest);
    taking?.classList.toggle("ib-taken", latest.mode === "human" && !isMine(latest));
  };
  mainButton?.classList.add("ib-main");
  // Each as wide as the one that takes its place (inbox.css), so the row has room for as many before and after.
  if (others.length) {
    mainButton.dataset.next = human ? tx("Take over") : tx("Resolve");
    const last = others.at(-1);
    [last.dataset.next, last.dataset.nextShort] = human ? [tx("Resolve"), tx("Resolve")] : [tx("Hand back to assistant"), tx("To assistant")];
  }
  /** On a phone: «⋯» at the row's end, with the actions that the row has no room for (fitHead). */
  let more = null;
  // Under the buttons, who the person will meet before taking over: the name of My account, changed in a dialog
  // without leaving («· Change» never apart from the name).
  // It stays once the request is one's own: the header keeps its height.
  const meets = me?.type === "user" && (!human || (!!me.id && state?.assignee?.id === me.id));
  const actionsBox = canReply ? h("div", { class: "ib-actions" }, buttons, meets ? nameLine() : null) : null;
  // On a phone: the name, under the row that stays in sight (placeHead).
  const rest = h("div", { class: "ib-head-rest" });
  const header = h(
    "div",
    { class: "ib-head" },
    // On a phone a row that stays under the bar while the conversation scrolls (inbox.css): the way back, the title and
    // the actions. The way back as its arrow alone where the title would have too little room.
    h(
      "div",
      { class: "ib-head-top" },
      h("a", { class: "btn ghost ib-back", href: "#", "aria-label": tx("Requests"), onclick: (e) => (e.preventDefault(), ctx.back()) }, icon("back"), h("span", { class: "ib-back-text", text: tx("Requests") })),
      h("div", { class: "ib-head-title" }, heading, whichPart),
      actionsBox,
    ),
    rest,
    // Who asks, where from, the wait and the reason, the contact left: here, or in «Details» beside the conversation
    // when the pane is wide enough for both (inbox.css).
    h("div", { class: "ib-head-info" }, wholeTitle, lines, whyAll, state?.handoffContact ? contactLine(state.handoffContact, state.channel) : null, teamEvents ? teamHistory(teamEvents, grouped ? (state?.team ?? null) : undefined) : null),
    // Who may not reply still sees whether a reply would reach the person.
    provider && !canReply ? bar : null,
  );
  // On a phone the actions stay in sight, the main one first; the name goes under them, with the lines that scroll. A wider
  // screen has them all beside the title, in their own order. Placed again when the width crosses 900 px.
  const narrow = matchMedia("(max-width:900px)");
  let placed = null;
  /**
   * On a phone: the actions after the main one as far as its line has room for them, in their order, the rest behind «⋯» at
   * its end, so that none is out of sight with the messages that scroll. Never a line more than the main one takes, nor a
   * narrower title.
   */
  let fitted = null;
  const fitHead = (again = false) => {
    const row = header.firstElementChild;
    const { width, right } = row.getBoundingClientRect();
    if (!placed || !others.length || !width || (width === fitted && !again)) return;
    fitted = width;
    const had = document.activeElement;
    const inMenu = !!more?.contains(had);
    const size = (el) => el.getBoundingClientRect().width;
    // A press on one of the menu closes it: a second press there is not one on what was under it.
    const dotsFor = (list) => {
      const box = rowMenu(tx("More actions for {0}", titleText(state)), list.map((b) => ({ label: b.getAttribute("aria-label") ?? b.textContent, run: () => b.click() })));
      box.addEventListener("click", (e) => holdPlace(e.target.closest("[role=menuitem]"), id)(PRESS_AGAIN_MS), true);
      return box;
    };
    more?.remove();
    for (const b of others) b.hidden = false;
    more = dotsFor(others);
    buttons.append(more);
    const css = getComputedStyle(row);
    const gap = parseFloat(getComputedStyle(buttons).columnGap) || 0;
    // A line of their own under the title, else what a title of twelve letters leaves them beside it.
    const from = css.flexWrap === "wrap" ? buttons.getBoundingClientRect().left : heading.getBoundingClientRect().left + 12 * parseFloat(getComputedStyle(heading).fontSize) + (parseFloat(css.columnGap) || 0);
    const room = right - (parseFloat(css.paddingRight) || 0) - from + 0.5;
    const [first, dots, ...rest] = [mainButton, more, ...others].map(size);
    const takes = (n) => first + rest.slice(0, n).reduce((all, w) => all + gap + w, 0) + (n < rest.length ? gap + dots : 0);
    let n = rest.length;
    while (n > 0 && takes(n) > room) n--;
    others.forEach((b, i) => (b.hidden = i >= n));
    more.remove();
    more = n < others.length ? dotsFor(others.slice(n)) : null;
    if (more) buttons.append(more);
    own.tell();
    // The focus was on one that has gone behind «⋯», or on «⋯» itself.
    if (inMenu || (others.includes(had) && had.hidden)) (more?.querySelector("button") ?? mainButton).focus({ preventScroll: true });
  };
  const placeHead = () => {
    const phone = narrow.matches;
    if (!buttons || phone === placed) return;
    placed = phone;
    fitted = null;
    const had = document.activeElement;
    const name = header.querySelector(".ib-as");
    if (phone) {
      buttons.replaceChildren(mainButton, ...others);
      rest.replaceChildren(...present(name));
    } else {
      more = null;
      for (const b of others) b.hidden = false;
      buttons.replaceChildren(...allButtons);
      if (name) actionsBox.append(name);
      rest.replaceChildren();
    }
    // Moved with the focus in it (a rotation, say): the focus stays where it was.
    if (had && had !== document.activeElement && header.contains(had)) had.focus({ preventScroll: true });
  };
  placeHead();
  // Measured in the letters of the page's own font.
  document.fonts?.ready.then(() => header.isConnected && fitHead(true));
  /** On a phone the row that stays in sight is parted by a line from what has gone under it, and from nothing before that. */
  const partHead = () => header.classList.toggle("parted", header.firstElementChild.getBoundingClientRect().top - pane.getBoundingClientRect().top - pane.clientTop > 0.5);
  const input = h("textarea", { class: "ib-input", placeholder: !human ? (state?.handoffResolvedAt ? tx("Replying reopens the request…") : tx("Replying takes the conversation over from the assistant…")) : provider ? tx("Reply {0}…  Type / for quick replies", onChannel(provider)) : tx("Write a reply…  Type / for quick replies"), rows: matchMedia("(min-width:901px) and (max-height:760px)").matches ? 2 : 3, "aria-label": tx("Reply") });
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
    title: tx("Draft with AI"),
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
          if (!(await confirmAction(tx("The person has not written since the team's last reply. Draft a follow-up message anyway?"), tx("Draft a follow-up"), { danger: false }))) {
            return draftNote.replaceChildren();
          }
          r = await draft(true);
        }
        if (!input.isConnected) return;
        if (revision !== at) return draftNote.replaceChildren(tx("The draft was not used: the reply changed while it was being written."));
        toFill = r.toFill ?? [];
        input.value = r.draft;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        // For a browser that does not size the box by its text (look.css).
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
          // The hint, cut on one line where the box is one line (a short window, inbox.css).
          "data-hint": input.placeholder,
          onsubmit: (e) => busySubmit(e, async () => {
            const content = input.value.trim();
            if (!content) return;
            // Only «/word»: a quick reply not chosen yet (or none matches), never sent as typed.
            if (replies?.unchosen()) return;
            // Draft parts not filled in yet: say so and select the first one, unless the person sends anyway.
            const left = toFill.filter((s) => content.includes(s));
            const unfilled = (n) =>
              ask(plural(n, tx("{0} part of the draft in square brackets is still to fill in: {1}. Send anyway?"), tx("{0} parts of the draft in square brackets are still to fill in, such as {1}. Send anyway?")), fmtNumber(n), left[0]);
            if (left.length && !(await confirmAction(unfilled(left.length), tx("Send anyway"), { danger: false }))) {
              const at = input.value.indexOf(left[0]);
              input.focus();
              if (at >= 0) input.setSelectionRange(at, at + left[0].length);
              return;
            }
            // Emptied while sending, so a refresh meanwhile cannot carry the sent text into a new composer.
            // Also in the box that took this one's place meanwhile (the page drawn again under the question).
            const shown = boxNow();
            for (const box of shown && shown !== input && shown.value.trim() === content ? [input, shown] : [input]) {
              box.value = "";
              // Also counts as an edit (a draft still being written is dropped) and clears the unsaved mark.
              box.dispatchEvent(new Event("input", { bubbles: true }));
            }
            draftNote.replaceChildren();
            const routeAtSend = pane.closest(".page")?.dataset.route;
            const theirs = identitySignal();
            wrote++;
            // A reply to a request nobody handles takes it over: one's own action too, until the page shows it.
            const takes = human ? 0 : 1;
            own.acts += takes;
            try {
              try {
                await api("POST", `/conversations/${id}/reply`, { content });
              } catch (err) {
                // Someone else is handling it: take it over if the person agrees, then send.
                if (err.status !== 409) throw err;
                if (!(await takeFromOther(err))) throw Object.assign(new Error(""), { declined: true });
                await api("POST", `/conversations/${id}/reply`, { content });
                return redrawAtReply();
              }
              if (!human) return redrawAtReply();
              await drawSent();
              // Sent: the focus back in the reply box for the next one, unless the person moved it meanwhile.
              const active = document.activeElement;
              if (input.isConnected && (!active || active === document.body || form.contains(active))) input.focus({ preventScroll: true });
            } catch (err) {
              wrote--;
              // Whoever wrote it is no longer signed in (the question above closes with the console): not for the next one.
              if (theirs.aborted) return;
              // Give the text back to this conversation's composer, or the one that replaced it during a
              // refresh of the same route; if that conversation is no longer open, show it in the message.
              const composer = boxNow() ?? (routeAtSend && document.querySelector(`main > .page[data-route="${CSS.escape(routeAtSend)}"] .ib-pane textarea`));
              if (composer) {
                composer.value = composer.value ? `${content}\n${composer.value}` : content;
                // Counts as an edit, so a draft still being written does not replace the restored text.
                composer.dispatchEvent(new Event("input", { bubbles: true }));
              } else {
                // Its request was left meanwhile: it waits there.
                const text = [content, draftOf(id)?.text].filter(Boolean).join("\n");
                keepDraft(id, { title: titleText(state), text, toFill, cursor: [text.length, text.length] });
              }
              // Not sent because the person chose not to take it over: the text is back, nothing to explain.
              if (err.declined && composer) return;
              showError(err.declined ? `${tx("Not sent:")}\n${content}` : composer ? errorText(err) : `${errorText(err)}\n\n${tx("Not sent:")}\n${content}`);
            } finally {
              own.acts -= takes;
            }
          }),
        },
        // Before writing: whether the channel still takes a reply.
        provider ? bar : null,
        input,
        replies?.picker,
        draftNote,
        keepSendInRow(h(
          "div",
          { class: "ib-tools" },
          replies?.button,
          draftButton,
          mailReplyButton(id, state, input, {
            boxNow,
            // One's own reply, as one written in the box: in sight, and not counted as new.
            sending: async (send) => {
              wrote++;
              try {
                const sent = await send();
                await drawSent();
                return sent;
              } catch (err) {
                wrote--;
                throw err;
              }
            },
          }),
          // For the colleagues, in a dialog of its own: never from this box, whose text goes to the person.
          h("button", { class: "btn ghost ib-tool", type: "button", "aria-label": tx("Internal note"), title: `${tx("Internal note")}\n${tx("Only colleagues read it, never the person who wrote.")}`, onclick: (e) => busy(e.currentTarget, () => noteDialog(id, noteAdded)) }, icon("document"), h("span", { class: "ib-tool-text", text: tx("Internal note") })),
          sendHint,
          h("button", { class: "btn primary", type: "submit", text: tx("Send") }),
        )),
      )
    : null;
  if (form) {
    // What is written waits in its request while that is open (lib/drafts.js): going elsewhere in the console does not ask.
    // In a closed one nobody would look for it: leaving asks first, as for any form.
    const waits = !reopens;
    if (waits) form.dataset.kept = id;
    const saved = guardUnsaved(form);
    const sync = () => {
      if (input.value.trim()) form.dataset.dirty = "1";
      else saved();
      if (waits) keepDraft(id, { title: titleText(state), text: input.value, toFill, cursor: [input.selectionStart, input.selectionEnd, input.selectionDirection] });
      else dropDraft(id);
    };
    form.addEventListener("input", sync);
    form.addEventListener("change", sync);
  }
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form?.requestSubmit();
  });
  drawHint();
  // Over the reply box, or at the end of the conversation for who may not reply.
  if (form) form.append(newButton);
  pane.append(h("div", { class: "ib-body" }, h("div", { class: "ib-conv" }, ...present(header, thread, form ?? h("div", { class: "ib-newmsg-at" }, newButton))), details));
  const want = focusNext && !focusNext.find && Date.now() - focusNext.at < 5000 ? focusNext : null;
  if (want) focusWhenShown(want.to === "reply" && form ? input : heading, () => focusNext === want && (focusNext = null));
  // «Show all» only when the title, the person, where from or the reason is cut (or all are shown whole after a click),
  // measured again when the width changes. The title is cut past its two lines (look.css), the others on their line.
  const cut = (el) => !!el && (el.scrollWidth > el.clientWidth + 1 || ((el === heading || el === lines) && el.scrollHeight > el.clientHeight + 1));
  const measureWhy = () => {
    const open = lines.classList.contains("open");
    // On one line what the wait says is there whole, or left to «Show all» from its last part on: half a number would be
    // another one. On a phone the line goes on over the room of «Show all», which stands beside the reason under it.
    whyLine?.style.setProperty("--ib-all", `${Math.ceil(whyAll.getBoundingClientRect().width)}px`);
    lines.classList.remove("ib-less");
    const says = [...(waitPart?.children ?? [])];
    for (const part of says) part.classList.remove("visually-hidden");
    const width = () => waitPart.getBoundingClientRect().width;
    // By any part of a pixel: its «…» is there from the first one.
    const tight = () => {
      const has = width();
      waitPart.style.maxWidth = "none";
      const takes = width();
      waitPart.style.maxWidth = "";
      return takes > has + 0.01;
    };
    let less = false;
    for (let i = says.length - 1; i > 0 && !open && tight(); i--) {
      says[i].classList.add("visually-hidden");
      less = true;
    }
    lines.classList.toggle("ib-less", less);
    // The reason on a line of its own (a phone): the wait ends its line, without the «·» that would dangle there.
    // The same with no room for the reason beside it. Where they run on over some lines, the wait's last one counts.
    const waitEnd = [...(waitPart?.getClientRects() ?? [])].at(-1);
    const why = reasonPart?.getClientRects()[0];
    waitPart?.classList.toggle("alone", !open && !!waitEnd && !!why && (why.top > waitEnd.top + 2 || reasonPart.getBoundingClientRect().width < 24));
    // «Show all» has it whole.
    reasonPart?.classList.toggle("ib-unseen", !open && noRoom(reasonPart));
    // In a narrow conversation some parts show only with it (inbox.css), never what one can do.
    const folded = [...header.querySelectorAll(".ib-as, .ib-team-history:not(:empty), .ib-head-from, .ib-head-meta")].some((el) => getComputedStyle(el).display === "none");
    whyAll.hidden = !open && !folded && !less && ![heading, lines, person, fromPart, waitPart, reasonPart].some(cut);
  };
  if (typeof ResizeObserver === "function") {
    const measure = new ResizeObserver(measureWhy);
    measure.observe(lines);
    measure.observe(heading);
  } else requestAnimationFrame(measureWhy);
  await draw();
  // With groups: the note and the history are in the header from the start, not a moment later.
  await teamEvents;
  // The open rule: a request opens at its newest message, at its start when it is taller than the room between the row
  // in sight and the reply box (a wider screen: the thread's end). Once the page shows, drawn whole: from the list,
  // another page, a link or a reload alike, and after a slow load too, whose page shows early and moves when done.
  const page = pane.closest(".page");
  const ready = () => !!page && !page.classList.contains("pending") && !page.hasAttribute("aria-busy");
  // Drawn again after one's own action on this request (act): what was being written, with its cursor and the focus,
  // and where the conversation was read stay, as the page before had them when this one took its place.
  const kept = ctx.carried;
  const place = () => {
    // Left before it was drawn: another request is on screen.
    if (!pane.isConnected) return;
    const from = kept?.from;
    // As it is now, typed while this page was read too. Not what was given up on leaving, opened again before the page left
    // is gone (no longer marked as unsaved, lib/ui.js mayLeave). Else what waits in this request since it was left.
    const written = from?.closest("form")?.dataset.dirty ? { text: from.value, toFill: kept.toFill(), cursor: [from.selectionStart, from.selectionEnd, from.selectionDirection] } : draftOf(id);
    // The draft's parts still to fill in are asked about when sending, as on the page before, also where the shell gave the
    // text back first (admin.js keepDrafts).
    if (form && written && (!input.value || input.value === written.text)) toFill = written.toFill;
    if (form && written && !input.value) {
      input.value = written.text;
      input.setSelectionRange(...written.cursor);
      // An edit, as typed: the reply box counts as unsaved, and what is written still waits here.
      input.dispatchEvent(new Event("input", { bubbles: true }));
      // The title has it when the shell found no such field on this page (admin.js keepFocus).
      if (from && (lastFocused === from || (focusedBefore === from && lastFocused?.id === "page-title"))) input.focus({ preventScroll: true });
      input.setSelectionRange(...written.cursor);
    }
    const was = kept?.reading?.();
    if (was?.whole && !lines.classList.contains("open")) {
      measureWhy();
      if (!whyAll.hidden) whyAll.click();
    }
    if (was) anchor = was.anchor;
    fitHead();
    toAnchor();
    partHead();
    acted = !!kept?.acted;
    if (was && !anchor.newest) missed(shownMsgs.filter((m) => was.unseen.has(m.id) || !was.known.has(m.id)));
    acted = false;
    // Also what is being written: the reply box of a request that changed meanwhile has another hint, so the shell does not
    // take it for the same field (admin.js keepDrafts).
    paneNow = { id, pane, carry };
  };
  if (ready()) place();
  else if (page) {
    const shown = new MutationObserver(() => {
      if (!ready()) return;
      shown.disconnect();
      place();
    });
    shown.observe(page, { attributes: true, attributeFilter: ["class", "aria-busy"] });
  }
  // At the newest message, it stays in sight when the thread grows under it (a text's delivery, a picture, the fonts), and
  // when the reply box grows over it (in a short window, the one-line box opened to write).
  if (typeof ResizeObserver === "function") {
    const keepNewest = new ResizeObserver(() => live() && ready() && anchor.newest && toNewest());
    keepNewest.observe(thread);
    if (form) keepNewest.observe(form);
  }
  // What the reader is at stays when a phone turns or a window is made wider or narrower; across 900 px the header's
  // buttons are placed again (placeHead).
  const onScroll = () => {
    if (!pane.isConnected) return stopWatching();
    partHead();
    noteAnchor();
  };
  const onResize = () => {
    if (!pane.isConnected) return stopWatching();
    placeHead();
    fitHead();
    if (live() && ready()) toAnchor();
    partHead();
  };
  const stopWatching = () => {
    removeEventListener("scroll", onScroll);
    removeEventListener("resize", onResize);
  };
  thread.addEventListener("scroll", noteAnchor, { passive: true });
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onResize);
  // Live updates of the open conversation: its events as they happen (a message, taken over, handed back, resolved), from
  // the server's stream (lib/follow.js), each read at once. Read again every 2.5 s while the stream is not open (an older
  // server, a drop), while the assistant answers (its answers are not on the stream), or while a channel's texts are on
  // their way (what became of them is not on the stream), and every 15 s otherwise, in case. Everything stops once the
  // page goes, and in a tab nobody has looked at for a minute until someone does (1.0.58): each stream takes a place on the
  // server, and what comes is told by the inbox's own, one for all tabs (lib/waiting.js).
  let reading = null;
  let following = null;
  // One read at a time, in order: one asked during a read follows it (a newer answer never drawn over by an older one). Each
  // resolves at its own end, however many are asked meanwhile. One that fails: again at the next event or check.
  refresh = () => {
    if (reading) return (following ??= reading.then(() => ((following = null), refresh())));
    const read = pane.isConnected ? draw().catch(() => {}) : Promise.resolve();
    return (reading = read.finally(() => (reading = null)));
  };
  let mode = state?.mode;
  let timer = null;
  let due = 0;
  // A channel text queued, kept or being sent, or a reply just written: its delivery line follows within seconds.
  const textsMoving = () => !!provider && (!chan || chan.kept || chan.waiting || Date.now() < chanUntil);
  const next = () => (events?.live() && mode === "human" && !textsMoving() ? 15_000 : 2500);
  // The next read in `ms` at the latest: one already due sooner stays.
  const plan = (ms) => {
    if (!events || (timer && due <= Date.now() + ms)) return;
    clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(check, ms);
  };
  /** The stream; null while nobody looks. */
  let events = null;
  const listen = () => (events = followEvents(`/conversations/${encodeURIComponent(id)}/events`, {
    onOpen: refresh,
    onEvent: (e) => {
      if (!pane.isConnected) return;
      if (e.type === "conversation.updated") {
        mode = e.data?.conversation?.mode ?? mode;
        if (!own.acts && !own.changed) ctx.changed?.()?.catch(() => {});
      }
      // A reply on a channel starts its texts on their way: read again soon, not at the next check 15 s on.
      Promise.resolve(refresh())
        .catch(() => {})
        .finally(() => pane.isConnected && plan(next()));
    },
  }));
  let away = null;
  const letGo = () => {
    clearTimeout(timer);
    timer = null;
    events?.stop();
    events = null;
  };
  const onSight = () => {
    clearTimeout(away);
    if (!pane.isConnected) return stop();
    if (document.visibilityState === "hidden") away = setTimeout(letGo, UNSEEN_MS);
    else if (!events) {
      listen();
      check();
    }
  };
  const stop = () => {
    clearTimeout(away);
    document.removeEventListener("visibilitychange", onSight);
    letGo();
    gone.disconnect();
    stopWatching();
  };
  const check = () => {
    timer = null;
    if (!pane.isConnected) return stop();
    refresh();
    plan(next());
  };
  const gone = new MutationObserver(() => pane.isConnected || stop());
  gone.observe(page?.parentElement ?? document.body, { childList: true });
  listen();
  plan(2500);
  document.addEventListener("visibilitychange", onSight);
  onSight();
}

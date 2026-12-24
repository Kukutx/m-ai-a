// ------------------------------------------------------------------ requests waiting for a person
// Their number in the tab title and on the Inbox menu item, for whoever can read conversations, at once through the
// inbox's stream (1.0.55; checked every 25 s besides). For people who answer: a sound when turned on in this browser,
// and, when they turned alerts on for this computer (alerts.js), a notification while the tab is not in front, or a short
// message in it while it is, on any page but the Inbox: for a new request and for a visitor's message in a request they
// handle; never with what the visitor wrote. The page shows it even where the browser's worker shows the same by push,
// with the same tag (one notification), so an alert never depends on the push service alone. Open tabs share one check:
// the last answer is kept in localStorage, and a tab asks the server only when it is old.
// What the stream says goes on to the page on screen (onInboxChange, 1.0.58), in every tab: lib/live.js keeps it current.
import { alertsOn, answers, onScreen, openAlert, requestHash, showAlert, whose } from "./alerts.js";
import { allowed, me } from "./auth.js";
import { titleCount } from "./brand.js";
import { followEvents, signedInAgain } from "./follow.js";
import { numberText, plural, tx } from "./i18n.js";
import { answerWithin, answered, askedFor, forgetPause, moment, pausedUntil, refused } from "./pause.js";
import { toast } from "./saving.js";
import { identitySignal, onIdentityChange } from "./session.js";
import { announce, api, fmtNumber, h, signedInHere, srOnly } from "./ui.js";

/** How often to check while the tab is in view, and while it is hidden (only with alerts on) or the stream says what changes. */
const EVERY = 25_000;
const HIDDEN_EVERY = 60_000;
/** Looked at again, a number read this lately is not asked again. */
const FRESH = 2000;
/** A new request is announced only against a recent answer (not the one from yesterday's visit). */
const RECENT = 5 * 60_000;
/** Requests counted at most (pages of 200); more shows as "1000+". */
const MOST = 1000;
const SETTINGS = "m-ai-a-admin-inbox-alerts";
// Per organization and per person (1.0.54): in a browser shared by two people, one limited to some channels never gets
// the number of one who sees them all, in the menu or the tab's title.
const sharedKey = () => `m-ai-a-admin-waiting:${me?.tenantId ?? ""}:${me?.id ?? me?.type ?? ""}`;

let timer = null;
let started = false;
let audio = null;

const watching = () => !!me && allowed("conversations:read");
const hidden = () => document.visibilityState === "hidden";

/** The sound, as chosen in this browser (off at first). The browser notification of 1.0.54 is alerts.js now, per person. */
export function alertSettings() {
  try {
    return { sound: false, ...JSON.parse(localStorage.getItem(SETTINGS) ?? "{}") };
  } catch {
    return { sound: false };
  }
}
export function saveAlertSettings(changes) {
  try {
    localStorage.setItem(SETTINGS, JSON.stringify({ ...alertSettings(), ...changes }));
  } catch {}
}

function readShared() {
  try {
    return JSON.parse(localStorage.getItem(sharedKey()) ?? "null");
  } catch {
    return null;
  }
}
function writeShared(state) {
  try {
    localStorage.setItem(sharedKey(), JSON.stringify(state));
  } catch {}
}

/** While the Inbox reads its list and its numbers, the count to show with them (showWith). */
let held = null;
/** Holds the count back until `reading` ends, `ms` at most: the page's numbers, the menu's and the title's change at once. */
export function showWith(reading, ms) {
  const mine = (held = { state: null });
  void Promise.race([reading, new Promise((done) => setTimeout(done, ms))])
    .catch(() => {})
    .then(() => {
      if (held !== mine) return;
      held = null;
      show(mine.state ?? recent());
    });
}
/** The last answer, unless it is too old to show. */
function recent() {
  const known = readShared();
  return known && Date.now() - known.at < RECENT ? known : null;
}

/** The count in the tab title and on the Inbox menu item (there «99+» at most, and in full to a screen reader); nothing when nobody waits. */
function show(state) {
  if (held && watching()) return void (held.state = state);
  const n = watching() && state ? state.ids.length : 0;
  const text = n ? `${fmtNumber(n)}${state.more ? "+" : ""}` : "";
  titleCount(text);
  const item = document.querySelector('.nav [data-view="inbox"]');
  if (!item) return;
  let count = item.querySelector(".nav-count");
  if (!count && !n) return;
  if (!count) item.append((count = h("span", { class: "nav-count" }, h("span", { "aria-hidden": "true" }), srOnly(""))));
  // The same elements stay, also with no number: a press that began on them opens the Inbox only if they are still there
  // when it ends.
  count.hidden = !n;
  const [short, whole] = count.children;
  short.textContent = n > 99 ? "99+" : text;
  whole.textContent = n ? plural(n, tx("{0} request waiting", text), tx("{0} requests waiting", text)) : "";
}

/** A short two-note chime, made in the browser (no sound file). */
export function chime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const t = audio.currentTime + 0.02;
    for (const [freq, at] of [[880, 0], [660, 0.2]]) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.18);
      osc.connect(gain).connect(audio.destination);
      osc.start(t + at);
      osc.stop(t + at + 0.2);
    }
  } catch {}
}

/** The names of the sites and channels, for the notifications (read once per person, when the first one is shown). */
let siteNames = null;
const siteName = async (widgetId) => {
  siteNames ??= allowed("config:read") ? api("GET", "/widgets").then((ws) => new Map(ws.map((w) => [w.id, w.name])), () => new Map()) : Promise.resolve(new Map());
  return (await siteNames).get(widgetId) ?? "";
};

/** How long an alert said here is remembered: the push of the same one comes within ten minutes (inbox/alerts.ts), or not at all. */
const ALERTED_MS = 15 * 60_000;
/** Each alert once in this browser: the open tabs follow the same stream, and its push may be handed to one of them. */
const ALERTED = () => `m-ai-a-admin-alerted:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
function firstToAlert(key) {
  try {
    const now = Date.now();
    const seen = Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(ALERTED()) ?? "{}")).filter(([, at]) => now - at < ALERTED_MS));
    if (seen[key]) return false;
    seen[key] = now;
    localStorage.setItem(ALERTED(), JSON.stringify(seen));
  } catch {}
  return true;
}

const inFront = () => document.visibilityState === "visible" && document.hasFocus();
/** The Inbox is open here: its lists show what comes. */
const onInbox = () => location.hash.startsWith("#/inbox");
/** This tab shows the request, in view (also beside another window that has the focus). */
const showing = (conversationId) =>
  document.visibilityState === "visible" && onInbox() && new URLSearchParams(location.hash.split("?")[1] ?? "").get("c") === conversationId;

// The tabs of this person tell each other which one is in front: an alert is said by the tab in front, or by one that
// shows its request, never as a notification from a tab in the background while the person reads it in another.
const FRONT = () => `m-ai-a-admin-front:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
let fronts = null;
function hearFronts() {
  if (fronts || !watching() || !("BroadcastChannel" in window)) return;
  fronts = new BroadcastChannel(FRONT());
  fronts.addEventListener("message", ({ data }) => {
    const a = data?.ask;
    if (!a || !(inFront() || showing(a.conversationId))) return;
    fronts.postMessage({ mine: a.key });
    void alertHere(a, true);
  });
}
/** Asks the other tabs whether one is in front or shows the request; that one says it (answers `mine`). */
function saidElsewhere(alert) {
  const channel = fronts;
  if (!channel) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (v) => {
      clearTimeout(t);
      channel.removeEventListener("message", hear);
      resolve(v);
    };
    const hear = ({ data }) => data?.mine === alert.key && done(true);
    const t = setTimeout(() => done(false), 300);
    channel.addEventListener("message", hear);
    channel.postMessage({ ask: alert });
  });
}

/** The alerts the console's own message stands for while it is there, by request: the next one is added to them, with their number. */
const together = new Map();
/** A visitor writing several messages in a row: one message of the console in this time, as one notification. */
const MESSAGE_QUIET_MS = 20_000;
/** When a visitor's message was said last, by request. */
const messageSaid = new Map();
/**
 * An alert in the tab in front: the console's short message (saving.js toast, which screen readers hear), with a button
 * that opens the request; several together are one message with their number, that opens the list. `isNew`: a request
 * new to the list.
 */
function sayHere({ kind, conversationId, isNew, text, view = kind === "message" ? "mine" : "waiting" }) {
  const now = Date.now();
  if (kind === "message") {
    if (now - (messageSaid.get(conversationId) ?? 0) < MESSAGE_QUIET_MS) return;
    messageSaid.set(conversationId, now);
  }
  together.set(conversationId, { isNew, view });
  const all = [...together.values()];
  const n = all.length;
  const tab = all.every((x) => x.view === view) ? view : "waiting";
  toast(n === 1 ? text : all.every((x) => x.isNew) ? tx("{0} new requests", fmtNumber(n)) : tx("{0} requests to look at", fmtNumber(n)), {
    tone: "info",
    onGone: () => together.clear(),
    action: {
      label: tx("Open"),
      run: () => {
        messageSaid.clear();
        openAlert(n === 1 ? requestHash(conversationId, tab) : `#/inbox?tab=${tab}`);
      },
    },
  });
}

/**
 * Says that a request came (`request`) or that a visitor wrote in one the person handles (`message`): the sound when on;
 * and, when alerts are on here, a notification while no tab of this person is in front or shows the request, or the
 * console's own message (sayHere) in the tab in front, but not in the Inbox, whose lists show it. Words for a screen
 * reader in the tab in front either way. No visitor text: notifications can show on a locked or shared screen. `key`:
 * what it is about, as the server's push names it (inbox/alerts.ts, `event`). `words`: the push's own, for one its worker
 * handed over (`handed`): it is said in the Inbox too, whose lists do not change for it. `counted`: only for the number,
 * in the tab in front. `asked`: another tab, or the worker, handed it to this one, in front. One still on screen as a
 * notification is not said again by the tab in front.
 */
async function alertHere(alert, asked = false) {
  const { kind, conversationId, widgetId, key, number = null, words = null, counted = false } = alert;
  if (!answers()) return;
  const signedIn = identitySignal();
  if (!asked && !inFront() && !showing(conversationId) && (await saidElsewhere(alert))) return;
  if (counted && !inFront()) return;
  if (signedIn.aborted || !firstToAlert(key)) return;
  if (inFront() && (await onScreen(key, conversationId))) return;
  if (alertSettings().sound && !counted) chime();
  const title = words?.title ?? (kind === "message" ? tx("New message in a request") : tx("New request"));
  // Without the name when the list of sites is late: nothing else would say this alert, which counts as said by now.
  const name = !words && widgetId ? await Promise.race([siteName(widgetId), new Promise((late) => setTimeout(late, 1500, ""))]) : "";
  // As the push says it (inbox/alerts.ts): the request's number, then where from.
  const site = words ? words.body : [number ? numberText(number) : "", name].filter(Boolean).join(" · ");
  const text = [title, site].filter(Boolean).join(": ");
  // Someone else signed in meanwhile: it is not theirs.
  if (signedIn.aborted) return;
  if (inFront()) {
    if (alertsOn() && !showing(conversationId) && (words || !onInbox())) sayHere({ kind, conversationId, isNew: kind === "request" && !words, text, view: words?.view });
    else announce(text);
    return;
  }
  if (counted || showing(conversationId) || !alertsOn()) return;
  await showAlert(title, { body: site, conversationId, view: kind === "message" ? "mine" : "waiting", kind, event: key });
}

/** How long an alert handed over by the worker waits here: what this tab says by itself has been said by then. */
const HANDED_MS = 2000;
/**
 * The push of an alert the worker (alerts/sw.js) left to this tab, in front: said here unless it was. By itself the tab
 * says a message, and a request new to its list; not one asked again, a contact left on it, or the reminder to the
 * administrators.
 */
function handed({ kind, conversationId, event, who, title, body, view }) {
  setTimeout(() => whose(who) === "mine" && void alertHere({ kind, conversationId, key: event, words: { title, body, view } }, true), HANDED_MS);
}

/** A waiting request as alerts tell it apart (1.0.55): moved to another group, it is new to that group's people. */
export const requestKey = (c) => `${c.id}:${c.team?.id ?? ""}`;

/**
 * The requests to announce against the last answer `prev`: those not in it (by requestKey; by id against an answer kept
 * before 1.0.55), and only those the server's alert goes to this person for (`alertMe`: their group's, or everyone's who
 * may answer it). The count is not affected.
 */
export const freshRequests = (items, prev) => {
  const known = new Set(prev?.keys ?? prev?.ids ?? []);
  return items.filter((c) => c.alertMe === true && !known.has(prev?.keys ? requestKey(c) : c.id));
};

/** Three notifications at most for those that come together; the tab in front says how many they are. */
function announceNew(fresh) {
  for (const [i, c] of fresh.slice(0, 50).entries())
    void alertHere({ kind: "request", conversationId: c.id, widgetId: c.widgetId, number: c.requestNumber, key: `request:${requestKey(c)}:${c.assignment ?? ""}:${c.handoffNotifiedAt ?? ""}`, counted: i >= 3 });
}

/** The check on its way: when what it shows was asked for (`at`), and its end (`done`). */
let running = null;
/**
 * Shows the count as it is since `since`: the answer kept by any tab when it is that recent, else asked for. One check at a
 * time; one asked before `since` is followed by another, so a change during a check is never left out. Without `since`, the
 * routine check: every EVERY, or every HIDDEN_EVERY while the stream says what changes. `lent`: the Inbox's own reading of
 * every request waiting, asked for `at` (its `items` come as null when it did not get them all, and fail when it was
 * refused; `signal`: aborted when the page dropped it). `byPage`: with a page's own numbers, which knows when to ask.
 */
async function check(since = null, { lent = null, byPage = false } = {}) {
  const signedIn = identitySignal();
  while (running && since !== null && running.at < since) await running.done;
  // Someone else signed in meanwhile: neither the question nor what was lent is theirs.
  if (signedIn.aborted) return;
  if (!running) {
    const mine = (running = { at: Date.now() });
    mine.done = runCheck(mine, since, lent, byPage)
      .catch(() => {})
      .finally(() => running === mine && (running = null));
  }
  return running.done;
}

/**
 * What `begin(signal)` answers, or a rejection when it has no answer in time (its requests are given up then: `late`) or
 * someone else signs in (an answer that never comes, session.js).
 */
function inTime(begin) {
  const over = new AbortController();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(reject, answerWithin(), Object.assign(new Error("no answer"), { late: true }));
    over.signal.addEventListener("abort", () => clearTimeout(timeout));
    identitySignal().addEventListener("abort", () => reject(new Error("signed out")), { signal: over.signal });
    begin(over.signal).then(resolve, reject);
  }).finally(() => over.abort());
}

/** Runs `fn` once no other tab of this person asks the same (Web Locks): then its answer may be there. Waits 5 s at most. */
async function alone(fn) {
  if (!navigator.locks) return fn();
  let began = false;
  try {
    return await navigator.locks.request(`${sharedKey()}:asking`, { signal: AbortSignal.timeout(5000) }, () => ((began = true), fn()));
  } catch (err) {
    if (began) throw err;
    return fn();
  }
}

/** Every request waiting, page after page in the server's stable order, so each is counted once: { all, more }. */
async function readWaiting(signal) {
  const all = [];
  let cursor = null;
  do {
    const r = await api("GET", `/conversations?handoff=waiting&sort=waiting_oldest&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, undefined, { background: { signal } });
    all.push(...r.items);
    cursor = r.nextCursor;
  } while (cursor && all.length < MOST);
  return { all, more: !!cursor };
}

/** Asks the server unless a tab has an answer since `since`, shows the count, announces new requests (see check). */
async function runCheck(mine, since, lent, byPage) {
  clearTimeout(timer);
  timer = null;
  if (!watching()) return show(null);
  const signedIn = identitySignal();
  const s = alertSettings();
  // A hidden tab waits for its next visit, unless something changed or someone asked to be told meanwhile.
  if (since === null && hidden() && !s.sound && !alertsOn()) return;
  const every = () => (hidden() || stream?.live() ? HIDDEN_EVERY : EVERY);
  const from = since ?? Date.now() - every() + 3000;
  /** Shows what a tab knows, when it is recent enough. */
  const known = () => {
    const state = readShared();
    if (!state || state.at < from) return false;
    mine.at = state.at;
    show(state);
    return true;
  };
  // Signed out of this tab under the page ("Sign in again", open or closed): nothing is asked, so a check in the
  // background never asks the person to sign in again; their next step does, and the checks go on once signed in.
  // While the server refuses, nothing is asked either (pause.js).
  let owed = false;
  if (!known() && signedInHere() && (byPage || Date.now() >= pausedUntil())) {
    const began = Date.now();
    try {
      await alone(async () => {
        if (signedIn.aborted || known()) return;
        let at = (mine.at = lent?.at ?? Date.now());
        const items = lent ? await inTime(() => lent.items) : null;
        const { all, more } = items ? { all: items, more: false } : ((at = mine.at = Date.now()), await inTime(readWaiting));
        // Read for the one before: nothing of it is shown or kept for whoever is signed in now.
        if (signedIn.aborted) return;
        answered(at);
        if (!watching()) return show(null);
        // Read again: another tab may have answered meanwhile, and told about the same requests.
        const prev = readShared();
        const fresh = prev && Date.now() - prev.at < RECENT ? freshRequests(all, prev) : [];
        // One asked later than this has answered already (where tabs cannot wait for each other): that one stays.
        const state = prev?.at > at ? prev : { at, ids: all.map((c) => c.id), keys: all.map(requestKey), more };
        if (state !== prev) writeShared(state);
        show(state);
        if (fresh.length) announceNew(fresh);
      });
    } catch (err) {
      // A round the page dropped (lib/live.js) is no refusal, nor one of whoever was signed in before.
      if (!signedIn.aborted && signedInHere() && !lent?.signal.aborted) refused(lent?.at ?? began, { late: !!err?.late });
      owed = true;
    }
    // Whoever is signed in now has checks of their own.
    if (signedIn.aborted) return;
  } else owed = Date.now() < pausedUntil();
  // A little random, so tabs opened together do not ask together. With the stream open, it says what changed. A change
  // without an answer is asked again as soon as the pause is over, by the page before all if it can.
  clearTimeout(timer);
  const again = owed && since !== null;
  timer = setTimeout(() => check(again ? since : null), again ? Math.max(0, pausedUntil() - Date.now()) + 1000 + Math.random() * 1000 : every() + Math.random() * 5000);
}

// ------------------------------------------------------------------ the pages that show requests (1.0.58)
const pages = new Set();
/** When a change was last heard: a page whose reading began before it reads again (lib/live.js). */
let changedAt = 0;
export const lastInboxChange = () => changedAt;
/** Whether the stream says what changes, here or in the tab that follows it for all. */
export const inboxLive = () => !!stream?.live();
/**
 * Calls `fn(event, again)` at every change of the inbox, in every tab and as it comes: `event` is the stream's (null: any
 * may have been missed); `again`: nothing changed, but this tab is looked at again or the connection is back. `fn` returns
 * true when it reads the number of requests waiting itself (showWith). Returns what ends it.
 */
export function onInboxChange(fn) {
  pages.add(fn);
  return () => void pages.delete(fn);
}
const tellPages = (event, again = false) => [...pages].map((fn) => fn(event, again)).some(Boolean);
/** For a page that shows the count with its own numbers: it is asked again, unless a tab has it `since`; `lent`: see check. */
export const countSince = (since, lent = null, byPage = false) => (watching() ? check(since, { lent, byPage }) : Promise.resolve());

// ------------------------------------------------------------------ the inbox's stream (1.0.55)
let stream = null;
let soon = null;
/** The count is asked again for a change: no sooner than this after the last time, and when that was. */
const COUNT_MS = 500;
let countedAt = 0;
/**
 * A change: told to the page on screen, and the count asked again shortly (changes come in bursts) by the tab that follows
 * the stream; the others (`told`) read it from what that one keeps, and ask when it did not. A visitor's message to this
 * person is said at once. `e` null: changes may have been missed. One that is only a message (`request` false, 1.0.58)
 * leaves the count as it is.
 */
function changed(e, told = false) {
  if (e?.kind === "message" && e.conversationId) void alertHere({ kind: "message", conversationId: e.conversationId, widgetId: e.widgetId, number: e.requestNumber, key: `message:${e.messageId ?? `${e.conversationId}:${e.id ?? Date.now()}`}` });
  changedAt = Date.now();
  if (tellPages(e) || e?.request === false) return;
  soon ??= setTimeout(() => {
    soon = null;
    countedAt = Date.now();
    check(changedAt);
  }, told ? 1500 : Math.max(moment(600), countedAt + COUNT_MS - Date.now()));
}
/**
 * One tab of this person follows the stream and tells the others (BroadcastChannel): a browser opens only a few
 * connections to one server over HTTP/1.1, and a stream per tab would use them up. When that tab closes, or its sign-in
 * is over, another takes over (Web Locks). It says too that the stream goes on (each minute, when it opens again) or that
 * it is down (1.0.58). `live()`: followed here, or heard from the tab that follows it within the last 75 s.
 */
function follow() {
  if (stream || !watching()) return;
  const name = `m-ai-a-admin-inbox:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
  const shared = "BroadcastChannel" in window && navigator.locks ? new BroadcastChannel(name) : null;
  const stopper = new AbortController();
  let own = null;
  let heard = 0;
  shared?.addEventListener("message", (m) => {
    const up = m.data?.live;
    heard = up === false ? 0 : Date.now();
    if (up === undefined) changed(m.data, true);
  });
  /** Follows it until this tab is closed or signed out (null), or it is refused: { status, sentWith }. */
  const lead = () =>
    new Promise((resolve) => {
      const following = (own = followEvents("/conversations/events", {
        // Gone on from where it was: what came meanwhile comes now, and nothing else is to be read again.
        onOpen: ({ resumed }) => (resumed ? shared?.postMessage({ live: true }) : (shared?.postMessage(null), changed(null))),
        onEvent: (e) => (shared?.postMessage(e), changed(e)),
        onDown: () => shared?.postMessage({ live: false }),
        // Another tab of this person, whose sign-in goes on, follows it from here.
        onRefused: (status, sentWith) => ((own = null), (heard = 0), resolve({ status, sentWith })),
      }));
      stopper.signal.addEventListener("abort", () => (following.stop(), resolve(null)), { once: true });
    });
  (async () => {
    for (;;) {
      const over = shared ? await navigator.locks.request(name, { signal: stopper.signal }, lead) : await lead();
      if (over?.status !== 401) return;
      await signedInAgain(over.sentWith, stopper.signal);
      if (stopper.signal.aborted) return;
    }
  })().catch(() => {});
  stream = {
    stop: () => (stopper.abort(), shared?.close()),
    live: () => (own ? own.live() : Date.now() - heard < 75_000),
  };
}

/** Starts (or, after the menu was drawn again, shows again) the count. Safe to call many times. */
export function watchWaiting() {
  if (!started) {
    started = true;
    // Looked at again, or connected again: the page reads what it shows, the count with it.
    const again = (e) => {
      const online = e.type === "online";
      if (online) askedFor(online);
      if (hidden()) return;
      askedFor();
      if (!tellPages(null, true)) void check(Date.now() - FRESH);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    navigator.serviceWorker?.addEventListener("message", (e) => e.data?.type === "m-ai-a-say" && watching() && handed(e.data.alert));
    // Another tab asked: show its answer here too.
    window.addEventListener("storage", (e) => e.key === sharedKey() && watching() && show(readShared()));
    // Browsers play sound only after a click or a key in the page: get ready at the first one.
    const unlock = () => {
      if (!alertSettings().sound) return;
      audio ??= new AudioContext();
      if (audio.state === "suspended") audio.resume().catch(() => {});
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
  }
  show(recent());
  hearFronts();
  follow();
  check();
}

/** Asks again now, such as after taking over or resolving a request. */
export const checkWaitingNow = () => watching() && (askedFor(), check(Date.now()));

/** Signed out: no count and no checks. */
export function stopWaiting() {
  clearTimeout(timer);
  clearTimeout(soon);
  timer = soon = held = null;
  stream?.stop();
  stream = null;
  fronts?.close();
  fronts = null;
  titleCount("");
}
// Someone else signs in: the check of the one before never answers (see changeIdentity), and theirs starts afresh.
onIdentityChange(() => {
  stopWaiting();
  running = null;
  forgetPause();
  siteNames = null;
  messageSaid.clear();
});

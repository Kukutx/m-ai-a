// ------------------------------------------------------------------ requests waiting for a person
// Their number in the tab title and on the Inbox menu item, for whoever can read conversations, at once through the
// inbox's stream (1.0.55; checked every 25 s besides). For people who answer: a sound when turned on in this browser,
// and a notification when they turned alerts on for this computer (alerts.js) and the tab is not in front, for a new
// request and for a visitor's message in a request they handle; never with what the visitor wrote. The page shows it
// even where the browser's worker shows the same by push, with the same tag (one notification), so an alert never
// depends on the push service alone. Open tabs share one check: the last answer is kept in localStorage, and a tab
// asks the server only when it is old.
import { alertsOn, answers, showAlert } from "./alerts.js";
import { allowed, me } from "./auth.js";
import { titleCount } from "./brand.js";
import { followEvents } from "./follow.js";
import { plural, tx } from "./i18n.js";
import { onIdentityChange } from "./session.js";
import { announce, api, fmtNumber, h, srOnly } from "./ui.js";

/** How often to check while the tab is in view, and while it is hidden (only with alerts on). */
const EVERY = 25_000;
const HIDDEN_EVERY = 60_000;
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

/** The sound, as chosen in this browser (off at first). `notify`: the browser notification of 1.0.54, now alerts.js. */
export function alertSettings() {
  try {
    return { sound: false, notify: false, ...JSON.parse(localStorage.getItem(SETTINGS) ?? "{}") };
  } catch {
    return { sound: false, notify: false };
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

/** The count in the tab title and on the Inbox menu item; nothing when nobody waits. */
function show(state) {
  const n = watching() && state ? state.ids.length : 0;
  const text = n ? `${fmtNumber(n)}${state.more ? "+" : ""}` : "";
  titleCount(text);
  const item = document.querySelector('.nav [data-view="inbox"]');
  if (!item) return;
  item.querySelector(".nav-count")?.remove();
  if (n) item.append(h("span", { class: "nav-count" }, h("span", { "aria-hidden": "true", text }), srOnly(plural(n, tx("{0} request waiting", text), tx("{0} requests waiting", text)))));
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

/** Each alert once in this browser: the open tabs follow the same stream. */
const ALERTED = () => `m-ai-a-admin-alerted:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
function firstToAlert(key) {
  try {
    const now = Date.now();
    const seen = Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(ALERTED()) ?? "{}")).filter(([, at]) => now - at < 60_000));
    if (seen[key]) return false;
    seen[key] = now;
    localStorage.setItem(ALERTED(), JSON.stringify(seen));
  } catch {}
  return true;
}

/**
 * Says that a request came (`request`) or that a visitor wrote in one the person handles (`message`): the sound when on;
 * a notification when alerts are on here and this tab is not in front; words for a screen reader otherwise. No visitor
 * text: notifications can show on a locked or shared screen.
 */
async function alertHere(kind, conversationId, widgetId, key) {
  if (!answers() || !firstToAlert(key)) return;
  if (alertSettings().sound) chime();
  const title = kind === "message" ? tx("New message in a request") : tx("New request");
  const site = widgetId ? await siteName(widgetId) : "";
  const front = document.visibilityState === "visible" && document.hasFocus();
  if (front || !alertsOn()) {
    if (front) announce([title, site].filter(Boolean).join(": "));
    return;
  }
  await showAlert(title, { body: site, conversationId, view: kind === "message" ? "mine" : "waiting", kind });
}

function announceNew(fresh) {
  for (const c of fresh.slice(0, 3)) void alertHere("request", c.id, c.widgetId, `request:${c.id}:${c.waitingSince ?? ""}`);
}

let running = null;
/** One check at a time: focus and visibility often arrive together. */
const check = (force = false) => (running ??= runCheck(force).finally(() => (running = null)));

/** Asks the server when the shared answer is old (or `force`), shows the count, announces new requests. */
async function runCheck(force) {
  clearTimeout(timer);
  timer = null;
  if (!watching()) return show(null);
  const s = alertSettings();
  // A hidden tab waits for its next visit, unless someone asked to be told meanwhile.
  if (hidden() && !s.sound && !alertsOn()) return;
  const before = readShared();
  if (!force && before && Date.now() - before.at < EVERY - 3000) show(before);
  else {
    try {
      const ids = [];
      const items = [];
      let cursor = null;
      // Page after page in the server's stable order, so every waiting request is counted once.
      do {
        const r = await api("GET", `/conversations?handoff=waiting&sort=waiting_oldest&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
        ids.push(...r.items.map((c) => c.id));
        items.push(...r.items);
        cursor = r.nextCursor;
      } while (cursor && ids.length < MOST);
      if (!watching()) return show(null);
      // Read again: another tab may have answered meanwhile, and told about the same requests.
      const prev = readShared();
      const known = new Set(prev?.ids ?? []);
      const fresh = prev && Date.now() - prev.at < RECENT ? items.filter((c) => !known.has(c.id)) : [];
      const state = { at: Date.now(), ids, more: !!cursor };
      writeShared(state);
      show(state);
      if (fresh.length) announceNew(fresh);
    } catch {
      // Tried again at the next check.
    }
  }
  // A little random, so tabs opened together do not ask together. With the stream open, it says what changed.
  timer = setTimeout(() => check(), (hidden() || stream?.live() ? HIDDEN_EVERY : EVERY) + Math.random() * 5000);
}

// ------------------------------------------------------------------ the inbox's stream (1.0.55)
let stream = null;
let soon = null;
/**
 * A change: the count asked again shortly (changes come in bursts) by the tab that follows the stream, and read from
 * what it keeps by the others (`told`); a visitor's message to this person said at once.
 */
function changed(e, told = false) {
  if (e?.kind === "message" && e.conversationId) void alertHere("message", e.conversationId, e.widgetId, `message:${e.conversationId}:${e.id ?? Date.now()}`);
  clearTimeout(soon);
  soon = setTimeout(() => check(!told), told ? 1500 : 400);
}
/**
 * One tab of this person follows the stream and tells the others (BroadcastChannel): a browser opens only a few
 * connections to one server over HTTP/1.1, and a stream per tab would use them up. When that tab closes, another takes
 * over (Web Locks). `live()`: followed here, or heard from the tab that follows it within the last 90 s.
 */
function follow() {
  if (stream || !watching()) return;
  const name = `m-ai-a-admin-inbox:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
  const shared = "BroadcastChannel" in window && navigator.locks ? new BroadcastChannel(name) : null;
  const stopper = new AbortController();
  let own = null;
  let heard = 0;
  shared?.addEventListener("message", (m) => {
    heard = Date.now();
    changed(m.data, true);
  });
  const lead = () => {
    own = followEvents("/conversations/events", {
      onOpen: () => (changed(null), shared?.postMessage(null)),
      onEvent: (e) => (changed(e), shared?.postMessage(e)),
    });
    return new Promise((resolve) => stopper.signal.addEventListener("abort", () => (own.stop(), resolve()), { once: true }));
  };
  if (shared) navigator.locks.request(name, { signal: stopper.signal }, lead).catch(() => {});
  else void lead();
  stream = {
    stop: () => (stopper.abort(), shared?.close()),
    live: () => (own ? own.live() : Date.now() - heard < 90_000),
  };
}

/** Starts (or, after the menu was drawn again, shows again) the count. Safe to call many times. */
export function watchWaiting() {
  if (!started) {
    started = true;
    document.addEventListener("visibilitychange", () => !hidden() && check());
    window.addEventListener("focus", () => check());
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
  const known = readShared();
  show(known && Date.now() - known.at < RECENT ? known : null);
  follow();
  check();
}

/** Asks again now, such as after taking over or resolving a request. */
export const checkWaitingNow = () => watching() && check(true);

/** Signed out: no count and no checks. */
export function stopWaiting() {
  clearTimeout(timer);
  clearTimeout(soon);
  timer = null;
  stream?.stop();
  stream = null;
  titleCount("");
}
// Someone else signs in: the check of the one before never answers (see changeIdentity), and theirs starts afresh.
onIdentityChange(() => {
  stopWaiting();
  running = null;
  siteNames = null;
});

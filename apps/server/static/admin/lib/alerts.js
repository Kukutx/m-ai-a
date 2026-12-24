// ------------------------------------------------------------------ alerts on this computer (1.0.55)
// For people who answer requests: a notification on this computer when a request comes, or a visitor writes in a
// request they handle. Off until the person turns it on here (the browser asks for permission only after that click).
// A console tab in the background says so itself (waiting.js), so an alert never depends on the push service alone;
// with push (where the server and the browser offer it) the browser's worker (alerts/sw.js) says it also while every
// console tab is closed, for as long as this sign-in lasts. Both show one notification per request (the same tag).
// Opening the console again on another day registers the computer again with the new sign-in, without asking.
import { allowed, askToSignInAgain, me } from "./auth.js";
import { LANG, tx } from "./i18n.js";
import { identitySignal, onIdentityChange } from "./session.js";
import { api, fmtDate, h, signedInHere } from "./ui.js";

const WORKER = "/admin/alerts/sw.js";
const SCOPE = "/admin/alerts/";
/** Whose alerts this browser's push subscription carries: one person at a time. */
const OWNER = "m-ai-a-admin-alerts-owner";
// The push address this browser last registered: a subscription the browser replaced (Safari and Firefox do) is
// registered again, also while the server still has the old one.
const ENDPOINT = "m-ai-a-admin-alerts-endpoint";
const onKey = () => `m-ai-a-admin-alerts:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
const ownerId = () => `${me?.tenantId ?? ""}:${me?.id ?? ""}`;
/** Still the person who started it: false once someone else signed in here meanwhile (a browser's answer can take long). */
const stillWho = () => {
  const signal = identitySignal();
  const who = ownerId();
  return () => !signal.aborted && ownerId() === who;
};

/** Whether this person may get alerts: a console user who answers requests. */
export const answers = () => me?.type === "user" && allowed("conversations:reply");
export const notificationsSupported = () => "Notification" in window;
const workerSupported = () => window.isSecureContext && "serviceWorker" in navigator && notificationsSupported();
const pushSupported = () => workerSupported() && "PushManager" in window;

/** Turned on in this browser by this person, and still allowed by the browser. */
export function alertsOn() {
  try {
    return answers() && notificationsSupported() && Notification.permission === "granted" && localStorage.getItem(onKey()) === "1";
  } catch {
    return false;
  }
}
function setOn(on) {
  try {
    if (on) localStorage.setItem(onKey(), "1");
    else localStorage.removeItem(onKey());
  } catch {}
}

let pushing = false;
let connecting = null;
let resuming = null;
let checkedAt = 0;
/** Whether push is registered here with this sign-in, as last checked (the server may forget it since: see refreshPush). */
export const pushActive = () => pushing && alertsOn();
onIdentityChange(() => {
  pushing = false;
  connecting = null;
  resuming = null;
  checkedAt = 0;
});

/**
 * This computer being registered with this sign-in (1.0.56), for a page that says who gets alerts: what the server knows
 * meanwhile is from before it, so the page reads it again once this ends. It ends when the registration does, well or
 * badly, or after half a minute (a network that blocks the push service can keep a browser trying); null: none is under way.
 */
export function registering() {
  const now = alertsOn() ? (resuming ?? connecting) : null;
  return now && Promise.race([now, new Promise((resolve) => setTimeout(resolve, 30_000))]);
}

const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const sameKey = (sub, key) => {
  const had = sub?.options?.applicationServerKey;
  if (!had) return false;
  const a = new Uint8Array(had);
  const b = keyBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

/** The worker's registration, once it is active (its scope holds no page, so `ready` would never come). */
async function worker() {
  const reg = await navigator.serviceWorker.register(WORKER, { scope: SCOPE, updateViaCache: "none" });
  // Registering a worker the browser already has asks the server for nothing: after an update it would keep the old one.
  if (reg.active) reg.update().catch(() => {});
  const w = reg.installing ?? reg.waiting ?? reg.active;
  if (w && w.state !== "activated") {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("the alerts worker did not start")), 15_000);
      w.addEventListener("statechange", () => {
        if (w.state === "activated") (clearTimeout(t), resolve());
        else if (w.state === "redundant") (clearTimeout(t), reject(new Error("the alerts worker stopped")));
      });
    });
  }
  return reg;
}

/** Drops this browser's push subscription: the push service then refuses it, and the server forgets it at its next alert. */
async function dropSubscription() {
  try {
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration(SCOPE);
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
    for (const n of (await reg?.getNotifications()) ?? []) n.close();
  } catch {}
  try {
    localStorage.removeItem(OWNER);
    localStorage.removeItem(ENDPOINT);
  } catch {}
}

/**
 * Registers this browser with this sign-in, when the server and the browser offer push; else alerts stay in the open
 * tab. The worker is registered either way: the tab shows its notifications through it, so a push and the tab's own
 * notification of the same request make one.
 */
function connectPush() {
  return (connecting ??= (async () => {
    checkedAt = Date.now();
    if (!workerSupported() || !alertsOn()) return (pushing = false);
    // Registered for the person who started it only, never for one who signed in while the browser answered.
    const same = stillWho();
    try {
      const reg = await worker();
      const state = pushSupported() ? await api("GET", "/me/alerts").catch(() => null) : null;
      if (!state?.push || !state.publicKey || !alertsOn() || !same()) return (pushing = false);
      let sub = await reg.pushManager.getSubscription();
      // Made with another key (the server's pair changed): made again.
      if (sub && !sameKey(sub, state.publicKey)) {
        await sub.unsubscribe();
        sub = null;
      }
      const had = !!sub && state.device && localStorage.getItem(ENDPOINT) === sub.endpoint;
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) });
      if (!alertsOn() || !same()) return (pushing = false);
      if (!had) await api("PUT", "/me/alerts/device", { subscription: sub.toJSON(), language: LANG });
      if (!same()) return (pushing = false);
      localStorage.setItem(OWNER, ownerId());
      localStorage.setItem(ENDPOINT, sub.endpoint);
      pushing = true;
    } catch {
      pushing = false;
    }
  })().finally(() => (connecting = null)));
}

/**
 * Checks again, at most every 5 minutes (when the tab goes to the background), that the server still has this
 * computer: it forgets one its push service refused many times in a row, and registers it again.
 */
export function refreshPush() {
  // Signed out of this tab under the page: asked again once signed in (a check in the background never asks to sign in).
  if (!alertsOn() || !signedInHere() || Date.now() - checkedAt < 5 * 60_000) return;
  void connectPush();
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && refreshPush());

/** Where an alert opens: its request, in the view it is in. */
export const requestHash = (conversationId, view) => (conversationId ? `#/inbox?tab=${view === "mine" ? "mine" : "waiting"}&c=${encodeURIComponent(conversationId)}` : "#/inbox");

const alertTag = (conversationId) => (conversationId ? `m-ai-a-${conversationId}` : "m-ai-a-test");
/** Whether a notification's `data` is of the alert `event` of this person's. */
const sameAlert = (d, event) => !!event && d?.event === event && d.who === ownerId();
/** Whether this alert is on screen already as a notification: the worker showed it while no console tab was in front. */
export async function onScreen(event, conversationId) {
  try {
    const reg = workerSupported() ? await navigator.serviceWorker.getRegistration(SCOPE) : null;
    return ((await reg?.getNotifications({ tag: alertTag(conversationId) })) ?? []).some((n) => sameAlert(n.data, event));
  } catch {
    return false;
  }
}

/**
 * Shows an alert on this computer: through the worker when registered, with the tag the worker's push uses, so the
 * same request shows once whichever comes first (the same `event` still on screen is left out, as the worker does; so
 * are several messages in a row to the same person within 20 s); else as a notification of this page. A click opens the request. Never with
 * what anyone wrote: `title` and `body` are fixed words and a site's name.
 */
export async function showAlert(title, { body = "", conversationId = "", view = "waiting", kind = "request", event = "" } = {}) {
  const tag = alertTag(conversationId);
  const hash = requestHash(conversationId, view);
  try {
    const reg = workerSupported() ? await navigator.serviceWorker.getRegistration(SCOPE) : null;
    if (reg?.active) {
      const who = ownerId();
      const recent = ({ data: d }) => (kind === "message" || !event || !d?.event) && d?.kind === kind && (!d.who || d.who === who) && Date.now() - (d.at ?? 0) < 20_000;
      const shown = (await reg.getNotifications({ tag })).some((n) => sameAlert(n.data, event) || recent(n));
      if (!shown) await reg.showNotification(title, { body, tag, renotify: true, data: { conversationId, view, kind, at: Date.now(), event, who } });
      return true;
    }
  } catch {}
  try {
    const n = new Notification(title, { body, tag });
    n.onclick = () => {
      window.focus();
      openAlert(hash);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/**
 * Turns alerts on for this computer, after the person's click: the browser's permission first, then push where offered.
 * { on, push } or { on: false, reason: "unsupported" | "blocked" | "dismissed" }.
 */
export async function turnAlertsOn() {
  if (!notificationsSupported()) return { on: false, reason: "unsupported" };
  // The browser may answer long after the click: by then someone else may be signed in here, who turned nothing on.
  const same = stillWho();
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (!same()) return { on: false, reason: "dismissed" };
  if (permission !== "granted") return { on: false, reason: permission === "denied" ? "blocked" : "dismissed" };
  setOn(true);
  await connectPush();
  return { on: true, push: pushing };
}

/** Turns them off for this computer: the server forgets it, and the browser drops its subscription. */
export async function turnAlertsOff() {
  setOn(false);
  pushing = false;
  await api("DELETE", "/me/alerts/device").catch(() => {});
  await dropSubscription();
}

/** The Inbox's settings in this browser (lib/waiting.js), where 1.0.54 kept its «Browser notification». */
const OLD_SETTINGS = "m-ai-a-admin-inbox-alerts";

/**
 * 1.0.54's «Browser notification» was a setting of this browser, whoever signed in: it does not carry over. Each person
 * turns alerts on with their own click; a permission the browser gave then is not asked again. The sound stays.
 */
function forgetOldNotification() {
  try {
    const old = JSON.parse(localStorage.getItem(OLD_SETTINGS) ?? "{}");
    if (!old || typeof old !== "object" || !("notify" in old)) return;
    delete old.notify;
    localStorage.setItem(OLD_SETTINGS, JSON.stringify(old));
  } catch {}
}

/**
 * Once signed in (each page load): another person's subscription held by this browser is dropped; this person's alerts,
 * when on here, are registered with this sign-in (a new one each day).
 */
export function resumeAlerts() {
  if (!me) return Promise.resolve();
  const run = (async () => {
    let owner = null;
    try {
      owner = localStorage.getItem(OWNER);
    } catch {}
    if (owner && owner !== ownerId()) await dropSubscription();
    forgetOldNotification();
    if (alertsOn()) await connectPush();
  })().finally(() => resuming === run && (resuming = null));
  return (resuming = run);
}

/** Signing out: this browser keeps no subscription, so nobody signing in after gets this person's alerts. */
export async function alertsSignedOut() {
  pushing = false;
  await dropSubscription();
}

/**
 * A test notification, as alerts come: through the push service when this computer is registered for it, else shown by
 * this page. `{ ok, via: "push" | "page" }`, or `{ ok: false, reason }`: `push_failed` when the push service did not
 * take it (the server cannot reach it, or it refused), `failed` when nothing could be shown. Never a page notification
 * passed off as a push.
 */
export async function testAlert() {
  if (!alertsOn()) return { ok: false, reason: "failed" };
  if (pushActive()) {
    let r = await api("POST", "/me/alerts/test").catch(() => null);
    // Forgotten by the server meanwhile: registered again, then tried once more.
    if (r?.reason === "no_device") {
      checkedAt = 0;
      await connectPush();
      if (pushActive()) r = await api("POST", "/me/alerts/test").catch(() => null);
    }
    if (r?.sent) return { ok: true, via: "push" };
    if (pushActive()) return { ok: false, reason: "push_failed" };
  }
  return (await showAlert(tx("Test notification"), { body: tx("Alerts reach this device.") })) ? { ok: true, via: "page" } : { ok: false, reason: "failed" };
}

/**
 * What this tab answers when the worker asks whether an alert for `who` is its person's (none: a push of a server before
 * 1.0.56, for whoever this browser's subscription carries): "mine" when that person is signed in here, "out" when nobody
 * is, "other" when someone else is.
 */
export function whose(who) {
  if (!me) return "out";
  let owner = who;
  try {
    owner ||= localStorage.getItem(OWNER);
  } catch {}
  if (owner && owner !== ownerId()) return "other";
  return signedInHere() ? "mine" : "out";
}

/** Opens an alert's request, from a click on it. One this tab shows already stays as it is, with the reply being written. */
export function openAlert(hash) {
  const request = (at) => (at.startsWith("#/inbox?") ? new URLSearchParams(at.slice(8)).get("c") : null);
  if (!request(hash) || request(hash) !== request(location.hash)) location.hash = hash;
  else if (!signedInHere()) askToSignInAgain();
}

// A click on a notification shown by the worker, with a console tab open: the worker asks each tab whose it is, and the
// one it picks goes to the request. The browser replaced or ended this computer's subscription (the worker says so):
// registered again at once.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "m-ai-a-whose") {
      e.ports[0]?.postMessage({ tab: whose(e.data.who) });
      return;
    }
    if (e.data?.type === "m-ai-a-push-changed") {
      checkedAt = 0;
      if (alertsOn() && signedInHere()) void connectPush();
      return;
    }
    const hash = e.data?.type === "m-ai-a-open" ? e.data.hash : null;
    if (typeof hash === "string" && /^#\/inbox(?:\?[\w=&%.-]*)?$/.test(hash)) openAlert(hash);
  });
}

// ------------------------------------------------------------------ the switch (Inbox and My account)

/**
 * An iPhone or iPad gives notifications only to a page opened from the Home screen, from iOS 16.4 on and whatever the
 * browser: whether this one is open in a browser there, with that step still to do. An iPad says it is a Mac, with a
 * screen one touches.
 */
export function needsHomeScreen(nav = navigator) {
  if (notificationsSupported() || nav.standalone) return false;
  const ua = nav.userAgent;
  if (!/iPhone|iPad|iPod/.test(ua) && !(/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return false;
  // On an older one the Home screen changes nothing.
  const [, major, minor] = / OS (\d+)_(\d+)/.exec(ua) ?? /Version\/(\d+)\.(\d+)/.exec(ua) ?? [];
  return !major || Number(major) > 16 || (Number(major) === 16 && Number(minor) >= 4);
}

/** Why it cannot be turned on, in words; null when it can. */
export function blockedText() {
  if (!notificationsSupported()) return tx("This browser cannot show notifications.");
  if (Notification.permission === "denied") return tx("The browser blocks notifications for this site: allow them in the browser's site settings, then try again.");
  return null;
}

/**
 * The state and the buttons: «Turn on notifications» while off; while on, what reaches this device,
 * a test and «Turn off». `onChange` after each change (the Inbox redraws its offer).
 */
export function alertsPanel({ onChange = () => {} } = {}) {
  const box = h("div", { class: "alerts-panel" });
  const note = h("p", { class: "small muted", role: "status", "aria-live": "polite" });
  const draw = () => {
    const on = alertsOn();
    if (needsHomeScreen()) {
      box.replaceChildren(
        h("p", { text: tx("On an iPhone or iPad, notifications reach the console only when it is opened from the Home screen:") }),
        h(
          "ol",
          { class: "alerts-steps" },
          h("li", { text: tx("Tap Share in the browser (it may be behind «···»).") }),
          h("li", { text: tx("Choose «Add to Home Screen».") }),
        ),
        h("p", { class: "muted", text: tx("Then open the console from its icon, sign in and turn on notifications here.") }),
      );
      return;
    }
    const blocked = blockedText();
    const status = on
      ? h("p", {}, h("strong", { text: tx("Notifications are on for this device.") }), " ", pushActive() ? tx("They come also with the console closed, while you stay signed in here.") : tx("They come while the console is open in a tab."))
      : h("p", { class: "muted", text: tx("A notification on this device when a request comes, or the person writes in a request you handle, also with the console closed. It never shows what anyone wrote.") });
    const buttons = on
      ? h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn",
            type: "button",
            text: tx("Send a test"),
            onclick: async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              note.textContent = "";
              const r = await testAlert();
              note.textContent = r.ok
                ? r.via === "push"
                  ? tx("Test sent: it shows among this device's notifications.")
                  : tx("Test shown. Without push on this device, alerts come only while the console is open in a tab.")
                : r.reason === "push_failed"
                  ? tx("The test did not reach this device: the server could not hand it to the browser's notification service (its network may block it). Until that is solved, alerts come only while the console is open in a tab.")
                  : tx("The test could not be shown. Check that this browser and the system allow notifications from this site.");
              b.disabled = false;
              void showDevice();
            },
          }),
          h("button", {
            class: "btn ghost",
            type: "button",
            text: tx("Turn off"),
            onclick: async () => {
              await turnAlertsOff();
              note.textContent = tx("Notifications are off for this device.");
              draw();
              onChange();
            },
          }),
        )
      : h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn primary",
            type: "button",
            disabled: !notificationsSupported(),
            text: tx("Turn on notifications"),
            onclick: async (e) => {
              const b = e.currentTarget;
              b.disabled = true;
              note.textContent = "";
              const r = await turnAlertsOn();
              b.disabled = false;
              if (!r.on) note.textContent = r.reason === "dismissed" ? tx("The browser did not allow notifications. Try again and choose Allow.") : blockedText() ?? "";
              draw();
              onChange();
            },
          }),
        );
    box.replaceChildren(status, ...(on ? [device] : []), ...(blocked && !on ? [h("p", { class: "small", text: blocked })] : []), buttons, note);
    if (on) void showDevice();
  };
  // What the server knows of this computer: the last alert its push service took, or the ones it did not.
  const device = h("p", { class: "small muted alerts-device" });
  const showDevice = async () => {
    device.textContent = "";
    device.classList.remove("warn");
    if (!pushActive()) return;
    const s = await api("GET", "/me/alerts").catch(() => null);
    if (!s?.device) return;
    if (s.failures >= 3) {
      device.classList.add("warn");
      device.textContent = tx("The last alerts did not reach this device: the server cannot hand them to the browser's notification service. Until that is solved, alerts come only while the console is open in a tab.");
    } else if (s.lastSentAt) {
      device.textContent = tx("Last alert sent to this device: {0}", fmtDate(s.lastSentAt));
    }
  };
  draw();
  return box;
}

// ------------------------------------------------------------------ alerts on this computer (1.0.55)
// For people who answer requests: a notification on this computer when a request comes, or a visitor writes in a
// request they handle. Off until the person turns it on here (the browser asks for permission only after that click).
// While a console tab is open it says so itself (waiting.js); with push (where the server and the browser offer it) the
// browser's worker (alerts/sw.js) says it also while every console tab is closed, for as long as this sign-in lasts.
// Opening the console again on another day registers the computer again with the new sign-in, without asking.
import { allowed, me } from "./auth.js";
import { LANG, tx } from "./i18n.js";
import { onIdentityChange } from "./session.js";
import { api, h } from "./ui.js";

const WORKER = "/admin/alerts/sw.js";
const SCOPE = "/admin/alerts/";
/** Whose alerts this browser's push subscription carries: one person at a time. */
const OWNER = "m-ai-a-admin-alerts-owner";
const onKey = () => `m-ai-a-admin-alerts:${me?.tenantId ?? ""}:${me?.id ?? ""}`;
const ownerId = () => `${me?.tenantId ?? ""}:${me?.id ?? ""}`;

/** Whether this person may get alerts: a console user who answers requests. */
export const answers = () => me?.type === "user" && allowed("conversations:reply");
export const notificationsSupported = () => "Notification" in window;
const pushSupported = () => window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && notificationsSupported();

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
/** Whether the browser's worker shows the alerts here (push registered with this sign-in): the page then shows none itself. */
export const pushActive = () => pushing && alertsOn();
onIdentityChange(() => {
  pushing = false;
  connecting = null;
});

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
  } catch {}
}

/** Registers this browser with this sign-in, when the server and the browser offer push; else alerts stay in the open tab. */
function connectPush() {
  return (connecting ??= (async () => {
    pushing = false;
    if (!pushSupported()) return;
    const state = await api("GET", "/me/alerts").catch(() => null);
    if (!state?.push || !state.publicKey || !alertsOn()) return;
    try {
      const reg = await worker();
      let sub = await reg.pushManager.getSubscription();
      // Made with another key (the server's pair changed): made again.
      if (sub && !sameKey(sub, state.publicKey)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) });
      if (!alertsOn()) return;
      await api("PUT", "/me/alerts/device", { subscription: sub.toJSON(), language: LANG });
      localStorage.setItem(OWNER, ownerId());
      pushing = true;
    } catch {
      pushing = false;
    }
  })().finally(() => (connecting = null)));
}

/**
 * Turns alerts on for this computer, after the person's click: the browser's permission first, then push where offered.
 * { on, push } or { on: false, reason: "unsupported" | "blocked" | "dismissed" }.
 */
export async function turnAlertsOn() {
  if (!notificationsSupported()) return { on: false, reason: "unsupported" };
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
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

/**
 * Once signed in (each page load): another person's subscription held by this browser is dropped; this person's alerts,
 * when on here, are registered with this sign-in (a new one each day).
 */
export async function resumeAlerts() {
  if (!me) return;
  let owner = null;
  try {
    owner = localStorage.getItem(OWNER);
  } catch {}
  if (owner && owner !== ownerId()) await dropSubscription();
  if (alertsOn()) await connectPush();
}

/** Signing out: this browser keeps no subscription, so nobody signing in after gets this person's alerts. */
export async function alertsSignedOut() {
  pushing = false;
  await dropSubscription();
}

/** A test notification: through push when registered, else shown by this page. */
export async function testAlert() {
  if (pushActive()) {
    const r = await api("POST", "/me/alerts/test").catch(() => null);
    if (r?.sent) return true;
  }
  if (!alertsOn()) return false;
  try {
    const n = new Notification(tx("Test notification"), { body: tx("Alerts reach this computer."), tag: "m-ai-a-test" });
    setTimeout(() => n.close(), 8000);
    return true;
  } catch {
    return false;
  }
}

// A click on a notification shown by the worker, with a console tab open: that tab goes to the request.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    const hash = e.data?.type === "m-ai-a-open" ? e.data.hash : null;
    if (typeof hash === "string" && /^#\/inbox(?:\?[\w=&%.-]*)?$/.test(hash)) location.hash = hash;
  });
}

// ------------------------------------------------------------------ the switch (Inbox and My account)

/** Why it cannot be turned on, in words; null when it can. */
function blockedText() {
  if (!notificationsSupported()) return tx("This browser cannot show notifications.");
  if (Notification.permission === "denied") return tx("The browser blocks notifications for this site: allow them in the browser's site settings, then try again.");
  return null;
}

/**
 * The state and the buttons: «Turn on notifications on this computer» while off; while on, what reaches this computer,
 * a test and «Turn off». `onChange` after each change (the Inbox redraws its offer).
 */
export function alertsPanel({ onChange = () => {} } = {}) {
  const box = h("div", { class: "alerts-panel" });
  const note = h("p", { class: "small muted", role: "status", "aria-live": "polite" });
  const draw = () => {
    const on = alertsOn();
    const blocked = blockedText();
    const status = on
      ? h("p", {}, h("strong", { text: tx("Notifications are on for this computer.") }), " ", pushActive() ? tx("They come also with the console closed, while you stay signed in here.") : tx("They come while the console is open in a tab."))
      : h("p", { class: "muted", text: tx("A notification on this computer when a request comes, or a visitor writes in a request you handle, also with the console closed. It never shows what visitors write.") });
    const buttons = on
      ? h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn",
            type: "button",
            text: tx("Send a test"),
            onclick: async (e) => {
              e.currentTarget.disabled = true;
              note.textContent = (await testAlert()) ? tx("Test sent: it shows among this computer's notifications.") : tx("The test could not be sent. Try again.");
              e.currentTarget.disabled = false;
            },
          }),
          h("button", {
            class: "btn ghost",
            type: "button",
            text: tx("Turn off"),
            onclick: async () => {
              await turnAlertsOff();
              note.textContent = tx("Notifications are off for this computer.");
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
            text: tx("Turn on notifications on this computer"),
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
    box.replaceChildren(status, ...(blocked && !on ? [h("p", { class: "small", text: blocked })] : []), buttons, note);
  };
  draw();
  return box;
}

// The console's alerts while no console tab is in front (1.0.55): shows the notification a push carries, a click
// opens its request, and a subscription the browser replaced is passed on. Nothing else: no fetch handler and no cache, so the console's own files always come from the
// server (an upgrade is never served old code), and its scope (/admin/alerts/) holds no page. A push carries no visitor
// text: what happened («New request», «A colleague passed you a request»), the request's number and the site's name, and
// which request it opens.

self.addEventListener("install", () => self.skipWaiting());

/** The console's open tabs: the one in front first, then those in view in their window, then the last looked at. */
async function consoleTabs() {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const inView = (c) => Number(c.focused) * 2 + Number(c.visibilityState === "visible");
  return all.filter((c) => new URL(c.url).pathname.startsWith("/admin/")).sort((a, b) => inView(b) - inView(a));
}

/** How long the tabs have to say whose they are: the browser lets a click bring a tab forward for about a second. */
const ASK_MS = 400;
/**
 * What a tab says of an alert for `who` (alerts.js): "mine", that person is signed in there; "out", nobody is (its
 * sign-in page then opens the request); "other", someone else is. Null when it does not answer in time (a tab the browser
 * put to sleep, a page opened before 1.0.56).
 */
const ask = (tab, who) =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve(null), ASK_MS);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(e.data?.tab ?? null);
    };
    tab.postMessage({ type: "m-ai-a-whose", who }, [port2]);
  });
/** The open tab a click goes to: one of the person the alert is for, else one that did not say, else one signed out. */
async function tabFor(who) {
  const tabs = await consoleTabs();
  const answers = tabs.map((tab) => ask(tab, who));
  for (const [i, tab] of tabs.entries()) if ((await answers[i]) === "mine") return tab;
  const said = await Promise.all(answers);
  return tabs.find((_, i) => said[i] === null) ?? tabs.find((_, i) => said[i] === "out") ?? null;
}
/**
 * The console tab in front an alert for `who` is left to: only one where that person is signed in, and says so in time.
 * Any tab in front for a push that does not say who it is for (a server before 1.0.56). Null: none.
 */
async function tabInFront(who) {
  const front = (await consoleTabs()).filter((tab) => tab.focused);
  if (!who) return front[0] ?? null;
  const answers = await Promise.all(front.map((tab) => ask(tab, who)));
  return front[answers.indexOf("mine")] ?? null;
}

self.addEventListener("push", (event) => {
  let p = null;
  try {
    p = event.data ? event.data.json() : null;
  } catch {
    p = null;
  }
  if (!p || p.v !== 1 || typeof p.title !== "string") return;
  event.waitUntil(
    (async () => {
      const kind = ["request", "message", "passed", "unopened", "taken", "mention", "test"].includes(p.kind) ? p.kind : "request";
      const view = ["mine", "active"].includes(p.view) ? p.view : "waiting";
      const who = typeof p.who === "string" ? p.who : "";
      const id = typeof p.conversationId === "string" ? p.conversationId : "";
      const about = typeof p.event === "string" ? p.event : "";
      const body = typeof p.body === "string" ? p.body : "";
      // The person's console tab in front says it: no second alert on top of it. By itself it knows only of messages and
      // of requests new to its list, so it is handed the alert, and says it unless it has (lib/waiting.js). Chromium asks
      // for no notification while a tab of the site is in view; other browsers may end a subscription whose pushes show
      // none, so they get one that goes at once, without a sound. A test always shows.
      const front = kind === "test" ? null : await tabInFront(who);
      if (front) {
        if (who && about) front.postMessage({ type: "m-ai-a-say", alert: { kind, conversationId: id, event: about, who, title: p.title, body, view } });
        if (self.navigator.userAgentData) return;
        await self.registration.showNotification(p.title, { tag: "m-ai-a-quiet", silent: true });
        for (const n of await self.registration.getNotifications({ tag: "m-ai-a-quiet" })) n.close();
        return;
      }
      // One notification per request: a newer one replaces it and alerts again. The same alert still on screen (its
      // `event`), from the person's tab in the background or an earlier push, is replaced without a second sound; so are
      // several messages in a row to the same person, and what a server before 1.0.56 sends (it names no event), within 20 s.
      const tag = id ? `m-ai-a-${id}` : "m-ai-a-test";
      const same = ({ data: d }) => about && d?.event === about && d.who === who;
      const recent = ({ data: d }) => (kind === "message" || !about || !d?.event) && d?.kind === kind && (!who || !d.who || d.who === who) && Date.now() - (d.at ?? 0) < 20_000;
      const shown = kind !== "test" && (await self.registration.getNotifications({ tag })).some((n) => same(n) || recent(n));
      await self.registration.showNotification(p.title, {
        body,
        tag,
        renotify: !shown,
        silent: shown,
        data: { conversationId: id, view, kind, at: Date.now(), event: about, who },
      });
    })(),
  );
});

// The browser replaced or ended this subscription (Safari and Firefox do, e.g. when it expires or is revoked): a new
// one with the same key where the browser gave none, and the console's open tabs register it at once. With no tab
// open, the next console page registers it (its address is not the one registered).
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const key = event.oldSubscription?.options?.applicationServerKey;
      if (!event.newSubscription && key) await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => null);
      for (const tab of await consoleTabs()) tab.postMessage({ type: "m-ai-a-push-changed" });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { conversationId, view, who } = event.notification.data ?? {};
  const hash = conversationId ? `#/inbox?tab=${["mine", "active"].includes(view) ? view : "waiting"}&c=${encodeURIComponent(conversationId)}` : "#/inbox";
  event.waitUntil(
    (async () => {
      // An open console comes to the front and goes to the request (the page moves itself: this worker controls no page).
      const tab = await tabFor(who || null);
      const front = await tab?.focus().then(() => true, () => false);
      // None open, or the browser did not bring it forward (closed meanwhile): a new tab. Not even that: the open one
      // still goes to the request.
      if (!front && (await self.clients.openWindow(new URL(`/admin/${hash}`, self.location.origin).href).then(() => true, () => false))) return;
      tab?.postMessage({ type: "m-ai-a-open", hash });
    })(),
  );
});

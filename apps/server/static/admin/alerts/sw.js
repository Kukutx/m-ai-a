// The console's alerts while no console tab is in front (1.0.55): shows the notification a push carries, a click
// opens its request, and a subscription the browser replaced is passed on. Nothing else: no fetch handler and no cache, so the console's own files always come from the
// server (an upgrade is never served old code), and its scope (/admin/alerts/) holds no page. A push carries no visitor
// text: «New request» or «New message in a request», the site's name and which request it opens.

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
 * How long this browser remembers the events its alerts were about: longer than one can still come (the server drops an
 * alert after 5 minutes and tries a reminder for a few, and the push service keeps either for 5).
 */
const REMEMBER_MS = 60 * 60_000;
const memory = () =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open("m-ai-a-alerts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("said");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
/**
 * How long ago this browser said the event, by a push or in a console tab (alerts.js), and says it now: null when this
 * is the first time, or the browser keeps no memory. One at a time, so two that come together are not both the first.
 */
async function saidAgo(event) {
  try {
    const db = await memory();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("said", "readwrite");
        const said = tx.objectStore("said");
        const now = Date.now();
        let ago = null;
        said.get(event).onsuccess = (e) => {
          if (e.target.result === undefined) said.put(now, event);
          else ago = Math.max(0, now - e.target.result);
        };
        said.openCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (!c) return;
          if (now - c.value > REMEMBER_MS) c.delete();
          c.continue();
        };
        tx.oncomplete = () => resolve(ago);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
// A console tab says an event itself: it asks whether this browser has, and it counts as said from now on.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "m-ai-a-said" || typeof event.data.event !== "string") return;
  event.waitUntil(saidAgo(event.data.event).then((ago) => event.ports[0]?.postMessage({ ago })));
});

/** Shown and gone at once, without a sound: for a push that has nothing left to say, where the browser wants one shown. */
async function showNothing(title) {
  await self.registration.showNotification(title, { tag: "m-ai-a-quiet", silent: true });
  for (const n of await self.registration.getNotifications({ tag: "m-ai-a-quiet" })) n.close();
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
      const tabs = await consoleTabs();
      const kind = ["request", "message", "test"].includes(p.kind) ? p.kind : "request";
      // A console tab in front already says it (its own stream): no second alert on top of it. Chromium asks for no
      // notification while a tab of the site is in view; other browsers may end a subscription whose pushes show none,
      // so they get one that goes at once, without a sound. A test always shows.
      if (kind !== "test" && tabs.some((t) => t.focused)) {
        if (self.navigator.userAgentData) return;
        return showNothing(p.title);
      }
      const id = typeof p.conversationId === "string" ? p.conversationId : "";
      // One notification per request: a newer one replaces it and alerts again. The same event said before in this
      // browser, by its tab in the background or by an earlier push, makes no second sound however late it comes: its
      // notification is replaced as it is, or stays away when the person closed it. Several messages in a row sound once
      // in 20 s; so does what a server before 1.0.56 sends, which does not say what it is about.
      const tag = id ? `m-ai-a-${id}` : "m-ai-a-test";
      const about = kind !== "test" && typeof p.event === "string" ? p.event : "";
      const before = about ? await saidAgo(about) : null;
      const there = await self.registration.getNotifications({ tag });
      if (before !== null && !there.length) return showNothing(p.title);
      const recent = (n) => n.data?.kind === kind && Date.now() - (n.data?.at ?? 0) < 20_000;
      const shown = kind !== "test" && (before !== null || there.some((n) => recent(n) && (kind === "message" || !about || !n.data.event)));
      await self.registration.showNotification(p.title, {
        body: typeof p.body === "string" ? p.body : "",
        tag,
        renotify: !shown,
        silent: shown,
        data: { conversationId: id, view: p.view === "mine" ? "mine" : "waiting", kind, at: Date.now(), event: about },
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
  const hash = conversationId ? `#/inbox?tab=${view === "mine" ? "mine" : "waiting"}&c=${encodeURIComponent(conversationId)}` : "#/inbox";
  event.waitUntil(
    (async () => {
      // An open console comes to the front and goes to the request (the page moves itself: this worker controls no page).
      const tab = await tabFor(who ?? null);
      const front = await tab?.focus().then(() => true, () => false);
      // None open, or the browser did not bring it forward (closed meanwhile): a new tab. Not even that: the open one
      // still goes to the request.
      if (!front && (await self.clients.openWindow(new URL(`/admin/${hash}`, self.location.origin).href).then(() => true, () => false))) return;
      tab?.postMessage({ type: "m-ai-a-open", hash });
    })(),
  );
});

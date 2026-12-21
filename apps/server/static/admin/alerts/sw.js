// The console's alerts while no console tab is in front (1.0.55): shows the notification a push carries, a click
// opens its request, and a subscription the browser replaced is passed on. Nothing else: no fetch handler and no cache, so the console's own files always come from the
// server (an upgrade is never served old code), and its scope (/admin/alerts/) holds no page. A push carries no visitor
// text: «New request» or «New message in a request», the site's name and which request it opens.

self.addEventListener("install", () => self.skipWaiting());

/** The console's open tabs, the one in front first. */
async function consoleTabs() {
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  return all.filter((c) => new URL(c.url).pathname.startsWith("/admin/")).sort((a, b) => Number(b.focused) - Number(a.focused));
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
        await self.registration.showNotification(p.title, { tag: "m-ai-a-quiet", silent: true });
        for (const n of await self.registration.getNotifications({ tag: "m-ai-a-quiet" })) n.close();
        return;
      }
      const id = typeof p.conversationId === "string" ? p.conversationId : "";
      // One notification per request: a newer one replaces it and alerts again; the same one already shown by the
      // console's tab in the background (same tag, same kind, within 20 s) is replaced without a second sound.
      const tag = id ? `m-ai-a-${id}` : "m-ai-a-test";
      const shown = kind !== "test" && (await self.registration.getNotifications({ tag })).some((n) => n.data?.kind === kind && Date.now() - (n.data?.at ?? 0) < 20_000);
      await self.registration.showNotification(p.title, {
        body: typeof p.body === "string" ? p.body : "",
        tag,
        renotify: !shown,
        silent: shown,
        data: { conversationId: id, view: p.view === "mine" ? "mine" : "waiting", kind, at: Date.now() },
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
  const { conversationId, view } = event.notification.data ?? {};
  const hash = conversationId ? `#/inbox?tab=${view === "mine" ? "mine" : "waiting"}&c=${encodeURIComponent(conversationId)}` : "#/inbox";
  event.waitUntil(
    (async () => {
      const [tab] = await consoleTabs();
      // An open console goes to the request (the page moves itself: this worker controls no page); else a new tab.
      if (tab) {
        tab.postMessage({ type: "m-ai-a-open", hash });
        await tab.focus().catch(() => {});
        return;
      }
      await self.clients.openWindow(new URL(`/admin/${hash}`, self.location.origin).href);
    })(),
  );
});

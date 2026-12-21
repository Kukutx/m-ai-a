// The console's alerts while no console tab is in front (1.0.55): shows the notification a push carries, and a click
// opens its request. Nothing else: no fetch handler and no cache, so the console's own files always come from the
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
      // A console tab in front already says it (its own stream): no second alert on top of it. A test always shows.
      if (p.kind !== "test" && tabs.some((t) => t.focused)) return;
      const id = typeof p.conversationId === "string" ? p.conversationId : "";
      await self.registration.showNotification(p.title, {
        body: typeof p.body === "string" ? p.body : "",
        // One notification per request: a newer one replaces it and alerts again.
        tag: id ? `m-ai-a-${id}` : "m-ai-a-test",
        renotify: true,
        data: { conversationId: id, view: p.view === "mine" ? "mine" : "waiting" },
      });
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

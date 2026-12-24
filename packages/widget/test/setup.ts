import { afterAll } from "vitest";

// Every request goes through the fetch each test scripts; client.test.ts drives XMLHttpRequest itself.
globalThis.XMLHttpRequest = undefined as unknown as typeof XMLHttpRequest;
// The reading aids' file is not built here: a widget that offers them starts nothing, unless a test imports access.ts.
if (typeof window != "undefined") window.__mAiAAccess = { start() {}, stop() {} };

// A request no test scripted never leaves the machine: happy-dom's own fetch, the one left once a test's script is
// removed, answers it here as a server that is down, with no name lookup and nothing sent. A widget destroyed at the end
// of a test still tells the server to stop its run (app.test.ts), after that test's fetch is gone.
type Interceptor = { beforeAsyncRequest: (o: { request: Request; window: Window & typeof globalThis }) => Promise<Response> };
const happyDOM = (globalThis as { window?: { happyDOM?: { settings: { fetch: { interceptor: Interceptor | null } } } } }).window?.happyDOM;
if (happyDOM) {
  happyDOM.settings.fetch.interceptor = {
    // happy-dom's own Response, which its fetch takes as the answer (the Node one is not).
    beforeAsyncRequest: async ({ window }) => new window.Response(null, { status: 503, statusText: "No network in unit tests" }),
  };
}

// Closing a file's environment breaks off what is still on its way (an answer, a timer), and a widget may write that on
// its page. The page's functions are taken away in the same moment, so an observer told of it finds no
// requestAnimationFrame: an error of no test, while every test passed. The observers stop when the file's tests end.
const Observer = (globalThis as { MutationObserver?: typeof MutationObserver }).MutationObserver;
if (Observer) {
  const observers = new Set<MutationObserver>();
  globalThis.MutationObserver = class extends Observer {
    override observe(target: Node, options?: MutationObserverInit) {
      observers.add(this);
      super.observe(target, options);
    }
  };
  afterAll(() => {
    for (const o of observers) o.disconnect();
  });
}

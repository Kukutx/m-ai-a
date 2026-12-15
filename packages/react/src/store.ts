import type { LoaderConfig, MAiAEvent, MAiAListener, MAiATool, PageContext, SearchResult, UserTokenProvider, WidgetApi } from "./types.js";

/** What a mounted <MAiA> asks for. Filled by the component before it is added. */
export interface Slot {
  /** The server's address without a trailing slash: the loader is `${server}/widget/loader.js`. */
  server: string;
  config: LoaderConfig;
  /** The inline box, or null for the floating button. */
  container: HTMLElement | null;
  nonce?: string | undefined;
}

type Win = Window & { MAiA?: unknown; MAiAConfig?: unknown; __mAiABoot?: (script?: HTMLScriptElement) => void };

const EVENTS: MAiAEvent[] = ["ready", "open", "close", "message", "error", "handoff", "tool", "feedback", "reset"];
const TOOL_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
/** How long calls made with no <MAiA> on the page wait for one (a panel opened together with the call) before they are dropped. */
export const WAIT_MS = 3000;

/** An installed widget API (not a queue array, an element named MAiA or an unrelated value). */
const isApi = (x: unknown): x is WidgetApi =>
  !!x && typeof x === "object" && typeof (x as WidgetApi).open === "function" && typeof (x as WidgetApi).version === "string";

/** The widget's loader at any server: `<server>/widget/loader.js`. */
const isLoader = (src: string): boolean => {
  try {
    return new URL(src).pathname.endsWith("/widget/loader.js");
  } catch {
    return false;
  }
};

interface Live {
  api: WidgetApi;
  /** Started by this package (destroyed when no <MAiA> wants it), or loaded by the page's own script tag (kept). */
  own: boolean;
  slot: Slot | null;
  key: string;
  /** Our listeners on it. */
  offs: (() => void)[];
}

/**
 * One widget per page, as the loader allows: the first mounted <MAiA> shows it, the others wait their turn. The loader
 * script is added once; after destroy() the widget starts again with window.__mAiABoot (loaders that have it).
 * Tools, listeners, context and identity live here and are given again to each widget started, so a remount or an
 * option change keeps them.
 */
export class Store {
  private slots: Slot[] = [];
  private script: HTMLScriptElement | null = null;
  /** The loader script has run (its m-ai-a:loaded event, or its load event). */
  private ran = false;
  /** While the first script is on its way: the slot whose config the loader will read, or null for none. */
  private booting: { slot: Slot | null; key: string } | null = null;
  /** A widget API on the page before our script ran (a script tag of the page's own). */
  private before: unknown;
  private live: Live | null = null;
  private scheduled = false;
  private warned = new WeakSet<object>();
  /** A loader tag of the page's own, still on its way when a <MAiA> came: waited for (WAIT_MS at most), its widget taken. */
  private pageTag: HTMLScriptElement | null = null;
  private pageTagsDone = new WeakSet<HTMLScriptElement>();
  /** The config last written for the loader: an unmount while it loads keeps its server and widget, quietly. */
  private lastConfig: LoaderConfig | null = null;

  private tools = new Map<string, MAiATool>();
  private toolOffs = new Map<MAiATool, () => void>();
  private listeners = new Map<MAiAEvent, Set<MAiAListener>>();
  private context: PageContext | null = null;
  private identity: { provider: UserTokenProvider | null } | null = null;
  /** Calls made before a widget is there: run when one starts, dropped (searches rejected) when none will. */
  private queue: { run: (api: WidgetApi) => void; fail: (err: Error) => void; at: number }[] = [];
  private waiting: ReturnType<typeof setTimeout> | null = null;

  add(slot: Slot): void {
    this.slots.push(slot);
    this.schedule();
  }

  remove(slot: Slot): void {
    this.slots = this.slots.filter((s) => s !== slot);
    this.schedule();
  }

  /** A mounted slot's options changed. */
  changed(): void {
    this.schedule();
  }

  // ------------------------------------------------------------------ the page API (useMAiA)

  open = (): void => this.call((a) => a.open(), "open");
  close = (): void => this.current()?.close();
  toggle = (): void => this.call((a) => a.toggle(), "toggle");
  ask = (question: string): void => this.call((a) => a.ask(question), "ask");
  showHelp = (options?: { articleId?: string; query?: string }): void => this.call((a) => a.showHelp(options), "showHelp");

  search = (query: string, options?: { limit?: number }): Promise<SearchResult[]> =>
    new Promise((resolve, reject) => this.call((a) => a.search(query, options).then(resolve, reject), "search", reject));

  setContext = (ctx: PageContext): void => {
    // Merged as the widget merges it, and given again to a widget started later.
    this.context = { ...this.context, ...ctx };
    const { api, fresh } = this.now();
    if (api && !fresh) api.setContext(ctx);
  };

  identify = (provider: UserTokenProvider | null): void => {
    this.identity = { provider };
    const { api, fresh } = this.now();
    if (api && !fresh) api.identify(provider);
  };

  registerTool = <Args extends Record<string, unknown>>(tool: MAiATool<Args>): (() => void) => {
    if (!tool || !TOOL_NAME.test(tool.name) || typeof tool.handler !== "function" || !tool.description) {
      throw new TypeError("[m-ai-a] registerTool needs a valid name, a description and a handler");
    }
    const t = tool as unknown as MAiATool;
    this.dropTool(this.tools.get(t.name));
    this.tools.set(t.name, t);
    const { api, fresh } = this.now();
    if (api && !fresh) this.toolOffs.set(t, api.registerTool(t));
    return () => {
      if (this.tools.get(t.name) === t) this.dropTool(t);
    };
  };

  unregisterTool = (name: string): void => this.dropTool(this.tools.get(name));

  on = (event: MAiAEvent, fn: MAiAListener): (() => void) => {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => void set.delete(fn);
  };

  // ------------------------------------------------------------------ inside

  private dropTool(t: MAiATool | undefined) {
    if (!t) return;
    this.tools.delete(t.name);
    this.toolOffs.get(t)?.();
    this.toolOffs.delete(t);
  }

  /** The widget calls reach now: ours, else one the page loaded itself (taken as it is). */
  private current(): WidgetApi | null {
    if (this.live) return this.live.api;
    const w = (window as Win).MAiA;
    if (!this.script && isApi(w)) this.attach(w, false, null, "page");
    return this.live ? (this.live as Live).api : null;
  }

  /** As current(), and whether the widget was taken just now: it then has the identity, context and tools already. */
  private now(): { api: WidgetApi | null; fresh: boolean } {
    const had = !!this.live;
    const api = this.current();
    return { api, fresh: !had && !!api };
  }

  private call(run: (api: WidgetApi) => void, what: string, fail?: (err: Error) => void) {
    const api = this.current();
    if (api) return run(api);
    this.queue.push({
      run,
      fail:
        fail ??
        (() => {
          console.warn(`[m-ai-a] ${what}() ignored: no <MAiA> on the page`);
        }),
      at: Date.now(),
    });
    this.schedule();
  }

  private emit(event: MAiAEvent, detail?: unknown) {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        fn(detail);
      } catch (err) {
        console.error(err);
      }
    });
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    // After the commit: StrictMode's unmount and mount again, or one <MAiA> replacing another, end here as one change.
    queueMicrotask(() => {
      this.scheduled = false;
      this.reconcile();
    });
  }

  /** The mounted <MAiA> with a widget id (one whose id is still loading waits). */
  private wanted(): Slot[] {
    return this.slots.filter((s) => s.config.widgetId);
  }

  private reconcile() {
    const wanted = this.wanted();
    const want = wanted[0] ?? null;
    for (const extra of wanted.slice(1)) {
      if (this.warned.has(extra)) continue;
      this.warned.add(extra);
      console.warn("[m-ai-a] one <MAiA> per page: this one shows once the first is unmounted");
    }
    const page = (window as Win).MAiA;
    if (!this.live && !this.script && isApi(page)) this.attach(page, false, null, "page");
    if (this.live && !this.live.own) {
      // The page loaded the widget with its own script tag: <MAiA> leaves it as it is.
      if (want && !this.warned.has(want)) {
        this.warned.add(want);
        console.warn("[m-ai-a] the page already has the widget (its own script tag): <MAiA> leaves it as it is");
      }
      return this.flush();
    }
    // The page's own loader tag still on its way would read the config written for ours: its widget comes first.
    if (want && !this.live && !this.script && this.pageLoading()) return this.flush();
    const key = want ? keyOf(want) : "";
    if (want && this.script && want.server !== this.serverOfScript() && !this.warned.has(this.script)) {
      this.warned.add(this.script);
      console.warn(`[m-ai-a] <MAiA server> changed to ${want.server}: reload the page to use another server`);
    }
    // The first script has not run yet: it reads the config written last.
    if (this.booting) {
      this.booting = { slot: want, key };
      this.writeConfig(want ? want.config : quiet(this.lastConfig));
      return this.flush();
    }
    if (this.live && want && this.live.key === key && this.live.slot?.container === want.container) {
      this.live.slot = want;
      return this.flush();
    }
    if (this.live) this.teardown();
    if (want) this.start(want, key);
    this.flush();
  }

  /** Whether a loader tag of the page's own is still on its way (it is then waited for: its load, its error or WAIT_MS). */
  private pageLoading(): boolean {
    if (this.pageTag) return true;
    const tag = [...document.querySelectorAll<HTMLScriptElement>("script[src]")].find(
      (s) => !this.pageTagsDone.has(s) && !s.hasAttribute("data-m-ai-a-react") && isLoader(s.src),
    );
    if (!tag) return false;
    this.pageTag = tag;
    const done = () => {
      clearTimeout(timer);
      tag.removeEventListener("load", done);
      tag.removeEventListener("error", done);
      this.pageTagsDone.add(tag);
      this.pageTag = null;
      this.schedule();
    };
    // A tag that ran before (its widget destroyed since, or none started) has no load event to come.
    const timer = setTimeout(done, WAIT_MS);
    tag.addEventListener("load", done);
    tag.addEventListener("error", done);
    return true;
  }

  private writeConfig(cfg: LoaderConfig) {
    this.lastConfig = cfg;
    // A plain object: the loader ignores anything else (DOM clobbering).
    (window as Win).MAiAConfig = { ...cfg };
  }

  /** The loader has read it (at the start of its run): not left for a script tag added later to read. */
  private clearConfig() {
    delete (window as Win).MAiAConfig;
  }

  private serverOfScript(): string {
    return (this.script?.getAttribute("src") ?? "").replace(/\/widget\/loader\.js$/, "");
  }

  private start(slot: Slot, key: string) {
    const w = window as Win;
    this.writeConfig(slot.config);
    if (this.script && this.ran && typeof w.__mAiABoot === "function") {
      // Started again from the loader already on the page: no second script.
      w.__mAiABoot(this.script);
      this.clearConfig();
      const api = w.MAiA;
      if (isApi(api)) this.attach(api, true, slot, key);
      else this.failed("the loader did not start");
      return;
    }
    // The first time, or a loader of an older server (no __mAiABoot), which starts again only as a new script.
    this.script?.remove();
    const s = document.createElement("script");
    s.src = `${slot.server}/widget/loader.js`;
    s.async = true;
    s.setAttribute("data-m-ai-a-react", "");
    if (slot.nonce) s.nonce = slot.nonce;
    s.addEventListener("load", () => s === this.script && this.loaded());
    s.addEventListener("error", () => s === this.script && this.failed(`failed to load ${s.src}`));
    this.script = s;
    this.ran = false;
    this.booting = { slot, key };
    this.before = w.MAiA;
    window.addEventListener("m-ai-a:loaded", this.onRun);
    document.head.appendChild(s);
  }

  /**
   * The loader has just run: its event comes at the end of its run, while it is the current script. Only our script
   * counts: a script tag of the page's own that runs first (it read our config) is the page's widget, never destroyed.
   */
  private onRun = () => {
    const api = (window as Win).MAiA;
    if (!this.booting || !this.script || document.currentScript !== this.script || !isApi(api) || api === this.before) return;
    window.removeEventListener("m-ai-a:loaded", this.onRun);
    this.clearConfig();
    this.ran = true;
    const b = this.booting;
    this.booting = null;
    if (b.slot) this.attach(api, true, b.slot, b.key);
    // Unmounted while it loaded: it started with nothing to show, and goes at once.
    else api.destroy();
    this.schedule();
  };

  /** The script's load event: after onRun, unless the loader did not start (another widget on the page, no widget id). */
  private loaded() {
    if (!this.booting) return;
    window.removeEventListener("m-ai-a:loaded", this.onRun);
    this.clearConfig();
    this.booting = null;
    this.ran = true;
    const page = (window as Win).MAiA;
    if (isApi(page)) {
      this.attach(page, false, null, "page");
      this.schedule();
    } else this.failed("the loader did not start");
  }

  private failed(message: string) {
    window.removeEventListener("m-ai-a:loaded", this.onRun);
    // Not left for a script tag added later (the page's own) to read.
    this.clearConfig();
    this.script?.remove();
    this.script = null;
    this.ran = false;
    this.booting = null;
    this.emit("error", { code: "load_failed", message });
    this.drop(new Error(`[m-ai-a] ${message}`));
  }

  private attach(api: WidgetApi, own: boolean, slot: Slot | null, key: string) {
    const offs = EVENTS.map((event) => api.on(event, (detail) => this.emit(event, detail)));
    this.live = { api, own, slot, key, offs };
    // What the page set before this widget started, in the order a page would set it.
    if (this.identity) api.identify(this.identity.provider);
    if (this.context) api.setContext(this.context);
    for (const t of this.tools.values()) {
      try {
        this.toolOffs.set(t, api.registerTool(t));
      } catch (err) {
        console.error(err);
      }
    }
  }

  private teardown() {
    const live = this.live;
    if (!live) return;
    this.live = null;
    live.offs.forEach((off) => off());
    if (live.own) live.api.destroy();
    else this.toolOffs.forEach((off) => off());
    this.toolOffs.clear();
  }

  /**
   * Queued calls: run on the widget there is, kept while one is starting. With no <MAiA>, a call waits WAIT_MS for one:
   * a panel opened together with the call is rendered after it (a state change outside an event, a route change).
   */
  private flush() {
    const api = this.live?.api;
    if (api) {
      const queued = this.queue;
      this.queue = [];
      return queued.forEach((q) => q.run(api));
    }
    if (this.booting?.slot || this.wanted().length) return;
    const old = Date.now() - WAIT_MS;
    const gone = this.queue.filter((q) => q.at <= old);
    this.queue = this.queue.filter((q) => q.at > old);
    gone.forEach((q) => q.fail(new Error("[m-ai-a] no <MAiA> on the page")));
    if (this.queue.length && !this.waiting) {
      this.waiting = setTimeout(() => {
        this.waiting = null;
        this.flush();
      }, this.queue[0]!.at + WAIT_MS - Date.now() + 1);
    }
  }

  private drop(err: Error) {
    const queued = this.queue;
    this.queue = [];
    queued.forEach((q) => q.fail(err));
  }
}

/** What decides whether a running widget still fits a slot: everything the loader reads at its start. */
const keyOf = (slot: Slot) => JSON.stringify([slot.server, slot.nonce ?? null, slot.config]);

/** The config for a loader that will run with nothing to show: no button, no box, closed; it is removed when it has run. */
const quiet = (last: LoaderConfig | null): LoaderConfig => ({
  widgetId: last?.widgetId ?? "",
  launcher: false,
  open: false,
  ...(last?.apiBase ? { apiBase: last.apiBase } : {}),
});

let store: Store | undefined;
/** The page's store, or null on the server (nothing is shared between requests there). */
export const getStore = (): Store | null => (typeof window === "undefined" ? null : (store ??= new Store()));

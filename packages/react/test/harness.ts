/**
 * Runs the widget's real loader (packages/widget/dist/loader.js, from `pnpm -r build`) in happy-dom when the package
 * adds its script tag, with the server's answers and the chat UI faked: what the package does is checked against the
 * loader it drives on real pages.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";

const LOADER = join(import.meta.dirname, "..", "..", "widget", "dist", "loader.js");
if (!existsSync(LOADER)) throw new Error("packages/widget/dist/loader.js is missing: run `pnpm --filter @m-ai-a/widget build` first");
const loaderCode = readFileSync(LOADER, "utf8");

/** A fake chat UI: what the loader hands it, and the calls that reach it. */
export interface FakeApp {
  mounts: number;
  destroyed: number;
  calls: [string, ...unknown[]][];
  /** The MountContext of the last mount: options, the page's tools and what was set before it. */
  ctx: {
    options: Record<string, unknown>;
    host: HTMLElement;
    tools: Map<string, { name: string; description: string; handler: (args: Record<string, unknown>) => unknown }>;
    initial: { context: Record<string, unknown>; identify: unknown };
    emit(event: string, detail?: unknown): void;
  } | null;
}

export interface Harness {
  app: FakeApp;
  /** How many times loader.js ran as a script (a new tag), and how many times it started a widget in all. */
  runs: number;
  boots: number;
  /** window.MAiAConfig as each start read it. */
  configs: unknown[];
  /** Script tags added with the loader's address. */
  scripts(): HTMLScriptElement[];
  hosts(): HTMLElement[];
  /** Holds the loader script (as a slow network) until release() runs it. */
  hold: boolean;
  release(): void;
  /** Lets the loader's script fail to load. */
  failNext: boolean;
  configCalls: string[];
  /** Listeners added to window and document by anything during the test and not removed (each function counts). */
  globalListeners(): string[];
  restore(): void;
}

export function setup(config: Record<string, unknown> = {}): Harness {
  const app: FakeApp = { mounts: 0, destroyed: 0, calls: [], ctx: null };
  const held: (() => void)[] = [];
  const configCalls: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    configCalls.push(url);
    return { ok: true, status: 200, json: async () => ({ theme: { accentColor: "#2563eb", position: "bottom-right" }, defaultLocale: null, features: {}, ...config }) } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  const w = window as unknown as Record<string, unknown>;
  w.__mAiAMount = (ctx: FakeApp["ctx"]) => {
    app.mounts++;
    app.ctx = ctx;
    const rec =
      (name: string) =>
      (...args: unknown[]) => {
        app.calls.push([name, ...args]);
      };
    let open = false;
    return {
      open: () => {
        rec("open")();
        if (!open) ctx!.emit("open");
        open = true;
      },
      close: () => {
        rec("close")();
        open = false;
      },
      toggle: rec("toggle"),
      ask: rec("ask"),
      setContext: rec("setContext"),
      identify: rec("identify"),
      search: async (q: string, limit?: number) => (rec("search")(q, limit), [{ index: 1, documentId: "doc_1", title: "Hours", url: null, snippet: "9 to 5" }]),
      showHelp: rec("showHelp"),
      destroy: () => {
        app.destroyed++;
      },
      isOpen: () => open,
    };
  };

  const h: Harness = {
    app,
    runs: 0,
    boots: 0,
    configs: [],
    hold: false,
    failNext: false,
    configCalls,
    scripts: () => [...document.querySelectorAll<HTMLScriptElement>("script[src$='/widget/loader.js']")],
    hosts: () => [...document.querySelectorAll<HTMLElement>("[data-m-ai-a]")],
    release: () => held.splice(0).forEach((run) => run()),
    globalListeners: () => [...live.entries()].filter(([, fns]) => fns.size > 0).map(([k]) => k),
    restore: () => undefined,
  };

  // The loader's script tag: not fetched (type text/plain); its code runs here, as the browser would run it.
  const append = Node.prototype.appendChild;
  const spy = vi.spyOn(document.head, "appendChild").mockImplementation(function <T extends Node>(this: Node, node: T): T {
    if (!(node instanceof HTMLScriptElement) || !node.src.endsWith("/widget/loader.js")) return append.call(this, node) as T;
    node.type = "text/plain";
    append.call(this, node);
    const run = () => {
      if (!node.isConnected) return;
      if (h.failNext) {
        h.failNext = false;
        node.dispatchEvent(new Event("error"));
        return;
      }
      h.runs++;
      Object.defineProperty(document, "currentScript", { value: node, configurable: true });
      try {
        new Function(loaderCode)();
      } finally {
        delete (document as unknown as Record<string, unknown>).currentScript;
      }
      node.dispatchEvent(new Event("load"));
    };
    setTimeout(() => (h.hold ? held.push(run) : run()), 0);
    return node;
  });

  // Every start of the widget, the first one included, ends with this event (the loader has read its config by then).
  const booted = () => {
    h.boots++;
    const cfg = (window as unknown as { MAiAConfig?: unknown }).MAiAConfig;
    h.configs.push(cfg === undefined ? undefined : structuredClone(cfg));
  };
  window.addEventListener("m-ai-a:loaded", booted);

  // Global listeners added and removed while the test runs, by target, type and phase: each function, as the browser
  // keeps them (removing one twice, or one never added, hides nothing).
  const live = new Map<string, Set<unknown>>();
  const capture = (opts: unknown) => (typeof opts === "boolean" ? opts : !!(opts as { capture?: boolean } | undefined)?.capture);
  const spies = [window, document].flatMap((target) => {
    const name = target === window ? "window" : "document";
    const addOwn = target.addEventListener.bind(target);
    const removeOwn = target.removeEventListener.bind(target);
    const keyOf = (type: string, opts: unknown) => `${name}:${type}${capture(opts) ? " (capture)" : ""}`;
    const add = vi.spyOn(target, "addEventListener").mockImplementation(function (type: string, fn: unknown, opts?: unknown) {
      const once = typeof opts === "object" && opts !== null && (opts as { once?: boolean }).once;
      if (!once && fn !== booted) {
        const k = keyOf(type, opts);
        if (!live.has(k)) live.set(k, new Set());
        live.get(k)!.add(fn);
      }
      return addOwn(type, fn as EventListener, opts as AddEventListenerOptions);
    });
    const remove = vi.spyOn(target, "removeEventListener").mockImplementation(function (type: string, fn: unknown, opts?: unknown) {
      live.get(keyOf(type, opts))?.delete(fn);
      return removeOwn(type, fn as EventListener, opts as EventListenerOptions);
    });
    return [add, remove];
  });

  h.restore = () => {
    window.removeEventListener("m-ai-a:loaded", booted);
    spy.mockRestore();
    spies.forEach((s) => s.mockRestore());
    for (const k of ["MAiA", "EmbedAssistant", "MAiAConfig", "__mAiAMount", "__mAiABoot"]) delete w[k];
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  };
  return h;
}

/** Lets the loader run, the settings arrive and the package settle. */
export const settle = async (ms = 10) => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, ms));
};

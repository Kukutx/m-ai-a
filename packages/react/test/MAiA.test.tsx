// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WAIT_MS } from "../src/store.js";
import { setup, settle, type Harness } from "./harness.js";

type Pkg = typeof import("../src/index.js");
const SERVER = "https://assistant.example.com";

let h: Harness;
let pkg: Pkg;
let warn: ReturnType<typeof vi.spyOn>;

// React DOM adds a listener of its own to the document once, at its first root: before the listeners are counted.
beforeAll(() => {
  render(<div />);
  cleanup();
});

beforeEach(async () => {
  h = setup();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  // A new page each time: the package keeps one store per page.
  vi.resetModules();
  pkg = await import("../src/index.js");
});

afterEach(async () => {
  cleanup();
  await settle(1);
  h.restore();
  warn.mockRestore();
});

/** The widget's own script tag, as a page that uses it has it (not added by the package). */
const pageTag = () => {
  const tag = document.createElement("script");
  tag.src = `${SERVER}/widget/loader.js`;
  tag.setAttribute("data-widget-id", "wgt_page");
  document.head.appendChild(tag);
  return tag;
};

/** The widget's host, its box and the box's id. */
const placed = () => h.hosts().map((x) => x.parentElement?.id ?? x.parentElement?.tagName);

describe("<MAiA>", () => {
  it("StrictMode (effects run twice): one script, one widget, inline in its box", async () => {
    const { container } = render(
      <StrictMode>
        <pkg.MAiA server={SERVER} widget="wgt_1" inline className="assistant" />
      </StrictMode>,
    );
    await settle();
    const box = container.querySelector<HTMLElement>(".assistant")!;
    expect(h.scripts()).toHaveLength(1);
    expect(h.scripts()[0]!.getAttribute("src")).toBe(`${SERVER}/widget/loader.js`);
    expect(h.runs).toBe(1);
    expect(h.boots).toBe(1);
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.parentElement).toBe(box);
    expect(h.configCalls).toEqual([`${SERVER}/v1/widgets/wgt_1/config`]);
    // Inline: the chat opens in the box, once, with the box as its target and no floating button.
    expect(h.app.mounts).toBe(1);
    expect(h.app.ctx!.options).toMatchObject({ widgetId: "wgt_1", inline: true, launcher: false, target: `[data-m-ai-a-box="${box.getAttribute("data-m-ai-a-box")}"]` });
    expect(warn).not.toHaveBeenCalled();
  });

  it("as the floating button: nothing rendered in the tree, the options reach the loader", async () => {
    const { container } = render(<pkg.MAiA server={`${SERVER}//`} widget="wgt_1" locale="it" position="bottom-left" offsetY={96} launcherLabel="Serve aiuto?" />);
    await settle();
    expect(container.innerHTML).toBe("");
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.parentElement).toBe(document.body);
    expect(h.scripts()[0]!.getAttribute("src")).toBe(`${SERVER}/widget/loader.js`);
    expect(h.configs).toEqual([{ widgetId: "wgt_1", locale: "it", position: "bottom-left", offsetY: 96, launcherLabel: "Serve aiuto?" }]);
    // Read: not left on the page for a script tag added later.
    expect((window as unknown as { MAiAConfig?: unknown }).MAiAConfig).toBeUndefined();
    const launcher = h.hosts()[0]!.shadowRoot!.querySelector(".ga-launcher")!;
    expect(launcher).not.toBeNull();
    expect(h.app.mounts).toBe(0); // the chat UI waits for the first open
  });

  it("unmount removes the widget and every listener; a remount starts it again from the same script", async () => {
    const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    const first = window.MAiA;
    expect(h.hosts()).toHaveLength(1);
    view.unmount();
    await settle();
    expect(h.hosts()).toHaveLength(0);
    expect(window.MAiA).toBeUndefined();
    expect(h.app.destroyed).toBe(1);
    expect(h.globalListeners()).toEqual([]);
    // The old API object reaches nothing any more.
    const calls = h.app.calls.length;
    first!.ask("Orari?");
    await settle(1);
    expect(h.app.calls.length).toBe(calls);

    const again = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline className="again" />);
    await settle();
    expect(h.scripts()).toHaveLength(1);
    expect(h.runs).toBe(1);
    expect(h.boots).toBe(2);
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.parentElement).toBe(again.container.querySelector(".again"));
    expect(h.app.mounts).toBe(2);
    again.unmount();
    await settle();
    expect(h.hosts()).toHaveLength(0);
    expect(h.globalListeners()).toEqual([]);
  });

  it("one <MAiA> replaced by another with the same settings in one render (a layout swapped by the router): the widget stays", async () => {
    const view = render(<pkg.MAiA key="a" server={SERVER} widget="wgt_1" locale="it" />);
    await settle();
    const host = h.hosts()[0];
    view.rerender(<pkg.MAiA key="b" server={SERVER} widget="wgt_1" locale="it" />);
    await settle();
    expect(h.hosts()).toEqual([host]);
    expect(h.boots).toBe(1);
    expect(h.app.destroyed).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("unmounted while the loader is still on its way: nothing is left on the page, and nothing is said in the console", async () => {
    h.hold = true;
    const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    view.unmount();
    await settle();
    h.release();
    await settle();
    expect(h.runs).toBe(1);
    expect(h.hosts()).toHaveLength(0);
    expect(window.MAiA).toBeUndefined();
    expect(h.app.mounts).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    expect(h.globalListeners()).toEqual([]);
  });

  it("another box while the loader is on its way: it starts in the box mounted last", async () => {
    h.hold = true;
    const view = render(<pkg.MAiA key="a" server={SERVER} widget="wgt_1" inline className="a" />);
    await settle();
    view.rerender(<pkg.MAiA key="b" server={SERVER} widget="wgt_1" inline className="b" />);
    await settle();
    h.release();
    await settle();
    expect(h.boots).toBe(1);
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.parentElement).toBe(view.container.querySelector(".b"));
  });

  it("a changed option starts the widget again with it, from the same script", async () => {
    const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" locale="en" />);
    await settle();
    view.rerender(<pkg.MAiA server={SERVER} widget="wgt_1" locale="it" />);
    await settle();
    expect(h.scripts()).toHaveLength(1);
    expect(h.runs).toBe(1);
    expect(h.boots).toBe(2);
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.lang).toBe("it");
    // The same options again (a new object, the same values): nothing restarts.
    view.rerender(<pkg.MAiA server={SERVER} widget="wgt_1" locale="it" strings={{ send: "Invia" }} />);
    await settle();
    view.rerender(<pkg.MAiA server={SERVER} widget="wgt_1" locale="it" strings={{ send: "Invia" }} />);
    await settle();
    expect(h.boots).toBe(3);
  });

  it("several <MAiA>: one widget; the next one shows when the first is unmounted", async () => {
    function Page() {
      const [first, setFirst] = useState(true);
      return (
        <>
          {first && <pkg.MAiA server={SERVER} widget="wgt_1" />}
          <pkg.MAiA server={SERVER} widget="wgt_2" />
          <button onClick={() => setFirst(false)}>drop</button>
        </>
      );
    }
    const view = render(<Page />);
    await settle();
    expect(h.scripts()).toHaveLength(1);
    expect(h.hosts().map((x) => x.getAttribute("data-m-ai-a"))).toEqual(["wgt_1"]);
    expect(warn).toHaveBeenCalledTimes(1);
    act(() => view.getByText("drop").click());
    await settle();
    expect(h.scripts()).toHaveLength(1);
    expect(h.runs).toBe(1);
    expect(h.hosts().map((x) => x.getAttribute("data-m-ai-a"))).toEqual(["wgt_2"]);
  });

  it("two React roots, each with an inline <MAiA>: the chat goes in the box of the one mounted first", async () => {
    const a = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline className="a" />);
    const b = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline className="b" />);
    await settle();
    const boxA = a.container.querySelector(".a")!;
    const boxB = b.container.querySelector(".b")!;
    expect(h.hosts()).toHaveLength(1);
    expect(h.hosts()[0]!.parentElement).toBe(boxA);
    expect(boxA.getAttribute("data-m-ai-a-box")).not.toBe(boxB.getAttribute("data-m-ai-a-box"));
    a.unmount();
    await settle();
    expect(h.hosts()[0]!.parentElement).toBe(boxB);
  });

  it("a widget id still loading (empty): nothing starts until it is set, then one script", async () => {
    const errors: unknown[] = [];
    pkg.useMAiA().on("error", (e) => errors.push(e));
    const view = render(<pkg.MAiA server={SERVER} widget="" inline />);
    await settle();
    expect(h.scripts()).toHaveLength(0);
    view.rerender(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    expect(h.scripts()).toHaveLength(1);
    expect(h.runs).toBe(1);
    expect(h.hosts()).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("an older server (its loader has no way to start again): a remount loads the script again, and only one tag stays", async () => {
    const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    delete (window as unknown as { __mAiABoot?: unknown }).__mAiABoot;
    view.unmount();
    await settle();
    render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    expect(h.runs).toBe(2);
    expect(h.scripts()).toHaveLength(1);
    expect(h.hosts()).toHaveLength(1);
    expect(h.app.mounts).toBe(2);
  });

  describe("a page that has the widget's own script tag", () => {

    it("already run: <MAiA> leaves its widget as it is (a warning), the hook reaches it once per call, and an unmount keeps it", async () => {
      pageTag();
      await settle();
      const page = window.MAiA!;
      const identify = vi.spyOn(page, "identify");
      const token = () => "t";
      pkg.useMAiA().identify(token);
      expect(identify.mock.calls).toEqual([[token]]);
      const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" />);
      await settle();
      expect(warn).toHaveBeenCalledWith("[m-ai-a] the page already has the widget (its own script tag): <MAiA> leaves it as it is");
      expect(h.scripts()).toHaveLength(1);
      expect(h.hosts()[0]!.getAttribute("data-m-ai-a")).toBe("wgt_page");
      view.unmount();
      await settle();
      expect(window.MAiA).toBe(page);
      expect(h.hosts()).toHaveLength(1);
    });

    it("still on its way when <MAiA> mounts: <MAiA> waits for it, the page's widget keeps its own id, and an unmount keeps it", async () => {
      h.hold = true;
      pageTag();
      const view = render(<pkg.MAiA server={SERVER} widget="wgt_1" />);
      await settle();
      // Nothing written for the page's tag to read, no second script.
      expect(window.MAiAConfig).toBeUndefined();
      expect(h.scripts()).toHaveLength(1);
      h.release();
      await settle();
      expect(h.runs).toBe(1);
      expect(h.configs).toEqual([undefined]);
      expect(h.hosts()[0]!.getAttribute("data-m-ai-a")).toBe("wgt_page");
      const page = window.MAiA;
      expect(h.hosts()).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith("[m-ai-a] the page already has the widget (its own script tag): <MAiA> leaves it as it is");
      view.unmount();
      await settle();
      expect(window.MAiA).toBe(page);
      expect(h.hosts()).toHaveLength(1);
      expect(h.app.destroyed).toBe(0);
    });
  });

  it("a page's own tag that ran before and left no widget: <MAiA> waits a moment for it, then starts its own", async () => {
    pageTag();
    await settle();
    window.MAiA!.destroy();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
      await vi.advanceTimersByTimeAsync(WAIT_MS - 100);
      expect(h.scripts()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200);
      expect(h.scripts()).toHaveLength(2);
      expect(h.hosts().map((x) => x.getAttribute("data-m-ai-a"))).toEqual(["wgt_1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("server: only an http(s) address; anything else starts nothing, with a warning", async () => {
    for (const server of ["javascript:alert(1)", "assistant.example.com", "ftp://assistant.example.com"]) {
      const view = render(<pkg.MAiA server={server} widget="wgt_1" inline />);
      await settle();
      expect(h.scripts(), server).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(`[m-ai-a] <MAiA server> is not an http(s) address: ${JSON.stringify(server)}`);
      view.unmount();
    }
    render(<pkg.MAiA server={`${SERVER}/`} widget="wgt_1" inline />);
    await settle();
    expect(h.scripts().map((x) => x.getAttribute("src"))).toEqual([`${SERVER}/widget/loader.js`]);
    expect(h.hosts()).toHaveLength(1);
  });

  it("the loader cannot be loaded: an error event, a search refused, no widget", async () => {
    h.failNext = true;
    const errors: unknown[] = [];
    function Probe() {
      const maia = pkg.useMAiA();
      useEffect(() => maia.on("error", (e) => errors.push(e)), [maia]);
      return null;
    }
    render(
      <>
        <Probe />
        <pkg.MAiA server={SERVER} widget="wgt_1" />
      </>,
    );
    const search = pkg.useMAiA().search("orari").catch((e: Error) => e.message);
    await settle();
    expect(errors).toEqual([{ code: "load_failed", message: `failed to load ${SERVER}/widget/loader.js` }]);
    expect(await search).toBe(`[m-ai-a] failed to load ${SERVER}/widget/loader.js`);
    expect(h.scripts()).toHaveLength(0);
    expect(h.hosts()).toHaveLength(0);
    // Nothing left for a script tag added later: the page's own starts its own widget.
    expect(window.MAiAConfig).toBeUndefined();
    pageTag();
    await settle();
    expect(h.hosts().map((x) => x.getAttribute("data-m-ai-a"))).toEqual(["wgt_page"]);
  });
});

describe("useMAiA()", () => {
  it("open, ask, close, setContext, identify and registerTool reach the widget, also when called before it loaded", async () => {
    const token = () => "header.payload.signature";
    const opened: string[] = [];
    let maia!: ReturnType<Pkg["useMAiA"]>;
    function Panel() {
      maia = pkg.useMAiA();
      // Child effects run before the parent's: these come before <MAiA> is even added.
      useEffect(() => maia.identify(token), [maia]);
      useEffect(() => maia.setContext({ attributes: { page: "orders" } }), [maia]);
      useEffect(
        () =>
          maia.registerTool<{ id: string }>({
            name: "open_record",
            description: "Opens a record by id.",
            parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
            handler: ({ id }) => (opened.push(id), `opened ${id}`),
          }),
        [maia],
      );
      return null;
    }
    const view = render(
      <StrictMode>
        <div>
          <Panel />
          <pkg.MAiA server={SERVER} widget="wgt_1" launcher={false} />
        </div>
      </StrictMode>,
    );
    maia.ask("Where is order 7?");
    await settle();
    const ctx = h.app.ctx!;
    // What was set before the chat UI started is handed to it at its start.
    expect(ctx.initial.identify).toBe(token);
    expect(ctx.initial.context).toEqual({ attributes: { page: "orders" } });
    expect([...ctx.tools.keys()]).toEqual(["open_record"]);
    expect(await ctx.tools.get("open_record")!.handler({ id: "7" })).toBe("opened 7");
    expect(opened).toEqual(["7"]);
    expect(h.app.calls).toEqual([["ask", "Where is order 7?"]]);

    act(() => maia.close());
    act(() => maia.open());
    act(() => maia.toggle());
    act(() => maia.showHelp({ query: "refund" }));
    act(() => maia.setContext({ attributes: { page: "order", record: "7" } }));
    const signOut = null;
    act(() => maia.identify(signOut));
    expect(await maia.search("hours", { limit: 2 })).toEqual([{ index: 1, documentId: "doc_1", title: "Hours", url: null, snippet: "9 to 5" }]);
    expect(h.app.calls.slice(1)).toEqual([
      ["close"],
      ["open"],
      ["toggle"],
      ["showHelp", { query: "refund" }],
      ["setContext", { attributes: { page: "order", record: "7" } }],
      ["identify", null],
      ["search", "hours", 2],
    ]);

    // Unmounted: the tool's effect removes it from the widget.
    view.unmount();
    await settle();
    expect(ctx.tools.size).toBe(0);
  });

  it("tools, context, identity and listeners stay set across a remount, and reach the new widget", async () => {
    const events: string[] = [];
    let maia!: ReturnType<Pkg["useMAiA"]>;
    function Tools() {
      maia = pkg.useMAiA();
      useEffect(() => maia.registerTool({ name: "selection", description: "The selected rows.", handler: () => [] }), [maia]);
      useEffect(() => maia.on("open", () => events.push("open")), [maia]);
      return null;
    }
    function App({ panel }: { panel: boolean }) {
      return (
        <>
          <Tools />
          {panel && <pkg.MAiA server={SERVER} widget="wgt_1" inline />}
        </>
      );
    }
    const view = render(<App panel />);
    await settle();
    maia.setContext({ attributes: { page: "list" } });
    maia.identify(() => "t1");
    expect(events).toEqual(["open"]);
    view.rerender(<App panel={false} />);
    await settle();
    view.rerender(<App panel />);
    await settle();
    expect(h.app.mounts).toBe(2);
    expect([...h.app.ctx!.tools.keys()]).toEqual(["selection"]);
    expect(h.app.ctx!.initial.context).toEqual({ attributes: { page: "list" } });
    expect(typeof h.app.ctx!.initial.identify).toBe("function");
    // The new widget's events reach the same listener, once.
    expect(events).toEqual(["open", "open"]);
  });

  it("registerTool checks the tool as the widget does, and a replaced tool is unregistered once", async () => {
    const maia = pkg.useMAiA();
    expect(() => maia.registerTool({ name: "9 bad", description: "x", handler: () => 1 })).toThrow(TypeError);
    render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    const off1 = maia.registerTool({ name: "pick", description: "First.", handler: () => 1 });
    const off2 = maia.registerTool({ name: "pick", description: "Second.", handler: () => 2 });
    expect(h.app.ctx!.tools.get("pick")!.description).toBe("Second.");
    off1(); // stale: the second stays
    expect(h.app.ctx!.tools.get("pick")!.description).toBe("Second.");
    off2();
    expect(h.app.ctx!.tools.has("pick")).toBe(false);
  });

  it("calls with no <MAiA> on the page wait a moment for one, then are dropped with a warning; a search is refused", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const maia = pkg.useMAiA();
      maia.open();
      const search = maia.search("x").catch((e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(WAIT_MS - 100);
      expect(warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(await search).toBe("[m-ai-a] no <MAiA> on the page");
      expect(warn).toHaveBeenCalledWith("[m-ai-a] open() ignored: no <MAiA> on the page");
      expect(h.scripts()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a call made just before the panel with <MAiA> is rendered (a state change outside an event, a route change) reaches it", async () => {
    const maia = pkg.useMAiA();
    maia.ask("Orari?");
    await settle(50);
    render(<pkg.MAiA server={SERVER} widget="wgt_1" inline />);
    await settle();
    expect(h.app.calls.filter(([name]) => name === "ask")).toEqual([["ask", "Orari?"]]);
    expect(warn).not.toHaveBeenCalled();
  });
});

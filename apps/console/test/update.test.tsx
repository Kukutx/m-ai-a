// @vitest-environment happy-dom
// A newer console on the server (src/shell/update.ts): when the version is read, when the notice shows (UpdateNotice.tsx in
// the frame, UpdateLine.tsx on the sign-in), and that nothing reloads by itself. In a browser: e2e/console-next-update.spec.js.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEXT = "An updated version of the console is available.";
const MINUTE = 60_000;

/** What /readyz answers now: a version (with `status`), null for no answer; `hangs`: none until the request is given up. */
let server: string | null;
let status: number;
let hangs: boolean;
let asked: RequestInit[];
let stop: () => void;
let update: typeof import("../src/shell/update");
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const shown = (visible: boolean) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(visible ? "visible" : "hidden");
  return act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    if (visible) window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
  });
};
/** What the status region says: the notice, wherever it shows. */
const line = () => (screen.getAllByRole("status").some((r) => r.textContent!.includes(TEXT)) ? true : null);
/** The notice's panel, opened from its icon in the bar. */
const openPanel = async () => {
  const icon = screen.getByRole("button", { name: "New version" });
  icon.focus();
  fireEvent.click(icon);
  await later(0);
  return within(screen.getByRole("dialog", { name: TEXT }));
};

/** The console opened now, on a page that names `own`: the module read afresh, as a page load does, and the frame with its notice, or the sign-in with its line. */
async function open(frame = true, own: string | null = null) {
  vi.resetModules();
  if (own) document.documentElement.dataset.consoleVersion = own;
  update = await import("../src/shell/update");
  const { UpdateLine } = await import("../src/shell/UpdateLine");
  const { UpdateInBar, UpdateSaid } = await import("../src/shell/UpdateNotice");
  const { I18nProvider } = await import("@m-ai-a/ui/i18n");
  const { TooltipProvider } = await import("@m-ai-a/ui/components/tooltip");
  const { CATALOGS } = await import("../src/i18n");
  stop = update.watchVersion();
  render(
    <I18nProvider initial="en" catalogs={CATALOGS}>
      <TooltipProvider>
        {frame ? (
          <header>
            <UpdateSaid />
            <UpdateInBar />
          </header>
        ) : null}
        <main id="main" tabIndex={-1}>
          {frame ? null : <UpdateLine />}
          <button type="button">Elsewhere</button>
        </main>
      </TooltipProvider>
    </I18nProvider>,
  );
  await later(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  server = "1.2.3";
  status = 200;
  hangs = false;
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      asked.push(init);
      if (hangs) return new Promise<Response>((_, no) => init.signal?.addEventListener("abort", () => no(new DOMException("", "TimeoutError"))));
      if (server === null) throw new TypeError("no connection");
      return new Response(JSON.stringify({ status: status === 200 ? "ok" : "unavailable", version: server }), { status });
    }),
  );
});
afterEach(() => {
  stop();
  cleanup();
  delete document.documentElement.dataset.consoleVersion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a newer console on the server", () => {
  it("asks at the start and every five minutes, never a kept answer, and says nothing while the version is the same", async () => {
    await open();
    expect(fetch).toHaveBeenCalledWith("/readyz", expect.objectContaining({ cache: "no-store" }));
    expect(asked).toHaveLength(1);
    await later(5 * MINUTE - 1);
    expect(asked).toHaveLength(1);
    await later(1);
    expect(asked).toHaveLength(2);
    await later(5 * MINUTE);
    expect(asked).toHaveLength(3);
    expect(line()).toBeNull();
    // The region is there already, so a line that comes is read out.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(await update.consoleVersion()).toBe("1.2.3");
  });

  it("shows the line at the next check, and reloads only when asked", async () => {
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined);
    await open();
    server = "1.2.4";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
    await later(20 * MINUTE);
    expect(reload).not.toHaveBeenCalled();
    // The footer keeps the version this tab runs.
    expect(await update.consoleVersion()).toBe("1.2.3");
    fireEvent.click((await openPanel()).getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("«Later» puts it off for that version and gives the focus to the page; a later version shows it again", async () => {
    await open();
    server = "1.2.4";
    await later(5 * MINUTE);
    const putOff = (await openPanel()).getByRole("button", { name: "Later" });
    putOff.focus();
    fireEvent.click(putOff);
    await later(500);
    expect(line()).toBeNull();
    expect(screen.queryByRole("button", { name: "New version" })).toBeNull();
    expect(document.activeElement?.id).toBe("main");
    await later(5 * MINUTE);
    expect(line()).toBeNull();
    server = "1.2.5";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
  });

  it("cannot be put off on the sign-in", async () => {
    await open(false);
    server = "1.2.4";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Reload", "Elsewhere"]);
  });

  it("asks nothing while the tab is hidden, and at once when it comes back, once a minute at most", async () => {
    await open();
    await shown(false);
    await later(30 * MINUTE);
    expect(asked).toHaveLength(1);
    server = "1.2.4";
    // Shown and focused together: one request.
    await shown(true);
    expect(asked).toHaveLength(2);
    expect(line()).toBeTruthy();
    await shown(false);
    await later(MINUTE - 1000);
    await shown(true);
    expect(asked).toHaveLength(2);
    await shown(false);
    await later(1000);
    await shown(true);
    expect(asked).toHaveLength(3);
  });

  it("without an answer when it opened, the first one is the console's own version", async () => {
    server = null;
    await open();
    await later(5 * MINUTE);
    server = "1.2.3";
    await later(5 * MINUTE);
    expect(line()).toBeNull();
    expect(await update.consoleVersion()).toBe("1.2.3");
    server = null;
    await later(5 * MINUTE);
    expect(line()).toBeNull();
    server = "1.2.4";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
  });

  it("the version is the one its page names: a tab brought back after an upgrade offers Reload at once", async () => {
    server = "1.2.4";
    await open(true, "1.2.3");
    expect(asked).toHaveLength(1);
    // Read out as a change: the region is on the page first, empty.
    expect(screen.getByRole("status").textContent).toBe("");
    await later(100);
    expect(line()).toBeTruthy();
    expect(await update.consoleVersion()).toBe("1.2.3");
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
  });

  it("names its version without a request, and says nothing while the server's is the same", async () => {
    server = null;
    await open(true, "1.2.3");
    expect(await update.consoleVersion()).toBe("1.2.3");
    server = "1.2.3";
    await later(10 * MINUTE);
    expect(line()).toBeNull();
    server = "1.2.4";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
  });

  it("goes when the server is back at the console's own version", async () => {
    await open();
    server = "1.2.4";
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
    // A check without an answer changes nothing.
    server = null;
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
    // The focus that was in it goes to the page.
    (await openPanel()).getByRole("button", { name: "Reload" }).focus();
    server = "1.2.3";
    await later(5 * MINUTE + 500);
    expect(line()).toBeNull();
    expect(document.activeElement?.id).toBe("main");
  });

  it("put off on a page, it still shows on the sign-in", async () => {
    await open(false);
    server = "1.2.4";
    await later(5 * MINUTE);
    act(() => update.closeUpdate());
    expect(line()).toBeTruthy();
  });

  it("closing its panel puts nothing off: the icon stays, with the focus", async () => {
    await open();
    server = "1.2.4";
    await later(5 * MINUTE);
    await openPanel();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await later(500);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "New version" }));
    expect(line()).toBeTruthy();
  });

  it("reads the version a server not ready names", async () => {
    await open();
    server = "1.2.4";
    status = 503;
    await later(5 * MINUTE);
    expect(line()).toBeTruthy();
  });

  it("gives up a request that hangs, and asks again", async () => {
    // The browser's own timer, on the test's clock.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const stopper = new AbortController();
      setTimeout(() => stopper.abort(), ms);
      return stopper.signal;
    });
    await open();
    hangs = true;
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
    hangs = false;
    server = "1.2.4";
    await later(10_000 + 5 * MINUTE);
    expect(asked).toHaveLength(3);
    expect(line()).toBeTruthy();
  });

  it("stopped, asks no more", async () => {
    await open();
    stop();
    await later(20 * MINUTE);
    await shown(true);
    expect(asked).toHaveLength(1);
  });

  it("stopped while a request is out, asks no more after its answer", async () => {
    let answer: (r: Response) => void = () => {};
    await open();
    vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
      asked.push(init!);
      return new Promise<Response>((yes) => (answer = yes));
    });
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
    stop();
    answer(new Response(JSON.stringify({ version: "1.2.3" })));
    await later(20 * MINUTE);
    expect(asked).toHaveLength(2);
  });
});

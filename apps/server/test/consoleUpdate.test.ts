// @vitest-environment happy-dom
/**
 * Console: a tab opened before a server upgrade notices the new version (GET /readyz, never from a cache) when it comes
 * back (shown again or focused, at most once a minute) and every 5 minutes while in view, and offers a reload in the
 * console's frame: a row over «Help» in the menu, an icon that opens a small panel in the folded menu and in a phone's bar.
 * It never reloads by itself: its Reload asks first about unsaved changes, as leaving a page does, and its × puts it off
 * for that version. Errors are quiet. The console's lib/update.js and lib/version.js run
 * on happy-dom, in English, with fake timers.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let ui: any;
let update: any;
let own: any;
let stop: () => void;
/** What GET /readyz answers now: a version, a status that is not ready, a page that is not JSON, a network error, no answer. */
let served: { version?: string; status?: number; notJson?: boolean; offline?: boolean; hang?: boolean };
let asked: RequestInit[];
let reload: ReturnType<typeof vi.fn>;
let shown = "visible";

const MINUTE = 60_000;
const settle = () => vi.advanceTimersByTimeAsync(0);
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const line = () => document.querySelector<HTMLElement>(".help-entry .update-row");
const reloads = () => line()!.querySelector<HTMLElement>(".update-now")!;
const putsOff = () => line()!.querySelector<HTMLElement>(".update-later")!;
const said = () => [...document.querySelectorAll("[role=status]")].map((el) => el.textContent).join("");
const SENTENCE = "An updated version of the console is available.";
/** The console's shell, as much of it as the offer stands in: the menu's foot, a phone's bar, the page. */
const shell = () => {
  const help = () => ui.h("button", { class: "help-open" });
  document.body.replaceChildren(
    ui.h("div", { class: "layout" }, ui.h("div", { class: "side" }, ui.h("div", { class: "help-entry" }, help())), ui.h("div", { class: "mobilebar" }, ui.h("span", { class: "brand" }), help()), ui.h("main", { id: "main", tabindex: "-1" })),
  );
  update.mountUpdate();
};
const backToTab = () => document.dispatchEvent(new Event("visibilitychange"));
const focusTab = () => window.dispatchEvent(new Event("focus"));

beforeAll(() => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
});

/** The console opened while the server runs `version` (answering `status`), on a page that names `named`: its shell, and the checks started. */
async function open(version = "1.0.54", status = 200, named: string | null = null) {
  if (named) document.documentElement.dataset.consoleVersion = named;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.resetModules();
  shown = "visible";
  served = { version, status };
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url !== "/readyz") return { ok: false, status: 404, json: async () => ({}) };
      asked.push(init);
      if (served.offline) throw new TypeError("Failed to fetch");
      if (served.hang)
        return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))));
      const status = served.status ?? 200;
      if (served.notJson) return { ok: false, status, json: async () => JSON.parse("<html>Bad gateway</html>") };
      return { ok: status < 300, status, json: async () => ({ status: status < 300 ? "ok" : "unavailable", version: served.version }) };
    }),
  );
  ui = await import("../static/admin/lib/ui.js");
  update = await import("../static/admin/lib/update.js");
  own = await import("../static/admin/lib/version.js");
  reload = vi.fn();
  vi.spyOn(window.location, "reload").mockImplementation(reload);
  shell();
  stop = update.watchVersion();
  await settle();
}

afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.consoleVersion;
  document.body.replaceChildren();
});

describe("a newer console on the server", () => {
  it("offers a reload in the menu and in the bar, said once, when the version changed, nothing while it is the same", async () => {
    await open("1.0.54");
    expect(asked).toHaveLength(1);
    expect(await own.consoleVersion()).toBe("1.0.54");
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
    expect(line()).toBeNull();

    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    expect(asked).toHaveLength(3);
    expect(reloads().textContent).toBe("New version");
    expect(reloads().getAttribute("aria-label")).toBe(`New version. ${SENTENCE} Reload.`);
    expect(putsOff().getAttribute("aria-label")).toBe("Later");
    // The icons, before «Help» in the bar, open the same panel.
    const [folded, phone] = [...document.querySelectorAll(".update-open")] as HTMLElement[];
    expect(folded!.parentElement!.className).toBe("help-entry");
    expect([...document.querySelector(".mobilebar")!.children].map((el) => el.className)).toEqual(["brand", "btn ghost update-open", "help-open"]);
    const panel = document.querySelector(".update-panel")!;
    for (const el of [folded!, phone!]) expect([el.getAttribute("popovertarget"), el.getAttribute("aria-haspopup"), el.getAttribute("aria-label")]).toEqual([panel.id, "dialog", `New version. ${SENTENCE}`]);
    expect([...panel.querySelectorAll("p,button")].map((el) => el.textContent)).toEqual([SENTENCE, "Reload", "Later"]);
    // Heard once, a moment after it comes.
    await later(100);
    expect(said()).toBe(SENTENCE);
    ui.quietAnnouncements();
    // Asked again with the same newer version: still one line, the same one (a focus inside it stays).
    const first = line();
    await later(5 * MINUTE);
    expect(document.querySelectorAll(".update-row")).toHaveLength(1);
    expect(line()).toBe(first);
    expect(said()).toBe("");
    // Every request goes past the browser's cache, and the page never reloads by itself.
    for (const init of asked) expect(init.cache).toBe("no-store");
    expect(reload).not.toHaveBeenCalled();
    // The console's own version stays the one it was opened with (the account menu's "Server version").
    expect(await own.consoleVersion()).toBe("1.0.54");
  });

  it("Reload goes through the unsaved-changes question; nothing unsaved reloads at once", async () => {
    await open("1.0.54");
    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    const name = ui.h("input", { name: "name", value: "Sportello" });
    const form = ui.h("form", {}, name);
    document.querySelector("main")!.append(form);
    ui.guardUnsaved(form);
    name.value = "Sportello unico";
    name.dispatchEvent(new Event("input", { bubbles: true }));
    expect(ui.hasUnsaved()).toBe(true);

    reloads().click();
    await settle();
    const ask = document.querySelector("dialog[open]")!;
    expect(ask.textContent).toContain("Leave without saving your changes?");
    [...ask.querySelectorAll("button")].find((b) => b.textContent === "Keep editing")!.click();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(ui.hasUnsaved()).toBe(true);
    expect(line()).not.toBeNull();

    reloads().click();
    await settle();
    const again = [...document.querySelectorAll("dialog[open]")].at(-1)!;
    [...again.querySelectorAll("button")].find((b) => b.textContent === "Leave without saving")!.click();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);

    // Saved: no question.
    reload.mockClear();
    await later(1000);
    expect(ui.hasUnsaved()).toBe(false);
    reloads().click();
    await settle();
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("coming back to the tab asks at most once a minute; a hidden tab does not ask", async () => {
    await open("1.0.54");
    expect(asked).toHaveLength(1);
    await later(10_000);
    focusTab();
    await later(20_000);
    backToTab();
    await settle();
    expect(asked).toHaveLength(1);

    await later(31_000);
    // Focus and visibility arrive together: one request.
    focusTab();
    backToTab();
    await settle();
    expect(asked).toHaveLength(2);
    focusTab();
    await settle();
    expect(asked).toHaveLength(2);
    await later(MINUTE);
    served = { version: "1.0.55" };
    focusTab();
    await settle();
    expect(asked).toHaveLength(3);
    expect(line()).not.toBeNull();

    // Hidden: no request, also past the 5 minutes; shown again, one at once.
    shown = "hidden";
    backToTab();
    await later(12 * MINUTE);
    focusTab();
    await settle();
    expect(asked).toHaveLength(3);
    shown = "visible";
    backToTab();
    await settle();
    expect(asked).toHaveLength(4);
    // The 5 minutes count from that request.
    await later(5 * MINUTE - 1000);
    expect(asked).toHaveLength(4);
    await later(1000);
    expect(asked).toHaveLength(5);
  });

  it("a version newer still, while the line shows, keeps the same line and the focus in it", async () => {
    await open("1.0.54");
    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    const first = line();
    reloads().focus();
    served = { version: "1.0.56" };
    await later(5 * MINUTE);
    expect(line()).toBe(first);
    expect(document.activeElement).toBe(reloads());
  });

  it("× puts it off for that version; a later version shows it again, and a shell drawn again keeps it", async () => {
    await open("1.0.54");
    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    const close = putsOff();
    close.focus();
    close.click();
    expect(line()).toBeNull();
    // The focus goes to the page, not to the top of the document.
    expect(document.activeElement).toBe(document.getElementById("main"));
    await later(5 * MINUTE);
    expect(line()).toBeNull();

    served = { version: "1.0.56" };
    await later(5 * MINUTE);
    expect(line()).not.toBeNull();
    // The shell drawn again (signed in again, another organization): it is in the new one, once, and not said again.
    await later(100);
    ui.quietAnnouncements();
    shell();
    expect(document.querySelectorAll(".update-row")).toHaveLength(1);
    expect(document.querySelectorAll(".update-panel")).toHaveLength(1);
    await later(100);
    expect(said()).toBe("");
  });

  it("is quiet when the server cannot answer, and reads the version a server not ready names", async () => {
    await open("1.0.54");
    served = { offline: true };
    await later(5 * MINUTE);
    // A proxy's error page while the server restarts.
    served = { notJson: true, status: 502 };
    await later(5 * MINUTE);
    // The old server shutting down names its own version: nothing new.
    served = { version: "1.0.54", status: 503 };
    await later(5 * MINUTE);
    expect(asked).toHaveLength(4);
    expect(line()).toBeNull();
    // The new one, up but not ready yet: its version is there all the same.
    served = { version: "1.0.55", status: 503 };
    await later(5 * MINUTE);
    expect(line()).not.toBeNull();
  });

  it("knows its version from its page: a tab brought back after an upgrade offers Reload at once", async () => {
    await open("1.0.55", 200, "1.0.54");
    expect(asked).toHaveLength(1);
    expect(line()).not.toBeNull();
    expect(await own.consoleVersion()).toBe("1.0.54");
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
  });

  it("the line goes when the server is back at the console's own version", async () => {
    await open("1.0.54", 200, "1.0.54");
    expect(line()).toBeNull();
    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    expect(line()).not.toBeNull();
    served = { offline: true };
    await later(5 * MINUTE);
    expect(line()).not.toBeNull();
    // The focus that was in it goes to the page.
    reloads().focus();
    served = { version: "1.0.54" };
    await later(5 * MINUTE);
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(document.getElementById("main"));
  });

  it("the frame's footer says the console's own version, as the menu does", async () => {
    await open("1.0.55", 200, "1.0.54");
    const { frameFooter } = await import("../static/admin/lib/frame.js");
    const footer = frameFooter({});
    await settle();
    expect(footer.querySelector(".cf-version")!.textContent).toBe("Version 1.0.54");
    expect(asked).toHaveLength(1);
  });

  it("gives up a request that hangs, and the checks go on", async () => {
    await open("1.0.54");
    served = { hang: true };
    await later(5 * MINUTE);
    expect(asked).toHaveLength(2);
    // Given up after 10 seconds; a return to the tab a minute after asks again.
    await later(10_000);
    served = { version: "1.0.55" };
    await later(50_000);
    focusTab();
    await settle();
    expect(asked).toHaveLength(3);
    expect(line()).not.toBeNull();
    // And the 5 minutes run from there.
    await later(5 * MINUTE);
    expect(asked).toHaveLength(4);
  });

  it("knows its version from a server not ready at load (its 503 names it)", async () => {
    await open("1.0.54", 503);
    expect(await own.consoleVersion()).toBe("1.0.54");
    served = { version: "1.0.54" };
    await later(5 * MINUTE);
    expect(line()).toBeNull();
  });

  it("takes the first answer as the console's version when the check at load failed", async () => {
    await open("1.0.54");
    expect(await own.consoleVersion()).toBe("1.0.54");
    stop();
    // A fresh console whose first check failed.
    vi.resetModules();
    served = { offline: true };
    update = await import("../static/admin/lib/update.js");
    own = await import("../static/admin/lib/version.js");
    shell();
    stop = update.watchVersion();
    await settle();
    expect(await own.consoleVersion()).toBeNull();
    served = { version: "1.0.55" };
    await later(5 * MINUTE);
    expect(line()).toBeNull();
    expect(await own.consoleVersion()).toBe("1.0.55");
    served = { version: "1.0.56" };
    await later(5 * MINUTE);
    expect(line()).not.toBeNull();
  });
});

// @vitest-environment happy-dom
/**
 * Alerts on an iPhone or iPad (static/admin/lib/alerts.js): in a browser there, the panel says how to add the console to
 * the Home screen, the only place where its notifications arrive; elsewhere it stays as it was.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The pages of the console are not needed here, and some load files only a server has.
vi.mock("../static/admin/lib/pages.js", () => ({ GROUPS: () => [], VIEWS: {} }));

let lib: any;
const SAFARI = (os: string, version: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;
const CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const nav = (userAgent: string, more = {}) => ({ userAgent, maxTouchPoints: 5, ...more });

beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  delete (window as any).Notification;
  delete (globalThis as any).Notification;
  lib = await import("../static/admin/lib/alerts.js");
});
afterEach(() => vi.unstubAllGlobals());

describe("whether the Home screen is the step still to do", () => {
  it("on an iPhone or iPad from iOS 16.4 on, in any browser", () => {
    for (const ua of [SAFARI("16_4", "16.4"), SAFARI("17_0", "17.0"), SAFARI("18_6", "26.0"), CHROME, IPAD]) expect(lib.needsHomeScreen(nav(ua)), ua).toBe(true);
  });

  it("not where it would change nothing: an older iOS, a Mac, another phone, a console opened from there", () => {
    expect(lib.needsHomeScreen(nav(SAFARI("16_3", "16.3")))).toBe(false);
    expect(lib.needsHomeScreen(nav(SAFARI("15_8", "15.8")))).toBe(false);
    expect(lib.needsHomeScreen(nav(IPAD, { maxTouchPoints: 0 }))).toBe(false);
    expect(lib.needsHomeScreen(nav(ANDROID))).toBe(false);
    expect(lib.needsHomeScreen(nav(CHROME, { standalone: true }))).toBe(false);
  });

  it("nor where notifications work", () => {
    vi.stubGlobal("Notification", class {});
    expect(lib.needsHomeScreen(nav(CHROME))).toBe(false);
  });
});

describe("the alerts panel", () => {
  const panel = (ua: string) => {
    vi.stubGlobal("navigator", nav(ua));
    return lib.alertsPanel() as HTMLElement;
  };

  it("says the steps on an iPhone, without a button that could not work", () => {
    const p = panel(CHROME);
    expect([...p.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual(["Tap Share in the browser (it may be behind «···»).", "Choose «Add to Home Screen»."]);
    expect(p.textContent).not.toContain("This browser cannot show notifications");
    expect(p.querySelector("button")).toBeNull();
  });

  it("stays as it was in another browser without notifications", () => {
    const p = panel(ANDROID);
    expect(p.textContent).toContain("This browser cannot show notifications.");
    expect(p.querySelector("ol")).toBeNull();
    expect(p.querySelector("button")!.disabled).toBe(true);
  });
});

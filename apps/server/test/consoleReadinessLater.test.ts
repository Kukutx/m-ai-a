// @vitest-environment happy-dom
/**
 * The classic console's readiness list (static/admin/lib/readiness.js), on happy-dom, in English: an item for later
 * (ReadinessItem.later, 1.0.56) is listed under its own words after the things to do, and once confirmed it is never
 * asked again, also when a setting it covers has changed since.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

// The channels' page (and the widget editor it opens) is not needed here: only its names for a channel and its fields.
vi.mock("../static/admin/views/channels.js", () => ({ channelName: (id: string) => id, fieldLabel: (id: string) => id }));

let readinessPanel: (r: unknown, refresh: () => void) => HTMLElement;
beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ({ readinessPanel } = (await import("../static/admin/lib/readiness.js")) as never);
});

const item = (over: Record<string, unknown>) => ({ severity: "advice", state: "todo", manual: false, confirmable: false, tags: [], reason: null, params: {}, fix: { page: "widgets", id: null }, confirmation: null, fingerprint: null, revision: 0, ...over });
const retention = item({ id: "retention", severity: "blocking", reason: "forever", fix: { page: "settings", id: null } });
const review = (over: Record<string, unknown> = {}) => item({ id: "privacy_review", manual: true, ...over });
const panel = (items: unknown[]) => readinessPanel({ widgetId: "w1", ready: false, open: { blocking: 1, advice: 0 }, items }, () => {});
const checks = (el: Element) => [...el.querySelectorAll("[data-check]")].map((x) => x.getAttribute("data-check"));

describe("classic console: readiness items for later", () => {
  it("lists them in a group of their own, after the things to do", () => {
    const p = panel([retention, review({ later: true })]);
    const [todo, later] = [...p.querySelectorAll("ul.rd-list")];
    expect(checks(todo!)).toEqual(["retention"]);
    expect(checks(later!)).toEqual(["privacy_review"]);
    const group = later!.closest('[role="group"]')!;
    expect(p.querySelector(`#${group.getAttribute("aria-labelledby")}`)!.textContent).toBe("When you sign the contract");
    expect(later!.querySelector(".badge")!.textContent).toBe("For later");
    expect(p.textContent).not.toContain("Advice to consider");
  });

  it("says that settings changed after a confirmation, without asking for another", () => {
    const confirmation = { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: true };
    const later = panel([retention, review({ later: true, state: "confirmed", confirmation })]).querySelector('[data-check="privacy_review"]')!;
    expect(later.querySelector(".badge")!.textContent).toBe("Confirmed");
    expect(later.textContent).toContain("Some of the chat's settings have changed since. Opinion 12");
    expect(later.textContent).not.toContain("confirm it again");
  });

  it("keeps it among the things to do where the installation makes it blocking", () => {
    const p = panel([retention, review({ severity: "blocking" })]);
    expect(p.querySelectorAll("ul.rd-list")).toHaveLength(1);
    expect(p.querySelector('[role="group"]')).toBeNull();
    expect(p.querySelector('[data-check="privacy_review"] .badge')!.textContent).toBe("To do");
  });
});

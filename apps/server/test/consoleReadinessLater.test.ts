// @vitest-environment happy-dom
/**
 * The classic console's readiness list (static/admin/lib/readiness.js), on happy-dom, in English: an item for later
 * (ReadinessItem.later, 1.0.56) is listed under its own words after the things to do, and once confirmed it is never
 * asked again: when a setting it covers has changed since, it says so and can be updated in place, by who may, from the
 * note already written; a note someone else saved meanwhile is read before it is replaced.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The signed-in person may confirm, unless a test says otherwise. Neither they nor the channels' page bring the other pages in: the widget editor loads
// the widget's look from the built widget, which a browser test environment cannot resolve.
const { rights, api } = vi.hoisted(() => ({ rights: { write: true }, api: vi.fn() }));
vi.mock("../static/admin/lib/auth.js", () => ({ allowed: (p: string) => p !== "config:write" || rights.write }));
vi.mock("../static/admin/lib/ui.js", async (original) => ({ ...(await original<Record<string, unknown>>()), api }));
vi.mock("../static/admin/views/channels.js", () => ({ channelName: (id: string) => id, fieldLabel: (id: string) => id }));

let readinessPanel: (r: unknown, refresh: () => void) => HTMLElement;
let ApiError: new (status: number, body: unknown) => Error;
beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ({ readinessPanel } = (await import("../static/admin/lib/readiness.js")) as never);
  ({ ApiError } = (await import("../static/admin/lib/ui.js")) as never);
});
afterEach(() => {
  rights.write = true;
  api.mockReset();
  document.body.replaceChildren();
});

const item = (over: Record<string, unknown>) => ({ severity: "advice", state: "todo", manual: false, confirmable: false, tags: [], reason: null, params: {}, fix: { page: "widgets", id: null }, confirmation: null, fingerprint: null, revision: 0, ...over });
const retention = item({ id: "retention", severity: "blocking", reason: "forever", fix: { page: "settings", id: null } });
const review = (over: Record<string, unknown> = {}) => item({ id: "privacy_review", manual: true, ...over });
const panel = (items: unknown[]) => readinessPanel({ widgetId: "w1", ready: false, open: { blocking: 1, advice: 0 }, items }, () => {});
const buttons = (el: Element) => [...el.querySelectorAll("button, a.btn")].map((b) => b.textContent);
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
    expect(buttons(later!)).toContain("Confirm…");
    expect(p.textContent).not.toContain("Advice to consider");
  });

  const confirmed = (over: Record<string, unknown> = {}, confirmation: Record<string, unknown> = {}) =>
    panel([retention, review({ later: true, state: "confirmed", confirmation: { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: false, ...confirmation }, ...over })]).querySelector('[data-check="privacy_review"]')!;
  const lines = (el: Element) => [...el.querySelectorAll(".rd-body > p")].map((x) => x.textContent);

  it("says that settings changed after a confirmation, which can then be updated in place", () => {
    const later = confirmed({ fingerprint: "fp-2" }, { outdated: true });
    expect(later.querySelector(".badge")!.textContent).toBe("Confirmed");
    // The console's sentence and the person's note, each on its own line.
    expect(lines(later)).toEqual([expect.stringMatching(/^Confirmed by Ada on .+\. Something in the chat has changed since\.$/), "Note: Opinion 12"]);
    expect(later.textContent).not.toContain("confirm it again");
    expect(buttons(later)).toEqual(["Update the confirmation…", "Withdraw"]);
  });

  it("offers neither to who may not change the configuration", () => {
    rights.write = false;
    const later = confirmed({ fingerprint: "fp-2" }, { outdated: true });
    expect(lines(later)).toEqual([expect.stringMatching(/Something in the chat has changed since\.$/), "Note: Opinion 12"]);
    expect(buttons(later)).toEqual([]);
  });

  /** Opens the update of an outdated confirmation by Ada («Opinion 12»), then answers its Confirm with a 409 and the item as `now`. */
  const updateMet = async (now: Record<string, unknown>) => {
    const later = confirmed({ fingerprint: "fp-2", revision: 3 }, { outdated: true });
    document.body.append(later);
    [...later.querySelectorAll("button")].find((b) => b.textContent === "Update the confirmation…")!.click();
    const dialog = await vi.waitFor(() => document.querySelector("dialog")!.querySelector("form")!);
    const note = dialog.querySelector("textarea")!;
    expect(note.value).toBe("Opinion 12");
    note.value = "Opinion 14";
    const intoView = vi.spyOn(Element.prototype, "scrollIntoView");
    api.mockRejectedValueOnce(new ApiError(409, { error: { code: "conflict", message: "changed", details: { reason: "changed" } } }));
    api.mockResolvedValueOnce({ widgetId: "w1", ready: true, items: [review({ later: true, state: "confirmed", fingerprint: "fp-3", revision: 4, confirmation: { by: "Ada", at: "2026-12-01T10:00:00Z", note: "Opinion 12", scope: "widget", outdated: true }, ...now })] });
    dialog.requestSubmit();
    const again = await vi.waitFor(() => {
      const n = dialog.querySelector(".notice");
      expect(n).not.toBeNull();
      return n!;
    });
    expect(again.textContent).toContain("This item changed while you were reading it.");
    expect(note.value).toBe("Opinion 14");
    // Brought into view: on a phone it opens below the fold.
    expect(intoView.mock.contexts).toContain(again);
    intoView.mockRestore();
    return { dialog, again };
  };

  it("shows the note someone else saved meanwhile before replacing it, with who and when", async () => {
    const { dialog, again } = await updateMet({ confirmation: { by: "Grace", at: "2026-12-05T10:00:00Z", note: "Opinion 13", scope: "widget", outdated: true } });
    expect(again.lastElementChild!.textContent).toMatch(/^Note saved meanwhile by Grace on .*2026.*: Opinion 13$/);
    api.mockResolvedValueOnce({});
    dialog.requestSubmit();
    await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    expect(api.mock.calls.at(-1)).toEqual(["POST", "/widgets/w1/readiness/confirm", { check: "privacy_review", note: "Opinion 14", fingerprint: "fp-3", revision: 4 }]);
  });

  it("repeats no note when the saved one is still the one it started from", async () => {
    const { again } = await updateMet({});
    expect(again.textContent).not.toContain("Note saved meanwhile");
  });

  it("asks who reviewed it only while it is open, and claims no change it does not know of", () => {
    expect(lines(panel([review({ later: true })]).querySelector('[data-check="privacy_review"]')!)).toEqual(["Note here who reviewed the privacy notice and how this chat processes visitors' data."]);
    const later = confirmed();
    expect(lines(later)).toEqual([expect.stringMatching(/^Confirmed by Ada on [^.]+\.$/), "Note: Opinion 12"]);
    expect(buttons(later)).toEqual(["Withdraw"]);
    expect(lines(confirmed({}, { note: null }))).toHaveLength(1);
  });

  it("keeps it among the things to do where the installation makes it blocking", () => {
    const p = panel([retention, review({ severity: "blocking" })]);
    expect(p.querySelectorAll("ul.rd-list")).toHaveLength(1);
    expect(p.querySelector('[role="group"]')).toBeNull();
    expect(p.querySelector('[data-check="privacy_review"] .badge')!.textContent).toBe("To do");
  });
});

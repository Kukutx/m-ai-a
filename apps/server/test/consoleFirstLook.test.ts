// @vitest-environment happy-dom
/**
 * The classic console for someone who opens it for the first time (1.0.59), on happy-dom, in English: the check at the end
 * of Quick setup lists only what is still missing; what the server's manager looks for is folded under «Technical
 * details», never in the sentence; a daily limit in tokens is told in answers only from a true average.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { rights, api } = vi.hoisted(() => ({ rights: { "analytics:read": true, "config:write": true, "security:manage": true } as Record<string, boolean>, api: vi.fn() }));
vi.mock("../static/admin/lib/auth.js", () => ({ allowed: (p: string) => rights[p] ?? true }));
vi.mock("../static/admin/lib/ui.js", async (original) => ({ ...(await original<Record<string, unknown>>()), api }));
vi.mock("../static/admin/views/channels.js", () => ({ channelName: (id: string) => id, fieldLabel: (id: string) => id }));

let readinessPanel: (r: unknown, refresh: () => void, options?: Record<string, unknown>) => HTMLElement;
let estimate: {
  tokensPerAnswer: () => Promise<number | null>;
  answersText: (limit: number | null, perAnswer: number | null) => string;
  tellAnswers: (label: HTMLElement, input: HTMLInputElement, otherwise: number | null | Promise<number | null>, hint?: string) => HTMLElement;
  readSharedLimit: () => Promise<number | null>;
};
let forgetKept: () => void;
let field: (label: string, input: HTMLElement, hint?: string | null) => HTMLElement;
beforeAll(async () => {
  localStorage.setItem("m-ai-a-admin-lang", "en");
  ({ readinessPanel } = (await import("../static/admin/lib/readiness.js")) as never);
  estimate = (await import("../static/admin/lib/tokenEstimate.js")) as never;
  ({ forgetKept } = (await import("../static/admin/lib/session.js")) as never);
  ({ field } = (await import("../static/admin/lib/form.js")) as never);
});
beforeEach(() => void Object.assign(rights, { "analytics:read": true, "config:write": true, "security:manage": true }));
afterEach(() => {
  api.mockReset();
  // The average kept for every field.
  forgetKept();
  document.body.replaceChildren();
});

const item = (over: Record<string, unknown>) => ({ severity: "blocking", state: "todo", manual: false, confirmable: false, tags: [], reason: null, params: {}, fix: { page: "widgets", id: null }, confirmation: null, fingerprint: null, revision: 0, ...over });
const websites = item({ id: "allowed_websites", reason: "none" });
const model = item({ id: "model", state: "ok" });
const review = item({ id: "privacy_review", manual: true, later: true });
const notice = item({ id: "privacy_notice", severity: "advice" });
const panel = (items: Record<string, unknown>[], options?: Record<string, unknown>) => {
  // As the server counts them: what is for later is in neither count.
  const open = (severity: string) => items.filter((i) => i.state === "todo" && !i.later && i.severity === severity).length;
  return readinessPanel({ widgetId: "wgt_1", ready: !open("blocking"), open: { blocking: open("blocking"), advice: open("advice") }, items }, () => {}, options);
};
const checks = (el: Element) => [...el.querySelectorAll("[data-check]")].map((x) => x.getAttribute("data-check"));
const whole = (el: Element) => [...el.querySelectorAll("a")].find((a) => a.textContent === "See the whole check");
const summary = (el: Element) => el.querySelector(".rd-summary")!.textContent;

describe("classic console: the check at the end of Quick setup", () => {
  it("lists only what holds back publishing, with a link to the whole check of that widget", () => {
    const p = panel([model, websites, review], { openOnly: true });
    expect(checks(p)).toEqual(["allowed_websites"]);
    expect(whole(p)!.getAttribute("href")).toBe("#/widgets?readiness=wgt_1");
    expect(whole(p)!.parentElement!.textContent).toBe("See the whole check");
  });

  it("does not list advice: how many there are stands beside the link, not in the line at the top", () => {
    const p = panel([model, websites, notice, review], { openOnly: true });
    expect(checks(p)).toEqual(["allowed_websites"]);
    expect(whole(p)!.parentElement!.textContent).toBe("Advice to consider: 1. See the whole check");
    expect(summary(p)).toBe("Not ready: 1 blocking item is open.");
  });

  it("shows no list when nothing holds back publishing; advice left is still counted beside the link", () => {
    const p = panel([model, notice], { openOnly: true });
    expect(p.querySelector("ul")).toBeNull();
    expect(whole(p)!.parentElement!.textContent).toBe("Advice to consider: 1. See the whole check");
    expect(summary(p)).toBe("Ready: nothing blocking is open.");
    expect(panel([model], { openOnly: true }).querySelector("ul")).toBeNull();
  });

  it("everywhere else lists advice, what is done and what is for later too, with the count at the top and no such link", () => {
    const p = panel([model, websites, notice, review]);
    expect(checks(p)).toEqual(["model", "allowed_websites", "privacy_notice", "privacy_review"]);
    expect(summary(p)).toBe("Not ready: 1 blocking item is open. Advice to consider: 1.");
    expect(whole(p)).toBeUndefined();
    expect(p.textContent!.split("Advice to consider")).toHaveLength(2);
  });
});

describe("classic console: what whoever manages the server looks for", () => {
  it.each([
    ["channel", "not_https"],
    ["security_contact", "not_https"],
  ])("%s: %s names the setting under «Technical details» only", (id, reason) => {
    const row = panel([item({ id, reason })]).querySelector(`[data-check="${id}"]`)!;
    const details = row.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("code")!.textContent).toBe("PUBLIC_BASE_URL");
    details.remove();
    expect(row.textContent).toMatch(/https/);
    expect(row.textContent).not.toMatch(/[A-Z]+_[A-Z]+/);
  });

  it("no other item has an empty «Technical details»", () => {
    expect(panel([websites]).querySelector("details")).toBeNull();
  });
});

const day = (answers: number, inputTokens: number, outputTokens: number, over: Record<string, number> = {}) => ({ date: "2026-12-01", answers, failed: 0, extractive: 0, inputTokens, outputTokens, ...over });
/** GET /capacity: the days, and how many answers were written with quotes because no model could. */
const report = (daily: unknown[], extractiveNoModel = 0) => ({ current: { extractiveNoModel }, daily });

describe("classic console: a daily limit in tokens, in answers", () => {
  it("averages the tokens over the answers a model wrote: quotes once the limit is used up ask no model", async () => {
    api.mockResolvedValue(report([day(30, 40_000, 5_000), day(510, 10_000, 5_000, { extractive: 500 })]));
    expect(await estimate.tokensPerAnswer()).toBe(1500);
    expect(api).toHaveBeenCalledWith("GET", "/capacity?days=30&tz=UTC");
  });

  it("leaves out a day whose tokens hold those of no answer: one that failed, quotes because no model could", async () => {
    api.mockResolvedValueOnce(report([day(40, 50_000, 10_000), day(40, 900_000, 0, { failed: 1 })]));
    expect(await estimate.tokensPerAnswer()).toBe(1500);
    api.mockResolvedValueOnce(report([day(40, 50_000, 10_000), day(40, 900_000, 0, { extractive: 1 })], 1));
    expect(await estimate.tokensPerAnswer()).toBe(1500);
  });

  it("says nothing without a true average: too few answers, none, a report that cannot be read, no right to read it", async () => {
    api.mockResolvedValueOnce(report([day(19, 50_000, 10_000)]));
    expect(await estimate.tokensPerAnswer()).toBeNull();
    api.mockResolvedValueOnce(report([day(119, 50_000, 10_000, { extractive: 100 })]));
    expect(await estimate.tokensPerAnswer()).toBeNull();
    api.mockRejectedValueOnce(new Error("no report"));
    expect(await estimate.tokensPerAnswer()).toBeNull();
    // Who sets no limit may be limited to some sites: their report is not of every widget, as the line would say.
    api.mockClear();
    for (const right of ["analytics:read", "config:write"]) {
      rights[right] = false;
      expect(await estimate.tokensPerAnswer()).toBeNull();
      rights[right] = true;
    }
    expect(api).not.toHaveBeenCalled();
    expect(estimate.answersText(200_000, null)).toBe("");
  });

  it("rounds down to two figures, and says one and less than one in words", () => {
    expect(estimate.answersText(200_000, 1500)).toBe("About 130 answers a day, by the average of all widgets over the last 30 days.");
    expect(estimate.answersText(10_000_000, 1500)).toBe("About 6,600 answers a day, by the average of all widgets over the last 30 days.");
    expect(estimate.answersText(25_000, 1500)).toBe("About 16 answers a day, by the average of all widgets over the last 30 days.");
    expect(estimate.answersText(2_000, 1500)).toBe("About one answer a day, by the average of all widgets over the last 30 days.");
    expect(estimate.answersText(1_000, 1500)).toBe("Less than one answer a day, by the average of all widgets over the last 30 days.");
    // No limit: nothing to tell.
    expect(estimate.answersText(null, 1500)).toBe("");
    expect(estimate.answersText(0, 1500)).toBe("");
  });

  const line = (input: HTMLInputElement) => document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
  const limit = (otherwise: number | null | Promise<number | null>, value = "") => {
    const input = document.createElement("input");
    input.value = value;
    document.body.append(estimate.tellAnswers(field("Daily limit", input, "For each widget."), input, otherwise, "For each widget."));
    return input;
  };

  it("tells it under the field, after the field's own line, as the limit is typed; empty, the limit that applies then", async () => {
    api.mockResolvedValue(report([day(40, 50_000, 10_000)]));
    const input = limit(30_000, "200000");
    await vi.waitFor(() => expect(line(input)).toBe("For each widget. About 130 answers a day, by the average of all widgets over the last 30 days."));
    input.value = "";
    input.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(line(input)).toBe("For each widget. About 20 answers a day, by the average of all widgets over the last 30 days."));
  });

  it("tells it before the field is used, also when it is empty: nothing below it moves on a click", async () => {
    api.mockResolvedValue(report([day(40, 50_000, 10_000)]));
    const input = limit(Promise.resolve(30_000));
    await vi.waitFor(() => expect(line(input)).toBe("For each widget. About 20 answers a day, by the average of all widgets over the last 30 days."));
    const said = line(input);
    input.dispatchEvent(new Event("focus"));
    await Promise.resolve();
    expect(line(input)).toBe(said);
  });

  it("reads the report once for every field, again for someone else, and again while it could not be said", async () => {
    api.mockResolvedValueOnce(report([])).mockResolvedValue(report([day(40, 50_000, 10_000)]));
    const early = limit(30_000);
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r));
    expect(line(early)).toBe("For each widget.");
    for (const input of [limit(30_000), limit(30_000)]) await vi.waitFor(() => expect(line(input)).toContain("About 20 answers a day"));
    expect(api).toHaveBeenCalledTimes(2);
    forgetKept();
    const later = limit(30_000);
    await vi.waitFor(() => expect(line(later)).toContain("About 20 answers a day"));
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("a channel's empty limit is the one in Settings, else the server's; nothing for who may not read Settings", async () => {
    api.mockResolvedValueOnce({ dailyTokenBudget: 5_000, serverDefaults: { dailyTokenBudget: 9_000 } });
    expect(await estimate.readSharedLimit()).toBe(5_000);
    expect(api).toHaveBeenCalledWith("GET", "/settings");
    api.mockResolvedValueOnce({ dailyTokenBudget: null, serverDefaults: { dailyTokenBudget: 9_000 } });
    expect(await estimate.readSharedLimit()).toBe(9_000);
    api.mockRejectedValueOnce(new Error("no settings"));
    expect(await estimate.readSharedLimit()).toBeNull();
    rights["security:manage"] = false;
    api.mockClear();
    expect(await estimate.readSharedLimit()).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});

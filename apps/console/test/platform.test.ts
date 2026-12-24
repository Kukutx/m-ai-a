// The provider console's menu per platform role, its addresses, the filters read from an address, what an operator is
// asked to look at, the vendor details sent on save, the customers' board, and how a support session's name reaches
// the tab opened for it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PLATFORM_ROLE_PERMISSIONS, PlatformPermission, PlatformRole, type TenantHealth } from "@m-ai-a/protocol";
import { PLATFORM_GROUPS, platformPageOf } from "../src/shell/nav";
import { signals } from "../src/platform/health";
import { boardColumns, enterRefusal, handOver, type HandOverHost, SUPPORT_READY, SUPPORT_SESSION } from "../src/platform/management";
import { ApiError } from "../src/session/api";
import { awaitSession, sessionFrom, type EntryHost } from "../src/platform/SupportEntry";
import { customersSearch, grantsSearch, logSearch, LOG_KINDS } from "../src/platform/search";
import { vendorPatch } from "../src/platform/SettingsPage";
import { logAction } from "../src/platform/logWords";
import { LOG_ACTION, PLATFORM_ROLE } from "../src/platform/words";

const menuOf = (role: PlatformRole) =>
  PLATFORM_GROUPS.flatMap((g) => g.pages)
    .filter((p) => PLATFORM_ROLE_PERMISSIONS[role].includes(p.perm))
    .map((p) => p.id);

describe("the platform roles' names", () => {
  it("are the ones the customers read in the classic console, in Italian too", () => {
    const classic = join(import.meta.dirname, "../../server/static/admin");
    const line = /export const platformRoleName = .*/.exec(readFileSync(join(classic, "lib/ui.js"), "utf8"))![0];
    const there = [...line.matchAll(/(\w+): tx\("([^"]+)"\)/g)].map((m) => ({ role: m[1] as PlatformRole, name: m[2]! }));
    expect(there.map((x) => x.role).sort()).toEqual([...PlatformRole.options].sort());
    const italian = { classic: JSON.parse(readFileSync(join(classic, "i18n/it.json"), "utf8")), here: Object.assign({}, ...["shell", "platform"].map((f) => JSON.parse(readFileSync(join(import.meta.dirname, `../src/i18n/it/${f}.json`), "utf8")))) };
    for (const { role, name } of there) {
      expect(PLATFORM_ROLE[role]).toBe(name);
      expect(italian.here[name]).toBe(italian.classic[name]);
    }
  });
});

describe("the provider console's menu", () => {
  it("shows each role the pages its permissions read, and nothing else", () => {
    expect(menuOf("platform_owner")).toEqual(["customers", "access", "operators", "log", "settings"]);
    expect(menuOf("operations")).toEqual(["customers", "access", "operators", "log", "settings"]);
    expect(menuOf("support")).toEqual(["customers", "access", "operators", "settings"]);
    expect(menuOf("billing")).toEqual(["customers", "operators", "settings"]);
    expect(menuOf("viewer")).toEqual(["customers", "operators", "settings"]);
  });

  it("names only permissions the server knows, each page once", () => {
    const pages = PLATFORM_GROUPS.flatMap((g) => g.pages);
    for (const p of pages) expect(PlatformPermission.options).toContain(p.perm);
    expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
    expect(new Set(pages.map((p) => p.to)).size).toBe(pages.length);
  });

  it("finds the page of an address, a customer's page under Customers", () => {
    expect(platformPageOf("/console/platform")?.page.id).toBe("customers");
    expect(platformPageOf("/console/platform/customers/ten_1/sites")?.page.id).toBe("customers");
    expect(platformPageOf("/platform/log")?.page.id).toBe("log");
    expect(platformPageOf("/console/platform/access")?.group.label).toBe("Access");
    expect(platformPageOf("/console/platform/nothing")).toBeNull();
  });
});

describe("filters read from an address", () => {
  it("keep known values only", () => {
    expect(customersSearch({ q: "  Comune  ", status: "suspended" })).toEqual({ q: "Comune", status: "suspended" });
    expect(customersSearch({ q: "   ", status: "deleted" })).toEqual({});
    expect(customersSearch({ q: "x".repeat(300) }).q).toHaveLength(200);
    expect(customersSearch({ management: "managed", view: "list" })).toEqual({ management: "managed", view: "list" });
    expect(customersSearch({ management: "status_only", view: "board" })).toEqual({ management: "status_only", view: "board" });
    expect(customersSearch({ management: "everything", view: "grid" })).toEqual({});
    expect(grantsSearch({ status: "active" })).toEqual({ status: "active" });
    expect(grantsSearch({ status: "approved" })).toEqual({});
    expect(logSearch({ tenantId: "ten_abc", action: "operators." })).toEqual({ tenantId: "ten_abc", action: "operators." });
    expect(logSearch({ tenantId: "ten/../x", action: "users." })).toEqual({});
  });

  it("group the log by the prefixes of the actions it labels", () => {
    for (const kind of LOG_KINDS) expect(Object.keys(LOG_ACTION).some((a) => a.startsWith(kind)), kind).toBe(true);
  });

  // Every action the server can write: apps/server/test/consoleAuditLabels.test.ts.
  it("says an action in words, never its code", () => {
    const say = (action: string) => logAction((s) => s, action);
    expect(say("tenant.create")).toBe("Customer created");
    expect(say("auth.login")).toBe("Console sign-in");
    expect(say("sources.create")).toBe("Knowledge source: create");
    for (const a of ["something.new", "constructor", "users.create.extra", "users."]) expect(say(a), a).toBe("Other change");
  });
});

const health = (over: Partial<TenantHealth> = {}): TenantHealth => ({
  lastConversationAt: null,
  lastSignInAt: null,
  people: { active: 3, owners: 1, ownersWithoutSecondFactor: 0 },
  sites: { total: 1, paused: 0, notReady: 0, blockingSteps: 0 },
  tokensToday: 0,
  budgetUsedToday: null,
  sitesOverBudget: 0,
  failingSources: { count: 0, since: null },
  handoffsWaiting: 0,
  computedAt: "2026-12-17T10:00:00.000Z",
  ...over,
});
const words = {
  t: (s: string, ...a: unknown[]) => s.replace(/\{(\d)\}/g, (_, i) => String(a[Number(i)])),
  plural: (n: number, one: string, other: string) => (n === 1 ? one : other).replace("{0}", String(n)),
};

describe("what an operator is asked to look at", () => {
  it("nothing when all is in order", () => {
    expect(signals(words, health())).toEqual([]);
  });

  it("each problem once, with the tab that shows it", () => {
    const s = signals(words, health({
      people: { active: 2, owners: 0, ownersWithoutSecondFactor: 0 },
      sites: { total: 3, paused: 0, notReady: 2, blockingSteps: 5 },
      sitesOverBudget: 1,
      failingSources: { count: 1, since: "2026-12-01T00:00:00.000Z" },
      handoffsWaiting: 4,
    }));
    expect(s.map((x) => [x.tone, x.tab, x.text])).toEqual([
      ["attention", "people", "No owner"],
      ["attention", "sites", "2 sites not ready"],
      ["attention", "usage", "1 site over its daily budget"],
      ["attention", "overview", "1 source failing"],
      ["warning", "overview", "4 visitors waiting for a person"],
    ]);
  });

  it("an unknown readiness is a warning, never read as ready", () => {
    const s = signals(words, health({ sites: { total: 2, paused: 0, notReady: null, blockingSteps: null } }));
    expect(s).toEqual([{ tone: "warning", tab: "sites", text: "Readiness unknown" }]);
    expect(signals(words, health({ people: { active: 1, owners: 1, ownersWithoutSecondFactor: 1 } }))[0]!.text).toBe("1 owner without two-step verification");
  });
});

describe("the vendor details sent on save", () => {
  const before = { legalName: "Esempio S.r.l.", address: "Via Roma 1", privacyContact: "", securityContact: "security@example.org", supportPeriodMonths: "24", hostingProvider: "", hostingCountry: "IT" };

  it("only what changed; an emptied field is cleared, the support period is a number", () => {
    expect(vendorPatch(before, { ...before })).toEqual({});
    expect(vendorPatch(before, { ...before, legalName: " Esempio S.p.A. ", securityContact: "", supportPeriodMonths: "36" })).toEqual({
      legalName: "Esempio S.p.A.",
      securityContact: null,
      supportPeriodMonths: 36,
    });
    expect(vendorPatch(before, { ...before, address: "Via Roma 1 " })).toEqual({});
  });
});

describe("the customers' board", () => {
  const rows = [
    { id: "a", management: "status_only" as const },
    { id: "b", management: "managed" as const },
    { id: "c", management: "status_only" as const },
  ];

  it("puts those we manage first, then the others, each in the list's order", () => {
    expect(boardColumns(rows)).toEqual([
      { management: "managed", items: [rows[1]] },
      { management: "status_only", items: [rows[0], rows[2]] },
    ]);
  });

  it("has no column without customers: all managed alike, one customer, a filter", () => {
    expect(boardColumns([rows[1]!])).toEqual([{ management: "managed", items: [rows[1]] }]);
    expect(boardColumns([rows[0]!, rows[2]!])).toEqual([{ management: "status_only", items: [rows[0], rows[2]] }]);
    expect(boardColumns([])).toEqual([]);
  });
});

describe("a support session's name between the two tabs", () => {
  const ORIGIN = "https://console.example.org";
  const NAME = "sps_01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const LATE = "sps_01ARZ3NDEKTSV4RRFFQ69G5FAW";

  function host() {
    const listeners = new Set<(e: MessageEvent) => void>();
    const h: HandOverHost = {
      location: { origin: ORIGIN },
      addEventListener: ((_type: string, l: (e: MessageEvent) => void) => void listeners.add(l)) as HandOverHost["addEventListener"],
      removeEventListener: ((_type: string, l: (e: MessageEvent) => void) => void listeners.delete(l)) as HandOverHost["removeEventListener"],
    };
    const send = (source: unknown, origin: string, data: unknown) => {
      for (const l of [...listeners]) l({ source, origin, data } as MessageEvent);
    };
    return { h, send, listening: () => listeners.size };
  }

  it("goes to the tab opened for it, once, when that tab says it is ready", () => {
    const { h, send, listening } = host();
    const tab = { postMessage: vi.fn() };
    handOver(tab, h).give({ session: NAME });
    send(tab, ORIGIN, { type: SUPPORT_READY });
    expect(tab.postMessage).toHaveBeenCalledTimes(1);
    expect(tab.postMessage).toHaveBeenCalledWith({ type: SUPPORT_SESSION, session: NAME }, ORIGIN);
    expect(listening()).toBe(0);
    send(tab, ORIGIN, { type: SUPPORT_READY });
    expect(tab.postMessage).toHaveBeenCalledTimes(1);
  });

  it("reaches a tab that was ready before the server answered (listening from the moment the tab opens)", async () => {
    const { h, send, listening } = host();
    const tab = { postMessage: vi.fn() };
    const waiting = handOver(tab, h);
    // The tab loads first (scripts cached), the server answers later.
    send(tab, ORIGIN, { type: SUPPORT_READY });
    expect(tab.postMessage).not.toHaveBeenCalled();
    const answer = new Promise<{ session: string }>((resolve) => setTimeout(() => resolve({ session: LATE }), 30));
    waiting.give(await answer);
    expect(tab.postMessage).toHaveBeenCalledTimes(1);
    expect(tab.postMessage).toHaveBeenCalledWith({ type: SUPPORT_SESSION, session: LATE }, ORIGIN);
    expect(listening()).toBe(0);
  });

  it("stops listening, with nothing sent, when the call fails or the tab is gone", () => {
    const { h, send, listening } = host();
    const tab = { postMessage: vi.fn() };
    const waiting = handOver(tab, h);
    send(tab, ORIGIN, { type: SUPPORT_READY });
    waiting.cancel();
    expect(listening()).toBe(0);
    waiting.give({ session: NAME });
    expect(tab.postMessage).not.toHaveBeenCalled();
  });

  it("goes to nobody else: another window, another origin, another message", () => {
    const { h, send, listening } = host();
    const tab = { postMessage: vi.fn() };
    const other = { postMessage: vi.fn() };
    handOver(tab, h).give({ session: NAME });
    send(other, ORIGIN, { type: SUPPORT_READY });
    send(tab, "https://elsewhere.example.org", { type: SUPPORT_READY });
    send(tab, ORIGIN, { type: "something-else" });
    send(tab, ORIGIN, null);
    expect(tab.postMessage).not.toHaveBeenCalled();
    expect(other.postMessage).not.toHaveBeenCalled();
    expect(listening()).toBe(1);
  });

  it("is forgotten after two minutes if the tab never says it is ready", () => {
    vi.useFakeTimers();
    try {
      const { h, send, listening } = host();
      const tab = { postMessage: vi.fn() };
      const waiting = handOver(tab, h);
      waiting.give({ session: NAME });
      vi.advanceTimersByTime(120_000);
      expect(listening()).toBe(0);
      send(tab, ORIGIN, { type: SUPPORT_READY });
      expect(tab.postMessage).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  function tabHost(opener: unknown) {
    const listeners = new Set<(e: MessageEvent) => void>();
    const h: EntryHost = {
      opener,
      location: { origin: ORIGIN },
      addEventListener: ((_type: string, l: (e: MessageEvent) => void) => void listeners.add(l)) as EntryHost["addEventListener"],
      removeEventListener: ((_type: string, l: (e: MessageEvent) => void) => void listeners.delete(l)) as EntryHost["removeEventListener"],
    };
    const send = (source: unknown, data: unknown) => {
      for (const l of [...listeners]) l({ source, origin: ORIGIN, data } as MessageEvent);
    };
    return { h, send, listening: () => listeners.size };
  }

  it("is asked for by the new tab until it comes, then the tab lets go of the provider console's tab", () => {
    vi.useFakeTimers();
    try {
      const opener = { postMessage: vi.fn() };
      const { h, send, listening } = tabHost(opener);
      const got = vi.fn();
      awaitSession(h, got);
      expect(opener.postMessage).toHaveBeenCalledTimes(1);
      expect(opener.postMessage).toHaveBeenCalledWith({ type: SUPPORT_READY }, ORIGIN);
      // The provider console was not listening yet: the tab says it again.
      vi.advanceTimersByTime(1_000);
      expect(opener.postMessage).toHaveBeenCalledTimes(3);
      send(opener, { type: SUPPORT_SESSION, session: NAME });
      expect(got).toHaveBeenCalledWith(NAME);
      expect(h.opener).toBeNull();
      expect(listening()).toBe(0);
      vi.advanceTimersByTime(5_000);
      expect(opener.postMessage).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for nothing in a tab opened on its own", () => {
    const { h } = tabHost(null);
    expect(awaitSession(h, vi.fn())).toBeNull();
  });

  it("is taken by the new tab only from the page that opened it, on the same origin", () => {
    const opener = {};
    const named = { type: SUPPORT_SESSION, session: NAME };
    expect(sessionFrom({ source: opener as MessageEventSource, origin: ORIGIN, data: named }, opener, ORIGIN)).toBe(NAME);
    expect(sessionFrom({ source: {} as MessageEventSource, origin: ORIGIN, data: named }, opener, ORIGIN)).toBeNull();
    expect(sessionFrom({ source: opener as MessageEventSource, origin: "https://elsewhere.example.org", data: named }, opener, ORIGIN)).toBeNull();
    expect(sessionFrom({ source: opener as MessageEventSource, origin: ORIGIN, data: { type: SUPPORT_READY, session: NAME } }, opener, ORIGIN)).toBeNull();
    for (const session of ["", "ses_01ARZ3NDEKTSV4RRFFQ69G5FAV", "ga_sp_example", 1, undefined])
      expect(sessionFrom({ source: opener as MessageEventSource, origin: ORIGIN, data: { type: SUPPORT_SESSION, session } }, opener, ORIGIN)).toBeNull();
    expect(sessionFrom({ source: null, origin: ORIGIN, data: named }, null, ORIGIN)).toBeNull();
  });
});

describe("why entering a customer's console was refused", () => {
  const refused = (status: number, reason: string | undefined) => new ApiError(status, status === 409 ? "conflict" : "forbidden", reason, reason ? { reason } : undefined, "refused");

  it("says it in the operator's words for each reason the server gives", () => {
    expect(enterRefusal(refused(409, "management_paused"))).toMatch(/only an owner can allow them again/);
    expect(enterRefusal(refused(403, "support_off"))).toMatch(/turned support access off/);
    expect(enterRefusal(refused(409, "tenant_suspended"))).toMatch(/suspended/);
    expect(enterRefusal(refused(409, "not_managed"))).toMatch(/no longer manage/);
  });

  it("leaves any other error to the usual notice", () => {
    expect(enterRefusal(refused(403, "confirm_required"))).toBeNull();
    expect(enterRefusal(refused(500, undefined))).toBeNull();
    expect(enterRefusal(new Error("network"))).toBeNull();
  });
});

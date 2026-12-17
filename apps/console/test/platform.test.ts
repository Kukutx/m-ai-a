// The provider console's menu per platform role, its addresses, the filters read from an address, what an operator is
// asked to look at, and the vendor details sent on save.
import { describe, expect, it } from "vitest";
import { PLATFORM_ROLE_PERMISSIONS, PlatformPermission, PlatformRole, type TenantHealth } from "@m-ai-a/protocol";
import { PLATFORM_GROUPS, platformPageOf } from "../src/shell/nav";
import { signals } from "../src/platform/health";
import { customersSearch, grantsSearch, logSearch, LOG_KINDS } from "../src/platform/search";
import { vendorPatch } from "../src/platform/SettingsPage";
import { LOG_ACTION } from "../src/platform/words";

const menuOf = (role: PlatformRole) =>
  PLATFORM_GROUPS.flatMap((g) => g.pages)
    .filter((p) => PLATFORM_ROLE_PERMISSIONS[role].includes(p.perm))
    .map((p) => p.id);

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
    expect(grantsSearch({ status: "active" })).toEqual({ status: "active" });
    expect(grantsSearch({ status: "approved" })).toEqual({});
    expect(logSearch({ tenantId: "ten_abc", action: "operators." })).toEqual({ tenantId: "ten_abc", action: "operators." });
    expect(logSearch({ tenantId: "ten/../x", action: "users." })).toEqual({});
  });

  it("group the log by the prefixes of the actions it labels", () => {
    for (const kind of LOG_KINDS) expect(Object.keys(LOG_ACTION).some((a) => a.startsWith(kind)), kind).toBe(true);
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

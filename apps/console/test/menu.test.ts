// The menu by role (shell/menu.ts): each role sees the pages it works on, never one it may not open; the technical
// pages are under «Avanzate», last; every page of the table has a place for the roles that set the console up.
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Me } from "@m-ai-a/protocol";
import { ADVANCED, MENU_BY_ROLE, menuFor } from "../src/shell/menu";
import { GROUPS } from "../src/shell/nav";

type Role = Me["role"];
const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];
const canAs = (role: Role) => (perm: string | null) => perm === null || (ROLE_PERMISSIONS[role] as readonly string[]).includes(perm);
const ids = (role: Role) => menuFor(role, canAs(role)).flatMap((g) => g.pages.map((p) => p.id));
const ALL = GROUPS.flatMap((g) => g.pages);

describe("the menu by role", () => {
  it("shows an operator only their work: the requests, their hours, the conversations", () => {
    expect(ids("agent")).toEqual(["inbox", "hours", "conversations"]);
    expect(menuFor("agent", canAs("agent")).some((g) => g.advanced)).toBe(false);
  });

  it("shows owners and admins every page, the technical ones closed under «Avanzate», last", () => {
    for (const role of ["owner", "admin"] as const) {
      const groups = menuFor(role, canAs(role));
      expect(groups.flatMap((g) => g.pages.map((p) => p.id)).sort()).toEqual(ALL.map((p) => p.id).sort());
      const advanced = groups.at(-1)!;
      expect(advanced).toMatchObject({ label: "Advanced", advanced: true });
      expect(advanced.pages.map((p) => p.id)).toEqual(ALL.map((p) => p.id).filter((id) => ADVANCED.includes(id)));
      // Only «Avanzate» holds them, and it is the only closed group.
      expect(groups.slice(0, -1).flatMap((g) => g.pages.map((p) => p.id)).filter((id) => ADVANCED.includes(id))).toEqual([]);
      expect(groups.filter((g) => g.advanced)).toHaveLength(1);
    }
  });

  it("never lists a page a role cannot open, and drops the groups left empty", () => {
    for (const role of ROLES) {
      const can = canAs(role);
      for (const g of menuFor(role, can)) {
        expect(g.pages.length, `${role}: ${g.label}`).toBeGreaterThan(0);
        for (const p of g.pages) expect(can(p.perm), `${role}: ${p.id}`).toBe(true);
      }
    }
  });

  it("names only pages that exist, and gives every role at least one page", () => {
    const known = new Set(ALL.map((p) => p.id));
    for (const role of ROLES) {
      const work = MENU_BY_ROLE[role];
      if (work !== "every") expect(work.filter((id) => !known.has(id)), role).toEqual([]);
      expect(ids(role).length, role).toBeGreaterThan(0);
    }
    expect(ADVANCED.filter((id) => !known.has(id))).toEqual([]);
  });

  it("keeps the order of the page table inside each group", () => {
    const order = ALL.map((p) => p.id);
    for (const role of ROLES)
      for (const g of menuFor(role, canAs(role))) {
        const at = g.pages.map((p) => order.indexOf(p.id));
        expect(at, `${role}: ${g.label}`).toEqual([...at].sort((a, b) => a - b));
      }
  });
});

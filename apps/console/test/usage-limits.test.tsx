// @vitest-environment happy-dom
// Usage's daily limits (1.0.59): the ceiling the provider set for the whole organization stands with each widget's budget,
// and once it is used up no widget says that its own lasts the day.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { CapacityBudget, CapacityCeiling } from "@m-ai-a/protocol";
import { I18nProvider } from "@m-ai-a/ui/i18n";
import { formats } from "../src/format";
import { CATALOGS } from "../src/i18n";
import { Budgets } from "../src/pages/usage/UsagePage";

afterEach(cleanup);

const f = formats("en");
const resetsAt = "2026-12-08T00:00:00.000Z";
const site = (o: Partial<CapacityBudget>): CapacityBudget => ({
  widgetId: "wgt_1", widgetName: "Site", budget: 1000, budgetFrom: "widget", usedToday: 100, usedUp: false, resetsAt, runsOutAt: null, averageDaily: 50, averageShare: 0.05, daysToBudget: null, ...o,
});
const ceiling: CapacityCeiling = { limit: 5000, usedToday: 4000, usedUp: false, resetsAt, runsOutAt: null, averageDaily: 2500 };
const limits = (budgets: CapacityBudget[], whole: CapacityCeiling | null) => (
  <I18nProvider initial="en" catalogs={CATALOGS}>
    <Budgets budgets={budgets} ceiling={whole} f={f} />
  </I18nProvider>
);
/** The table's rows, cell by cell, without its heading; null when there is no table. */
const rows = () => {
  const table = screen.queryByRole("table");
  return table && within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
};

it("shows the ceiling first, then each widget with a budget", () => {
  render(limits([site({}), site({ widgetId: "wgt_2", widgetName: "No limit", budget: null, averageShare: null })], ceiling));
  expect(rows()).toEqual([
    ["For the whole organization", "4,000 of 5,000 (80%)", "Lasts the day", "2,500 (50%)"],
    ["Site", "100 of 1,000 (10%)", "Lasts the day", "50 (5%)"],
  ]);
});

it("once the ceiling is used up, says that every widget answers with quotes only", () => {
  render(limits([site({}), site({ widgetId: "wgt_2", widgetName: "Used up", usedToday: 1000, usedUp: true })], { ...ceiling, usedToday: 5000, usedUp: true }));
  const until = f.when(resetsAt);
  expect(rows()!.map((r) => r[2])).toEqual([`Used up until ${until}`, `Quotes only until ${until}`, `Used up until ${until}`]);
});

it("tells a person limited to some sites that it is used up, without its figures", () => {
  render(limits([site({ budget: null, averageShare: null })], { limit: null, usedToday: null, usedUp: true, resetsAt, runsOutAt: null, averageDaily: null }));
  expect(rows()).toEqual([["For the whole organization", "—", `Used up until ${f.when(resetsAt)}`, "—"]]);
});

it("says that there is no daily limit only when there is none", () => {
  const { rerender } = render(limits([], null));
  expect(rows()).toBeNull();
  expect(screen.getByText("No daily limit.")).toBeTruthy();
  rerender(limits([], ceiling));
  expect(rows()).toHaveLength(1);
  expect(screen.queryByText("No daily limit.")).toBeNull();
});

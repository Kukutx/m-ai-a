// @vitest-environment happy-dom
// Rows of facts on phones: a row's menu sits beside the row's name, without a label; the other facts keep theirs.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DataTable } from "../src/shell/DataTable";

afterEach(cleanup);

it("puts a corner column beside the first one on phones, without its label, and keeps it in the table", () => {
  render(
    <DataTable
      label="Rows"
      rows={[{ id: "a", name: "First row", count: 3 }]}
      rowKey={(r) => r.id}
      columns={[
        { head: "Name", cell: (r) => r.name },
        { head: "Count", numeric: true, cell: (r) => String(r.count) },
        { head: "Actions", corner: true, cell: (r) => <button type="button">More actions for {r.name}</button> },
      ]}
    />,
  );
  const block = within(screen.getByRole("list", { name: "Rows" })).getByRole("listitem");
  const menu = within(block).getByRole("button", { name: "More actions for First row" });
  // Beside the name, in the same line, and not among the labelled facts.
  expect(menu.parentElement?.parentElement).toBe(within(block).getByText("First row").parentElement);
  expect(within(block).queryByText("Actions")).toBeNull();
  expect(within(block).getByText("Count")).toBeTruthy();
  // The table on computers keeps it as a column with its heading.
  const table = screen.getByRole("table", { name: "Rows" });
  expect(within(table).getByRole("columnheader", { name: "Actions" })).toBeTruthy();
  expect(within(table).getByRole("button", { name: "More actions for First row" })).toBeTruthy();
});

// @vitest-environment happy-dom
// Rows of facts. On phones a row says its name and what people look for, and a press opens the rest; one with nothing to
// open keeps its menu beside its name, without a label. From a tablet on it is a table, whose columns that do not fit
// stand under their row. The widths themselves are measured in a browser (e2e/console-next-fit.spec.js).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DataTable, places, type Column } from "../src/shell/DataTable";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
  const line = menu.parentElement!.parentElement!;
  expect(line.contains(within(block).getByText("First row"))).toBe(true);
  expect(line.contains(within(block).getByText("Count"))).toBe(false);
  expect(within(block).queryByText("Actions")).toBeNull();
  expect(within(block).getByText("Count")).toBeTruthy();
  // The table on computers keeps it as a column with its heading.
  const table = screen.getByRole("table", { name: "Rows" });
  expect(within(table).getByRole("columnheader", { name: "Actions" })).toBeTruthy();
  expect(within(table).getByRole("button", { name: "More actions for First row" })).toBeTruthy();
});

interface Row {
  id: string;
  name: string;
  state: string;
  used: number;
  place: string;
}
const ROWS: Row[] = [
  { id: "a", name: "First row", state: "active", used: 3, place: "Hall" },
  { id: "b", name: "Second row", state: "off", used: 0, place: "Desk" },
];
const COLUMNS: Column<Row>[] = [
  { head: "Name", cell: (r) => <><a href={`/${r.id}`}>{r.name}</a><p>More about it</p></> },
  { head: "State", glance: true, cell: (r) => r.state },
  { head: "Used", numeric: true, glance: "label", cell: (r) => String(r.used) },
  { head: "Place", stack: true, glance: (r) => (r.state === "off" ? "No place" : null), cell: (r) => r.place },
  { head: "Actions", corner: true, cell: (r) => <button type="button">More actions for {r.name}</button> },
];
const draw = (columns = COLUMNS, rows = ROWS) => render(<DataTable label="Rows" rows={rows} rowKey={(r) => r.id} columns={columns} />);
const item = (i: number) => within(within(screen.getByRole("list", { name: "Rows" })).getAllByRole("listitem")[i]!);

it("says the values worth a glance on a closed row, and opens the others and the menu with a press", () => {
  const { rerender } = draw();
  const head = item(0).getByRole("button", { name: /^First row/ });
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(item(0).getByText("active").textContent).toBe("State: active");
  // The name of a column that stands without its heading is there for screen readers only.
  expect(item(0).getByText("State:").className).toBe("sr-only");
  expect(item(0).getByText("Used:").className).toBe("");
  // A warning only where there is one; what it stands for opens with the rest.
  expect(item(0).queryByText("No place")).toBeNull();
  expect(item(1).getByText("No place")).toBeTruthy();
  expect(item(0).queryByText("Hall")).toBeNull();
  expect(item(0).queryByRole("button", { name: /More actions/ })).toBeNull();

  fireEvent.click(head);
  expect(head.getAttribute("aria-expanded")).toBe("true");
  expect(item(0).getByText("Hall")).toBeTruthy();
  expect(item(0).getByRole("button", { name: "More actions for First row" })).toBeTruthy();
  // What the head says whole is not said again, and only the row pressed opens.
  expect(item(0).getAllByText("active").length).toBe(1);
  fireEvent.click(item(1).getByRole("button", { name: /^Second row/ }));
  expect(item(1).queryByText("No place")).toBeNull();
  expect(item(1).getByText("Desk")).toBeTruthy();
  fireEvent.click(item(1).getByRole("button", { name: /^Second row/ }));
  expect(item(1).queryByText("Desk")).toBeNull();

  // The list refreshed: the row stays open, with the new values.
  rerender(<DataTable label="Rows" rows={ROWS.map((r) => ({ ...r, place: `${r.place} 2` }))} rowKey={(r) => r.id} columns={COLUMNS} />);
  expect(item(0).getByText("Hall 2")).toBeTruthy();
  fireEvent.click(head);
  expect(item(0).queryByText("Hall 2")).toBeNull();
});

it("does not fold a row that says everything already, and shows its value whole", () => {
  draw([COLUMNS[0]!, COLUMNS[1]!, COLUMNS[2]!, COLUMNS[4]!]);
  expect(item(0).queryByRole("button", { name: /^First row/ })).toBeNull();
  expect(item(0).getByRole("button", { name: "More actions for First row" })).toBeTruthy();
  cleanup();
  draw([COLUMNS[0]!, COLUMNS[3]!]);
  expect(item(0).getByText("Hall")).toBeTruthy();
});

it("says of a column left out on phones only its glance, and folds nothing for it", () => {
  draw([COLUMNS[0]!, { head: "Site", wide: true, stack: true, glance: (r) => `at ${r.place}`, cell: (r) => `the whole of ${r.place}` }, { head: "Count", wide: true, cell: () => "9 in all" }, COLUMNS[4]!]);
  expect(item(0).getByText("at Hall")).toBeTruthy();
  expect(item(0).queryByText("the whole of Hall")).toBeNull();
  expect(item(0).queryByText("9 in all")).toBeNull();
  expect(item(0).queryByRole("button", { name: /^First row/ })).toBeNull();
  expect(item(0).getByRole("button", { name: "More actions for First row" })).toBeTruthy();
  expect(within(screen.getByRole("table", { name: "Rows" })).getByText("the whole of Hall")).toBeTruthy();
});

it("moves the columns that do not fit into a line under the row, those not worth a glance first, and gives them back with the room", () => {
  let room = 400;
  const heads = (el: Element) => el.querySelectorAll("th").length;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return heads(this) * 100;
  });
  const columns = [...COLUMNS.slice(0, 4), { head: "Note", cell: () => "a note" }, COLUMNS[4]!];
  const { unmount } = draw(columns);
  const table = () => within(screen.getByRole("table", { name: "Rows" }));
  const names = () => table().getAllByRole("columnheader").map((th) => th.textContent);
  expect(names()).toEqual(["Name", "State", "Used", "Actions"]);
  const [, row, under] = table().getAllByRole("row");
  expect(within(row!).getAllByRole("cell").length).toBe(4);
  const cell = within(under!).getByRole("cell");
  expect(cell.getAttribute("colspan")).toBe("4");
  expect([...cell.querySelectorAll("dt")].map((x) => x.textContent)).toEqual(["Place", "Note"]);
  unmount();
  room = 600;
  draw(columns);
  expect(names()).toEqual(["Name", "State", "Used", "Place", "Note", "Actions"]);
  expect(screen.getByRole("table", { name: "Rows" }).querySelector("dl")).toBeNull();
});

it("keeps what is open in a value under its row when the same rows are read again, and starts over with other rows", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.querySelectorAll("th").length * 100;
  });
  const columns = [...COLUMNS.slice(0, 2), { head: "Why", stack: true, cell: (r: Row) => <details><summary>{r.place}</summary></details> }, COLUMNS[4]!];
  const table = (rows: Row[]) => <DataTable label="Rows" rows={rows} rowKey={(r) => r.id} columns={columns} />;
  const { rerender } = render(table(ROWS));
  const why = () => screen.getByRole("table", { name: "Rows" }).querySelector("dl details") as HTMLDetailsElement;
  const first = why();
  first.open = true;
  // A sync under way read again: new values, the same rows.
  rerender(table(ROWS.map((r) => ({ ...r, place: `${r.place} 2` }))));
  expect(why()).toBe(first);
  expect(why().open).toBe(true);
  expect(why().textContent).toBe("Hall 2");
  rerender(table([{ ...ROWS[0]!, id: "c" }]));
  expect(why()).not.toBe(first);
});

it("says why under the row, not in the column, for the rows that have something to say; on a phone under the value", () => {
  const why = { ...COLUMNS[1]!, under: (r: Row) => (r.state === "off" ? <p>Nobody turned it on yet.</p> : null) };
  draw([COLUMNS[0]!, why, COLUMNS[2]!, COLUMNS[4]!]);
  const rows = within(screen.getByRole("table", { name: "Rows" })).getAllByRole("row");
  // The headings, a row that has nothing to add, a row and its words.
  expect(rows.length).toBe(4);
  expect(within(rows[2]!).getByText("off")).toBeTruthy();
  expect(within(rows[2]!).queryByText("Nobody turned it on yet.")).toBeNull();
  const said = within(rows[3]!).getByRole("cell");
  expect(said.getAttribute("colspan")).toBe("4");
  expect(said.textContent).toBe("Nobody turned it on yet.");
  cleanup();
  draw([COLUMNS[0]!, { ...why, glance: undefined }, COLUMNS[2]!]);
  fireEvent.click(item(1).getByRole("button", { name: /^Second row/ }));
  expect(item(1).getByText("Nobody turned it on yet.").parentElement!.textContent).toBe("offNobody turned it on yet.");
});

it("starts the values under a row where a column of the table starts, when one is near; else they share the row alike", () => {
  const rem = 20;
  // Two fit in 735 px (14rem each, and 1.25 between them): the second one goes from the middle to the column beside it.
  expect(places({ at: [0, 425, 640], end: 735, rem }, 4)).toEqual([425]);
  expect(places({ at: [0], end: 735, rem }, 4)).toEqual([380]);
  // A column that would leave too little room to what follows it, or to what is before it, is not near.
  expect(places({ at: [0, 520], end: 735, rem }, 4)).toEqual([380]);
  expect(places({ at: [0, 240], end: 735, rem }, 4)).toEqual([380]);
  // A little less room is better than a start a few pixels beside a column.
  expect(places({ at: [0, 300], end: 600, rem }, 4)).toEqual([300]);
  // Three on a line, two of them under columns; never more places than values, and one value has the whole row.
  expect(places({ at: [0, 330, 420, 700, 900], end: 1_000, rem }, 9)).toEqual([330, 370]);
  expect(places({ at: [0, 430, 700], end: 1_000, rem }, 2)).toEqual([430]);
  expect(places({ at: [0, 330, 700], end: 1_000, rem }, 1)).toEqual([]);
});

it("gives the last value of a line, and one with a line of its own, the row to its end", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.querySelectorAll("th").length * 100;
  });
  // The table is 600 px wide, its columns 300 px apart.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const left = this.dataset.slot === "head-start" ? 300 * [...this.closest("tr")!.children].indexOf(this.closest("th")!) : 0;
    return new DOMRect(left, 0, this.tagName === "TABLE" ? 600 : 0, 0);
  });
  const value = (head: string, line = false): Column<Row> => ({ head, line, cell: () => head.toLowerCase() });
  draw([COLUMNS[0]!, value("One"), value("Two"), value("Three"), value("Why", true), value("Four")]);
  const [list] = screen.getByRole("table", { name: "Rows" }).querySelectorAll("dl");
  expect(Object.fromEntries([...list!.children].map((el) => [el.querySelector("dt")!.textContent, (el as HTMLElement).style.getPropertyValue("--place")]))).toEqual({
    One: "1",
    Two: "2 / -1",
    Three: "1 / -1",
    Why: "1 / -1",
    Four: "1 / -1",
  });
});

it("shares the room left in a table of long titles among its columns", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  const table = (rows: Row[]) => <DataTable label="Rows" rows={rows} rowKey={(r) => r.id} columns={COLUMNS} />;
  const { rerender } = render(table(ROWS));
  const spare = () => {
    const el = screen.getByRole("table", { name: "Rows" });
    return [el.style.getPropertyValue("--spare"), ...within(el).getAllByRole("columnheader").map((th) => th.firstElementChild!.matches(".me-\\(--spare\\)"))];
  };
  // 600 px left, after each of the four columns before the menu.
  expect(spare()).toEqual(["150px", true, true, true, true, false]);
  // Longer titles: measured again, nothing left.
  width.mockReturnValue(1000);
  rerender(table([...ROWS]));
  expect(spare()).toEqual(["", false, false, false, false, false]);
});

it("is as wide as its page, also with a few short columns on a very wide screen", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(3_600);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  draw();
  const el = screen.getByRole("table", { name: "Rows" });
  expect([el.style.getPropertyValue("--spare"), el.matches(".w-auto"), el.closest(".rounded-xl")!.matches(".w-fit")]).toEqual(["800px", false, false]);
});

it("lets a name wrap before a column leaves the table, but not a title (`titles`), which keeps the width of its first words", () => {
  // Every part 200 px: the table fits as it comes.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1_000);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1_000);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  const held = (titles: boolean) => {
    render(<DataTable label="Rows" rows={ROWS} rowKey={(r) => r.id} columns={COLUMNS} titles={titles} />);
    const width = screen.getByRole("table", { name: "Rows" }).style.getPropertyValue("--name");
    cleanup();
    return width;
  };
  expect([held(false), held(true)]).toEqual(["", "200px"]);
});

it("is as wide as its content in a narrow card (`snug`)", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1_000);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  render(<DataTable label="Rows" rows={ROWS} rowKey={(r) => r.id} columns={COLUMNS} snug />);
  const el = screen.getByRole("table", { name: "Rows" });
  expect([el.style.getPropertyValue("--spare"), el.matches(".w-auto"), el.closest(".rounded-xl")!.matches(".w-fit")]).toEqual(["", true, true]);
});

it("forgets where the columns stood when it is measured again, so no more of them leave a narrower table than must", () => {
  let room = 600;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room);
  // Each column 100 px, and what stands under a row as wide as the places it was given.
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    const places = this.querySelector("table")?.style.getPropertyValue("--places") ?? "";
    return Math.max(this.querySelectorAll("th").length * 100, ...[...places.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1])));
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const left = this.dataset.slot === "head-start" ? 100 * [...this.closest("tr")!.children].indexOf(this.closest("th")!) : 0;
    return new DOMRect(left, 0, this.tagName === "TABLE" ? room : 0, 0);
  });
  const columns: Column<Row>[] = [COLUMNS[0]!, ...["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((head) => ({ head, cell: () => head.toLowerCase() }))];
  const table = (rows: Row[]) => <DataTable label="Rows" rows={rows} rowKey={(r) => r.id} columns={columns} />;
  const { rerender } = render(table(ROWS));
  const el = () => screen.getByRole("table", { name: "Rows" });
  expect(within(el()).getAllByRole("columnheader")).toHaveLength(6);
  expect(el().style.getPropertyValue("--places")).toBe("300px minmax(0,1fr)");
  room = 250;
  rerender(table([{ ...ROWS[0]!, id: "c" }]));
  expect(within(el()).getAllByRole("columnheader")).toHaveLength(2);
});

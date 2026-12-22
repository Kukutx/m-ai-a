/**
 * Rows of facts, by the room they have: the width of the table's own box (a container query), not the screen's, so the
 * side menu, a dialog and the text size all count.
 *
 * - From 32rem, a table. The columns that do not fit beside the name stand in a line under the row instead, as wide as the
 *   table (the ones not marked `glance` first), so no table scrolls sideways and no row becomes a tall card on a tablet.
 * - Below, on a phone, a list: each row says its name and the one or two values people look for (`glance`), and a tap
 *   anywhere on that head opens the others under it, as the classic console's lists (static/admin/lib/foldRows.js). A row
 *   whose values all show, or with only one, has nothing to open.
 *
 * The first column names the row. A short column (a figure, a date, a badge, the menu) is as wide as its heading or its
 * widest value, each on one line; a column of several parts (`stack`) shares the room with the name, as Linear's,
 * GitHub's and Polaris' tables and the classic console's `fit` tables. A table is as wide as its content, with the page's
 * room after it, so a short name stays near its values on a wide screen: the name and the `stack` columns wrap from
 * 24rem. A table whose first column is a long title (`fill`, Conversations) takes the whole width: the room its content
 * leaves goes after each of its columns alike, so on a very wide screen the values stay near the title they belong to.
 */
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { cn } from "@m-ai-a/ui/lib/utils";

export interface Column<T> {
  head: string;
  cell: (row: T) => React.ReactNode;
  /** A figure: aligned right. */
  numeric?: boolean;
  /** A value of several parts or lines: on phones it sits under its label, aligned with it, not at the right. */
  stack?: boolean;
  /** The row's menu («⋯»): at the row's end, without a heading in sight. */
  corner?: boolean;
  /**
   * What a closed row says of this column on a phone: its value alone (`true`), with its heading (`"label"`, a figure that
   * means nothing alone), or what the function gives (a shorter form, or a warning only when there is one), the whole
   * value then opening with the others. On the first column, a function: what a closed row adds to the name (its date).
   */
  glance?: boolean | "label" | ((row: T) => React.ReactNode);
}

/** Without a heading in sight, a corner column's cells end where the row does. */
const CORNER = "w-px text-end";
/** Where a value has a line of its own, under its row or on a phone, a long badge wraps instead of leaving its card. */
const WRAPS = "[&_[data-slot=badge]]:shrink [&_[data-slot=badge]]:whitespace-normal";

/**
 * How many columns do not fit beside the name, how wide the name is at least, and in a `fill` table the room to add after
 * each column (px), measured again when the box, the rows, the columns or the fonts loaded change.
 */
function useRoom(rows: readonly unknown[], columns: number, most: number, fill: boolean) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [fonts, setFonts] = React.useState(0);
  const [under, setUnder] = React.useState(0);
  // null: not measured yet, each name is drawn as wide as its words, up to 14rem: the widest of them is the least the
  // column may have, so names wrap at a few words, not at every one, before a column leaves the table.
  const [name, setName] = React.useState<number | null>(null);
  // null: not measured yet, the table is drawn as wide as its content.
  const [spare, setSpare] = React.useState<number | null>(null);
  const [measured, setMeasured] = React.useState({ width, fonts, rows, columns });
  if (measured.width !== width || measured.fonts !== fonts || measured.rows !== rows || measured.columns !== columns) {
    setMeasured({ width, fonts, rows, columns });
    setUnder(0);
    setName(null);
    setSpare(null);
  }
  // The box is as wide as its place on the page whatever it holds (container-type: inline-size), so what is decided here
  // never changes the width it is decided from.
  React.useLayoutEffect(() => {
    if (!box.current || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(([entry]) => entry && setWidth(Math.round(entry.contentRect.width)));
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  React.useEffect(() => {
    const loaded = () => setFonts((n) => n + 1);
    document.fonts?.addEventListener?.("loadingdone", loaded);
    return () => document.fonts?.removeEventListener?.("loadingdone", loaded);
  }, []);
  // Before the page is painted: the name's least width, then one column less at a time until the table fits (at most `most`
  // times), then once its room.
  React.useLayoutEffect(() => {
    const frame = box.current?.querySelector<HTMLElement>("[data-slot=table-container]");
    const table = frame?.querySelector("table");
    if (!frame || !table) return;
    if (name === null) setName(Math.max(0, ...Array.from(table.querySelectorAll<HTMLElement>("[data-slot=row-name]"), (el) => Math.ceil(el.offsetWidth))));
    else if (under < most && frame.scrollWidth > frame.clientWidth + 1) setUnder(under + 1);
    else if (fill && spare === null) setSpare(Math.max(0, Math.floor((frame.clientWidth - table.offsetWidth) / Math.max(1, columns - under - 1))));
  });
  return { box, under, name, spare };
}

export function DataTable<T>({
  label,
  rows,
  rowKey,
  columns,
  fill = false,
}: {
  label: string;
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: readonly Column<T>[];
  /** The first column is a long title: the table takes the whole width instead of its content's. */
  fill?: boolean;
}) {
  const [first, ...rest] = columns;
  const corner = rest.filter((c) => c.corner);
  const facts = rest.filter((c) => !c.corner);
  // The first to leave the table: what is not worth a glance, then the wide ones, each from the last.
  const leaving = [...facts].reverse().sort((a, b) => Number(Boolean(a.glance)) - Number(Boolean(b.glance)) || Number(Boolean(b.stack)) - Number(Boolean(a.stack)));
  const { box, under, name, spare } = useRoom(rows, columns.length, leaving.length, fill);
  if (!first) return null;
  const moved = new Set(leaving.slice(0, under));
  const beside = columns.filter((c) => !moved.has(c));
  const short = (c: Column<T>) => c !== first && !c.stack;
  /** In a `fill` table, the room after a column: its share of what the content leaves. */
  const room = (c: Column<T>) => (spare && c !== beside.at(-1) ? "me-(--spare)" : undefined);
  const sizes = { ...(name ? { "--name": `${name}px` } : null), ...(spare ? { "--spare": `${spare}px` } : null) } as React.CSSProperties;
  /** A cell's content: short ones on one line; the name and `stack` ones wrap at a reading width, or at a few words where
   *  there is less room (narrower than that, a column leaves the table instead). */
  const content = (c: Column<T>, r: T) => {
    if (short(c)) return <div className={cn("whitespace-nowrap", room(c))}>{c.cell(r)}</div>;
    if (c !== first) return <div className={cn("min-w-28 @4xl/rows:min-w-40", fill ? "max-w-xl" : "max-w-96", room(c))}>{c.cell(r)}</div>;
    return (
      <div data-slot="row-name" className={cn(name === null ? "w-max max-w-56" : fill ? "max-w-4xl" : "max-w-96", name && "min-w-(--name)", room(c))}>
        {c.cell(r)}
      </div>
    );
  };
  return (
    <div ref={box} className="@container/rows text-card-foreground tabular-nums">
      <ul className="divide-y rounded-lg border bg-card @lg/rows:hidden" aria-label={label}>
        {rows.map((r) => (
          <PhoneRow key={rowKey(r)} row={r} first={first} facts={facts} corner={corner} />
        ))}
      </ul>
      <div className="hidden @lg/rows:block">
        <div className={cn("rounded-lg border bg-card", !fill && "w-fit max-w-full")}>
          <Table aria-label={label} style={sizes} className={fill && spare !== null ? undefined : "w-auto"}>
            <TableHeader>
              <TableRow>
                {beside.map((c) => (
                  <TableHead key={c.head} className={cn(c.numeric && "text-right", c.corner ? CORNER : short(c) && "w-px")}>
                    <span className={cn(c.corner ? "sr-only" : short(c) && "whitespace-nowrap", room(c))}>{c.head}</span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <React.Fragment key={rowKey(r)}>
                  <TableRow part={moved.size ? "first" : undefined}>
                    {beside.map((c) => (
                      <TableCell key={c.head} className={cn(c.numeric && "text-right", c.corner ? CORNER : short(c) && "w-px")}>
                        {content(c, r)}
                      </TableCell>
                    ))}
                  </TableRow>
                  {moved.size ? (
                    <TableRow part="rest">
                      <TableCell colSpan={beside.length}>
                        {/* Its own words never widen the columns above it (contain). */}
                        <dl className={cn("flex flex-wrap gap-x-5 gap-y-1 [contain:inline-size]", WRAPS)}>
                          {facts.filter((f) => moved.has(f)).map((f) => (
                            <div key={f.head} className="flex min-w-0 gap-1.5">
                              <dt className="shrink-0 text-muted-foreground">{f.head}</dt>
                              <dd className="min-w-0">{f.cell(r)}</dd>
                            </div>
                          ))}
                        </dl>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </React.Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

/** What a closed row says of a column: nothing when it has nothing to say. */
function glanceOf<T>(c: Column<T>, r: T): React.ReactNode {
  if (typeof c.glance === "function") return c.glance(r);
  if (!c.glance) return null;
  return (
    <>
      <span className={c.glance === "label" ? undefined : "sr-only"}>{c.head}: </span>
      {c.cell(r)}
    </>
  );
}

/**
 * A row on a phone. Its head is pressed as a whole: the button at its end, named by the row's name, covers it, with the
 * name's own links and buttons above it. What it opens follows it; closed, a name of several lines shows its first.
 */
function PhoneRow<T>({ row, first, facts, corner }: { row: T; first: Column<T>; facts: Column<T>[]; corner: Column<T>[] }) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const inside = facts.filter((c) => !c.glance || typeof c.glance === "function");
  const folds = facts.length > 1 && inside.length > 0;
  // With nothing to open, a value shows whole; once open, what stood for a value makes room for the value itself.
  const glances = [...facts, first]
    .filter((c) => !open || typeof c.glance !== "function")
    .map((c) => ({ c, node: glanceOf(folds || c === first || typeof c.glance !== "function" ? c : { ...c, glance: true }, row) }))
    .filter(({ node }) => node !== null && node !== undefined && node !== false);
  const shown = folds ? inside : facts.filter((c) => !c.glance);
  const menu = corner.map((c) => (
    <div key={c.head} className="relative z-10 -my-1 shrink-0">
      {c.cell(row)}
    </div>
  ));
  return (
    <li>
      {/* The name and the arrow or the menu on a line, what is said of the row under both, as wide as the row. */}
      <div className={cn("relative isolate flex min-h-11 flex-wrap items-start gap-x-2 gap-y-1 px-4 py-3", folds && "has-[>button:active]:bg-muted/50")}>
        <div
          id={`${id}-name`}
          className={cn(
            "min-w-0 flex-1 break-words",
            folds && "[&_:is(a,button)]:relative [&_:is(a,button)]:z-10",
            folds && !open && "[&>:not(:first-child)]:hidden [&>div:first-child>:not(:first-child)]:hidden",
          )}
        >
          {first.cell(row)}
        </div>
        {folds ? (
          <button
            type="button"
            aria-expanded={open}
            aria-labelledby={`${id}-name`}
            onClick={() => setOpen(!open)}
            className="-my-1.5 -me-2 grid size-9 shrink-0 place-items-center text-muted-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
          >
            <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
        ) : (
          menu
        )}
        {glances.length ? (
          <div className={cn("flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground [&_:is(a,button)]:relative [&_:is(a,button)]:z-10", WRAPS)}>
            {glances.map(({ c, node }) => (
              <div key={c.head} className="min-w-0">
                {node}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {(folds && open) || (!folds && shown.length) ? (
        <div className={cn("px-4 pb-4", folds && "animate-in duration-150 fade-in motion-reduce:animate-none")}>
          <dl className={cn("flex flex-col gap-1.5 text-sm", WRAPS)}>
            {/* Label left, value right; a long value moves under its label instead of squeezing it. */}
            {shown.map((c) => (
              <div key={c.head} className={c.stack ? "flex flex-col gap-1" : "flex flex-wrap justify-between gap-x-4"}>
                <dt className="text-muted-foreground">{c.head}</dt>
                <dd className={c.stack ? undefined : "ms-auto text-right"}>{c.cell(row)}</dd>
              </div>
            ))}
          </dl>
          {folds && menu.length ? <div className="mt-2 flex justify-end">{menu}</div> : null}
        </div>
      ) : null}
    </li>
  );
}

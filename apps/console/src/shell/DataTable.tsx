/**
 * Rows of facts, by the room they have: the width of the table's own box (a container query), not the screen's, so the
 * side menu, a dialog and the text size all count.
 *
 * - From 32rem, a table. One that fits whole, no word broken and no column of one word a line, is drawn as it comes. Else the columns that do not fit
 *   beside the name stand in a line under the row (the ones not marked `glance` first), each value at the same place in
 *   every row, so no table scrolls sideways and no row becomes a tall card on a tablet.
 * - Below, on a phone, a list: each row says its name and the one or two values people look for (`glance`), and a tap
 *   anywhere on that head opens the others under it, as the classic console's lists (static/admin/lib/foldRows.js). A row
 *   whose values all show, or with only one, has nothing to open.
 *
 * Words that explain a value (`under`: why an update failed) are never squeezed in its column: they stand under the row,
 * over its whole width, and on a phone under the value they explain.
 *
 * The first column names the row. A short column (a figure, a date, a badge, the menu) is as wide as its heading or its
 * widest value, each on one line; a column of several parts (`stack`) shares the room with the name, as Linear's,
 * GitHub's and Polaris' tables and the classic console's `fit` tables. A table is as wide as its content, with the page's
 * room after it, so a short name stays near its values on a wide screen: the name and the `stack` columns wrap from
 * 24rem. On a page whose other parts are as wide as it, the table is too (`fill`, every page of the console): the room its
 * content leaves goes after each of its columns alike, but no more than FAR: on a very wide screen a table of a few short
 * columns ends earlier, so its values stay near the name they belong to.
 */
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { cn } from "@m-ai-a/ui/lib/utils";
import { AroundEnd } from "./AroundEnd";

export interface Column<T> {
  head: string;
  cell: (row: T) => React.ReactNode;
  /** A figure: aligned right. */
  numeric?: boolean;
  /** A value of several parts or lines: it wraps, and shares the table's room with the name. */
  stack?: boolean;
  /** A value of any number of parts (what needs a look): under its row it has a line of its own, as wide as the row. */
  line?: boolean;
  /** Not opened on phones, where opening the row's subject says it: a closed row says at most its `glance`. */
  wide?: boolean;
  /** Words about the value, for the rows that have some: under the row, as wide as it, not in the column. */
  under?: (row: T) => React.ReactNode;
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
/**
 * Where a value has a line of its own, under its row or on a phone, a long badge wraps instead of leaving its card: a
 * rounded box then, whose corners leave its words whole.
 */
const WRAPS = "[&_[data-slot=badge]]:shrink [&_[data-slot=badge]]:rounded-lg [&_[data-slot=badge]]:whitespace-normal";
/** Under a row, a value of several parts (words, a button) that has a line of its own keeps what follows at a distance. */
const AIR = "not-last:has-[dd>*>:nth-child(2)]:mb-1.5";

/** By its label, a figure of two lines starts at the left as every other value, not at the right. */
const START = "[&>.items-end]:items-start";
/** While a part is measured, no word of it is broken. */
const WORDS = "**:[overflow-wrap:normal]!";
/** What of a table's cells may wrap: the names, and the `stack` columns. */
const PARTS = "[data-slot=row-name],[data-slot=row-part]";
/** What a value under a row needs with its label, 14rem, and the room that keeps it clear of the next one. */
const PLACE = 14;
const APART = 1.25;
/** How much narrower than that a place may be, or the one after it, to stand under a column rather than just beside it. */
const GIVES = 2;
/** The most room after a column of a `fill` table, in rem: the eye still goes from a name to its value along the row. */
const FAR = 27;
/** Where the table's columns start (px, from the first one's words), where the row's content ends, and a rem. */
interface Starts {
  at: number[];
  end: number;
  rem: number;
}

/**
 * The widths of the places in a line under a row, all but the last (px): as many as fit, `most` at most, sharing the row
 * alike, each moved to where a column of the table starts when one is near. So a value under a row stands under the
 * column above it, not a few pixels beside.
 */
export function places({ at, end, rem }: Starts, most: number): number[] {
  const least = (PLACE + APART) * rem;
  const until = end + APART * rem;
  const count = Math.max(1, Math.min(most, Math.floor(until / least)));
  const edges = [0];
  for (let i = 1; i < count; i++) {
    const before = edges[i - 1]!;
    const even = Math.max((until * i) / count, before + least);
    const near = at.filter((x) => Math.abs(x - even) <= least / 2 && x >= before + least - GIVES * rem && x <= until - least * (count - i) + GIVES * rem);
    edges.push(near.reduce((best, x) => (Math.abs(x - even) < Math.abs(best - even) ? x : best), near[0] ?? even));
  }
  return edges.slice(1).map((x, i) => x - edges[i]!);
}

/** Read in the table as it is drawn, also while the window it is in grows to its size (a scale). */
function startsOf(table: HTMLTableElement): Starts {
  const box = table.getBoundingClientRect();
  const drawn = table.offsetWidth && box.width ? box.width / table.offsetWidth : 1;
  const scale = Math.abs(drawn - 1) < 0.005 ? 1 : drawn;
  const px = (x: number) => Math.round((x / scale) * 100) / 100;
  const heads = Array.from(table.querySelectorAll<HTMLElement>("[data-slot=head-start]"), (el) => el.getBoundingClientRect().left);
  const first = heads[0] ?? box.left;
  return { at: heads.map((x) => px(x - first)), end: px(box.right - first - (first - box.left)), rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 };
}

/** The room a `fill` table's content leaves, shared among the columns that have another after them. */
export function share(left: number, columns: number) {
  const most = FAR * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  const each = Math.max(0, Math.floor(left / Math.max(1, columns)));
  return { px: Math.min(each, most), all: each <= most };
}

/** The widest name, up to 14rem, and what each part (the names' first) needs so that no word of it breaks. */
interface Least {
  name: number;
  words: number[];
}

/**
 * How many columns do not fit beside the name, how wide the name is at least (once the table does not fit as it comes),
 * in a `fill` table the room to add after each column (px), and where the columns start, measured again when the box, the
 * rows, the columns or the fonts loaded change.
 */
function useRoom(rows: readonly unknown[], keys: string, columns: number, most: number, fill: boolean) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [fonts, setFonts] = React.useState(0);
  const [under, setUnder] = React.useState(0);
  // null: not measured yet, each part is drawn at its own least width.
  const [least, setLeast] = React.useState<Least | null>(null);
  // Whether the least widths hold: only once the table, drawn as it comes, breaks a word or passes its box. Then names wrap
  // at a few words, not at every one, before a column leaves the table.
  const [tight, setTight] = React.useState(fill);
  // null: not measured yet, the table is drawn as wide as its content. `all`: with it the table is as wide as its place.
  const [spare, setSpare] = React.useState<{ px: number; all: boolean } | null>(null);
  const [starts, setStarts] = React.useState<Starts | null>(null);
  const [measured, setMeasured] = React.useState({ width, fonts, rows, keys, columns });
  if (measured.width !== width || measured.fonts !== fonts || measured.rows !== rows || measured.columns !== columns) {
    setMeasured({ width, fonts, rows, keys, columns });
    setLeast(null);
    setSpare(null);
    // The same rows read again (a sync under way): the columns under them stay there, so what is open or has the focus in
    // one is not drawn anew.
    if (measured.width !== width || measured.fonts !== fonts || measured.keys !== keys || measured.columns !== columns) {
      setUnder(0);
      setTight(fill);
    }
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
  // Before the page is painted: the least widths, then whether the table fits as it comes; if not, one column less at a time
  // until it does (at most `most` times), then once its room, then where its columns start, for what stands under them.
  React.useLayoutEffect(() => {
    const frame = box.current?.querySelector<HTMLElement>("[data-slot=table-container]");
    const table = frame?.querySelector("table");
    if (!frame || !table) return;
    const past = frame.scrollWidth > frame.clientWidth + 1;
    if (least === null) {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const parts = Array.from(table.querySelectorAll<HTMLElement>(PARTS));
      const across = Math.max(1, table.querySelector("tbody tr")?.querySelectorAll(PARTS).length ?? 1);
      const widest = (all: number[]) => all.reduce<number[]>((most, width, i) => ((most[i % across] = Math.max(most[i % across] ?? 0, width)), most), []);
      const whole = widest(parts.map((el) => el.offsetWidth));
      for (const el of parts) el.style.width = "min-content";
      const longest = widest(parts.map((el) => el.offsetWidth));
      for (const el of parts) el.style.width = "";
      // A few words a line too, where there are as many: 10rem for a name, 7rem for the others.
      setLeast({ name: Math.ceil(whole[0] ?? 0), words: longest.map((word, i) => Math.max(word, Math.min(whole[i] ?? 0, (i ? 7 : 10) * rem))) });
    } else if (!tight) {
      const widths = Array.from(table.querySelector("tbody tr")?.querySelectorAll<HTMLElement>(PARTS) ?? [], (el) => el.offsetWidth);
      if (past || widths.some((width, i) => width + 1 < (least.words[i] ?? 0))) setTight(true);
    } else if (under < most && past) setUnder(under + 1);
    else if (fill && spare === null) setSpare(share(frame.clientWidth - table.offsetWidth, columns - under - 1));
    else if (under) {
      const seen = startsOf(table);
      if (JSON.stringify(seen) !== JSON.stringify(starts)) setStarts(seen);
    }
  });
  return { box, under, measured: least !== null, name: tight ? (least?.name ?? null) : null, spare, starts };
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
  /** The table takes the whole width of its place, as the page's other parts, instead of its content's. */
  fill?: boolean;
}) {
  const [first, ...rest] = columns;
  const corner = rest.filter((c) => c.corner);
  const facts = rest.filter((c) => !c.corner);
  // The first to leave the table: what is not worth a glance, then the wide ones, each from the last.
  const leaving = [...facts].reverse().sort((a, b) => Number(Boolean(a.glance || a.wide)) - Number(Boolean(b.glance || b.wide)) || Number(Boolean(b.stack)) - Number(Boolean(a.stack)));
  const { box, under, measured, name, spare, starts } = useRoom(rows, rows.map(rowKey).join("\n"), columns.length, leaving.length, fill);
  if (!first) return null;
  const moved = new Set(leaving.slice(0, under));
  const beside = columns.filter((c) => !moved.has(c));
  const below = placed(facts.filter((c) => moved.has(c)), starts);
  const short = (c: Column<T>) => c !== first && !c.stack;
  /** In a `fill` table, the room after a column: its share of what the content leaves. */
  const room = (c: Column<T>) => (spare?.px && c !== beside.at(-1) ? "me-(--spare)" : undefined);
  const wide = fill && (spare?.all ?? true);
  const sizes = { ...(name ? { "--name": `${name}px` } : null), ...(spare?.px ? { "--spare": `${spare.px}px` } : null), "--places": below.columns } as React.CSSProperties;
  /** A cell's content: short ones on one line; the name and `stack` ones wrap at a reading width; where that leaves
   *  a `stack` one less than 10rem, a column leaves the table instead. */
  const content = (c: Column<T>, r: T) => {
    if (short(c)) return <div className={cn("whitespace-nowrap", room(c))}>{c.cell(r)}</div>;
    if (c !== first)
      return (
        <div data-slot="row-part" className={cn(!measured ? cn(WORDS, "w-max max-w-40") : fill ? "max-w-xl" : "max-w-96", name && "min-w-40", room(c))}>
          {c.cell(r)}
        </div>
      );
    return (
      <div data-slot="row-name" className={cn(!measured ? cn(WORDS, "w-max max-w-56") : fill ? "max-w-4xl" : "max-w-96", name && "min-w-(--name)", room(c))}>
        {c.cell(r)}
      </div>
    );
  };
  return (
    <div ref={box} className="@container/rows text-card-foreground tabular-nums">
      <ul className="divide-y rounded-lg border bg-card @lg/rows:hidden" aria-label={label}>
        {rows.map((r) => (
          <PhoneRow key={rowKey(r)} row={r} first={first} facts={facts.filter((c) => !c.wide || c.glance)} corner={corner} />
        ))}
      </ul>
      <div className="hidden @lg/rows:block">
        <div className={cn("rounded-lg border bg-card", !wide && "w-fit max-w-full")}>
          <Table aria-label={label} style={sizes} className={wide && spare ? undefined : "w-auto"}>
            <TableHeader>
              <TableRow>
                {beside.map((c) => (
                  <TableHead key={c.head} className={cn(c.numeric && "text-right", c.corner ? CORNER : short(c) && "w-px")}>
                    <span data-slot={c.numeric || c.corner ? undefined : "head-start"} className={cn(c.corner ? "sr-only" : short(c) && "whitespace-nowrap", room(c))}>
                      {c.head}
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const words = beside.map((c) => c.under?.(r)).filter(Boolean);
                return (
                  <React.Fragment key={rowKey(r)}>
                    <TableRow part={moved.size || words.length ? "first" : undefined}>
                      {beside.map((c) => (
                        <TableCell key={c.head} className={cn(c.numeric && "text-right", c.corner ? CORNER : short(c) && "w-px")}>
                          {content(c, r)}
                        </TableCell>
                      ))}
                    </TableRow>
                    {moved.size || words.length ? (
                      <TableRow part="rest">
                        <TableCell colSpan={beside.length}>
                          {words.length ? (
                            <div data-slot="row-words" className="mb-2 flex max-w-4xl flex-col gap-1.5 [contain:inline-size] last:mb-0">
                              {words.map((said, i) => (
                                <React.Fragment key={i}>{said}</React.Fragment>
                              ))}
                            </div>
                          ) : null}
                          {/* Its own words never widen the columns above it (contain); every row has the same places, under
                              the table's own columns where one is near. What stands on a line shares all of it, so no
                              value wraps beside room left empty. */}
                          {moved.size ? (
                            <dl className={cn("grid grid-cols-(--places) gap-y-1 [contain:inline-size]", WRAPS)}>
                              {below.facts.map(({ fact: f, last, place }) => (
                                <div key={f.head} style={{ "--place": place } as React.CSSProperties} className={cn("col-(--place) flex min-w-0 gap-1.5", f.line && AIR, !last && "pe-5")}>
                                  <dt className="shrink-0 text-muted-foreground">{f.head}</dt>
                                  <dd className={cn("min-w-0", START)}>{withWords(f, r)}</dd>
                                </div>
                              ))}
                            </dl>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

/** The values that moved under a row, each with its place: the last of a line, and one with a line of its own, to the row's end. */
function placed<T>(facts: Column<T>[], starts: Starts | null) {
  // The most that stand one after the other, between those with a line of their own.
  const most = Math.max(1, ...facts.reduce<number[]>((runs, f) => (f.line ? [...runs, 0] : [...runs.slice(0, -1), runs.at(-1)! + 1]), [0]));
  const widths = starts ? places(starts, most) : [];
  const count = widths.length + 1;
  let at = 0;
  return {
    columns: [...widths.map((width) => `${width}px`), "minmax(0,1fr)"].join(" "),
    facts: facts.map((fact, i) => {
      if (fact.line) at = 0;
      const next = facts[i + 1];
      const column = at + 1;
      at = fact.line ? 0 : column % count;
      const last = fact.line || column === count || !next || next.line;
      return { fact, last, place: fact.line ? "1 / -1" : last ? `${column} / -1` : `${column}` };
    }),
  };
}

/** On a phone, where a row has nothing to open: what the name's button does, the whole row does; its other links stay above. */
export const WHOLE_ROW = "@max-lg/rows:static @max-lg/rows:[--touch-reach:--spacing(0)] @max-lg/rows:after:absolute @max-lg/rows:after:inset-0 @max-lg/rows:after:rounded-lg";

/** A value where it has a line of its own (under its row, on a phone), followed by the words about it. */
function withWords<T>(c: Column<T>, r: T): React.ReactNode {
  const words = c.under?.(r);
  if (!words) return c.cell(r);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      {c.cell(r)}
      {words}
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
  const inside = facts.filter((c) => !c.wide && (!c.glance || typeof c.glance === "function"));
  const folds = facts.length > 1 && inside.length > 0;
  // With nothing to open, a value shows whole; once open, what stood for a value makes room for the value itself.
  const glances = [...facts, first]
    .filter((c) => !open || c.wide || typeof c.glance !== "function")
    .map((c) => ({ c, node: glanceOf(folds || c === first || c.wide || typeof c.glance !== "function" ? c : { ...c, glance: true }, row) }))
    .filter(({ node }) => node !== null && node !== undefined && node !== false);
  const shown = folds ? inside : facts.filter((c) => !c.glance);
  // Where the whole row is pressed (WHOLE_ROW), a finger just beside the menu still means the menu.
  const menu = corner.map((c) => (
    <div key={c.head} className="relative z-10 -my-1 shrink-0 [--touch-reach:--spacing(-1)]">
      {c.cell(row)}
    </div>
  ));
  const said = (className: string) => (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground [&_:is(a,button)]:relative [&_:is(a,button)]:z-10", WRAPS, className)}>
      {glances.map(({ c, node }) => (
        <div key={c.head} className="min-w-0">
          {node}
        </div>
      ))}
    </div>
  );
  return (
    <li>
      {/* The name and the arrow on a line, what is said of the row under both, as wide as the row. A menu stands beside
          both (AroundEnd.tsx). */}
      {!folds && menu.length && glances.length ? (
        <AroundEnd className="relative isolate px-4 py-3" end={menu}>
          <div id={`${id}-name`} className="break-words">
            {first.cell(row)}
          </div>
          {said("mt-1 w-max max-w-full")}
        </AroundEnd>
      ) : (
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
          {glances.length ? said("min-w-0 basis-full") : null}
        </div>
      )}
      {(folds && open) || (!folds && shown.length) ? (
        <div className={cn("px-4 pb-4", folds && "animate-in duration-150 fade-in motion-reduce:animate-none")}>
          <dl className={cn("flex flex-col gap-1.5 text-sm", WRAPS)}>
            {/* Each value under its label, whatever it is, as the classic console's rows: one left edge. */}
            {shown.map((c) => (
              <div key={c.head} className="flex flex-col gap-0.5">
                <dt className="text-muted-foreground">{c.head}</dt>
                <dd className={cn("min-w-0", START)}>{withWords(c, row)}</dd>
              </div>
            ))}
          </dl>
          {folds && menu.length ? <div className="mt-2 flex justify-end">{menu}</div> : null}
        </div>
      ) : null}
    </li>
  );
}

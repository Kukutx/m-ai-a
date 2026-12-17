/**
 * Rows of facts: a table where there is room for one, one block per row where there is not, where a wide table would
 * scroll sideways. The room is the table's own width (a container query), not the screen's: the side menu, a dialog
 * and the text size all count. The first column names the row.
 */
import * as React from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";

export interface Column<T> {
  head: string;
  cell: (row: T) => React.ReactNode;
  /** A figure: aligned right. */
  numeric?: boolean;
  /** A value of several parts or lines: on phones it sits under its label, aligned with it, not at the right. */
  stack?: boolean;
  /** The row's menu: on phones at the top right of its block, beside the first column, without its label. */
  corner?: boolean;
}

export function DataTable<T>({ label, rows, rowKey, columns }: { label: string; rows: readonly T[]; rowKey: (row: T) => string; columns: readonly Column<T>[] }) {
  const [first, ...rest] = columns;
  if (!first) return null;
  const corner = rest.filter((c) => c.corner);
  const facts = rest.filter((c) => !c.corner);
  return (
    <div className="@container/rows rounded-lg border bg-card text-card-foreground tabular-nums">
      <ul className="divide-y @3xl/rows:hidden" aria-label={label}>
        {rows.map((r) => (
          <li key={rowKey(r)} className="p-4">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 break-words">{first.cell(r)}</div>
              {corner.map((c) => (
                <div key={c.head} className="-my-1 shrink-0">
                  {c.cell(r)}
                </div>
              ))}
            </div>
            <dl className="mt-2 flex flex-col gap-1.5 text-sm">
              {/* Label left, value right; a long value moves under its label instead of squeezing it. */}
              {facts.map((c) =>
                c.stack ? (
                  <div key={c.head} className="flex flex-col gap-1">
                    <dt className="text-muted-foreground">{c.head}</dt>
                    <dd>{c.cell(r)}</dd>
                  </div>
                ) : (
                  <div key={c.head} className="flex flex-wrap justify-between gap-x-4">
                    <dt className="text-muted-foreground">{c.head}</dt>
                    <dd className="ms-auto text-right">{c.cell(r)}</dd>
                  </div>
                ),
              )}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden @3xl/rows:block">
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.head} className={c.numeric ? "text-right" : undefined}>
                  {c.head}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={rowKey(r)}>
                {columns.map((c) => (
                  <TableCell key={c.head} className={c.numeric ? "text-right" : undefined}>
                    {c.cell(r)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

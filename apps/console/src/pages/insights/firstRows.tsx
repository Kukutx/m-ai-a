/**
 * A long list of Insights shows its first rows and offers the rest one click away, so the lists below it stay in reach
 * (a phone reads one topic per screen). The same button shows fewer again; it stays where it is, with the focus.
 */
import * as React from "react";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";

/** How many rows a list shows before "Show all". */
export const FIRST_ROWS = 5;

export interface FirstRows<T> {
  /** The id of the element that holds the rows, for the button's aria-controls. */
  id: string;
  /** The rows in sight. */
  rows: readonly T[];
  more: boolean;
  all: boolean;
  toggle: () => void;
}

export function useFirstRows<T>(rows: readonly T[]): FirstRows<T> {
  const id = React.useId();
  const [all, setAll] = React.useState(false);
  return { id, rows: all ? rows : rows.slice(0, FIRST_ROWS), more: rows.length > FIRST_ROWS, all, toggle: () => setAll((was) => !was) };
}

/** "Show all (21)" under a long list, "Show fewer" once it is open; nothing under a short one. */
export function ShowAll({ list, label }: { list: FirstRows<unknown>; label: string }) {
  const { t } = useI18n();
  if (!list.more) return null;
  return (
    <Button type="button" variant="link" size="inline" aria-expanded={list.all} aria-controls={list.id} onClick={list.toggle}>
      {list.all ? t("Show fewer") : label}
    </Button>
  );
}

/**
 * Quality tests (views/evals.js): the test sets, and one set at its own address (`?open=<id>`), so a set can be
 * bookmarked, shared and left with Back. What was done is read out once, in one place that stays when the view
 * changes (a deleted set is said on the list it leaves).
 */
import * as React from "react";
import { useOpenSet } from "./address";
import { useAnnouncer } from "./parts";
import { SetList } from "./SetList";
import { SetView } from "./SetView";

export function EvalsPage() {
  const open = useOpenSet();
  const { say, line } = useAnnouncer();
  // Between the list and a set the address changes but not the page: the focus goes to the new title, as a page
  // change does (PageHeading), and the view starts at its top.
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [open]);
  return (
    <>
      {open ? <SetView key={open} id={open} say={say} /> : <SetList />}
      <div className="sr-only">{line}</div>
    </>
  );
}

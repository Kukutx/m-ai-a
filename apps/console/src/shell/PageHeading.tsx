/**
 * A page's title, the line above it that says where the page is (its group in the menu, or the console), and one
 * line about it; the title takes focus when the page opens (design §6.3).
 */
import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import { useI18n } from "@m-ai-a/ui/i18n";
import { brandName } from "../brand";
import { covered } from "../session/covered";
import { useSessionIfAny } from "../session/session";
import { currentPageId, findPage } from "./nav";

/** A page has been shown since the console loaded: the next one came by a navigation. */
let shown = false;

export function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  const { t } = useI18n();
  const ref = React.useRef<HTMLHeadingElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const group = findPage(currentPageId(pathname))?.group?.label;
  // The tab names the page and whose console it is, as the classic console's does («Overview · Comune di Esempio»).
  const session = useSessionIfAny();
  const mark = session?.state.status === "signed-in" ? brandName(session.state.me.brand) : null;
  const under = covered(session?.state);
  React.useEffect(() => {
    if (!under) document.title = mark ? `${title} · ${mark}` : title;
  }, [title, mark, under]);
  React.useEffect(() => {
    // Focus moves to the new page's title after a navigation, not on first load; also when the link that led here was
    // on the page before, which is gone with it (the focus would be left nowhere).
    if (shown) ref.current?.focus({ preventScroll: true });
    shown = true;
  }, [pathname]);
  return (
    // The actions sit beside the title while the title keeps at least 20rem; with less room they go under it, as on a
    // phone. The page's own width decides, not the screen's, so the room the side menu takes counts.
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 grow basis-80 flex-col gap-1">
        <p className="text-2xs font-semibold tracking-label text-primary uppercase">{group ? t(group) : t("Admin console")}</p>
        <h1 ref={ref} tabIndex={-1} className="font-heading text-2xl font-bold text-heading outline-none">
          {title}
        </h1>
        {description ? <p className="mt-1 max-w-prose text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex max-w-full shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

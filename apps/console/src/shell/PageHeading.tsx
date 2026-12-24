/**
 * A page's title, with its period and its actions at the end of the same row, and one line about it; the title takes
 * focus when the page opens (design §6.3). Where the page is (its group in the menu, or the console) is said to screen
 * readers: the menu shows it.
 */
import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import { Button } from "@m-ai-a/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@m-ai-a/ui/components/tooltip";
import { useI18n } from "@m-ai-a/ui/i18n";
import type { LucideIcon } from "lucide-react";
import { brandName } from "../brand";
import { covered } from "../session/covered";
import { useSessionIfAny } from "../session/session";
import { currentPageId, findPage } from "./nav";

/** An action beside a page's title that is not its main one: with its words, and on a phone an icon with them as its tip
 * (with a large text its words again: it has a row of its own). */
export function HeadingAction({ icon: Icon, name, ...props }: { icon: LucideIcon; name: string } & Omit<React.ComponentProps<typeof Button>, "name" | "children" | "variant" | "className">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="outline" aria-label={name} className="icon-by-title:size-8.5 icon-by-title:pointer-coarse:size-(--target-touch)" {...props}>
          <Icon aria-hidden="true" />
          <span className="icon-by-title:hidden">{name}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent className="not-icon-by-title:hidden">{name}</TooltipContent>
    </Tooltip>
  );
}

/** A page has been shown since the console loaded: the next one came by a navigation. */
let shown = false;

/** `period`: the period the page is of (PeriodRow), at the end of the title's row; on a phone on a row of its own.
 * `aside`: actions that are not the page's main one (HeadingAction): on a phone icons beside the title (with a large
 * text, where the title needs the whole width, with their words on a row under it), wider before `actions`. */
export function PageHeading({ title, description, period, actions, aside }: { title: string; description?: React.ReactNode; period?: React.ReactNode; actions?: React.ReactNode; aside?: React.ReactNode }) {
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
  // The title keeps clear of the icon beside it, when there is one (an action may draw nothing).
  const room = "icon-by-title:group-has-[[data-aside]:not(:empty)]/heading:pe-14";
  return (
    // The actions sit beside the title while the title keeps at least 20rem; with less room they go under it, as on a
    // phone. The page's own width decides, not the screen's, so the room the side menu takes counts.
    <div className="group/heading relative mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 grow basis-80 flex-col">
        <p className="sr-only">{group ? t(group) : t("Admin console")}</p>
        <h1 ref={ref} tabIndex={-1} className={`font-heading text-2xl font-bold text-heading outline-none ${room}`}>
          {title}
        </h1>
        {/* On a phone the content comes first: the line is for who listens. */}
        {description ? <p className="max-w-prose text-sm text-muted-foreground max-sm:sr-only">{description}</p> : null}
      </div>
      {period || actions || aside ? (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 max-sm:contents">
          {period ? <div className="max-sm:order-last max-sm:basis-full">{period}</div> : null}
          {aside ? <div data-aside="" className="flex flex-wrap gap-2 empty:hidden icon-by-title:absolute icon-by-title:end-0 icon-by-title:top-0">{aside}</div> : null}
          {actions ? <div className="flex max-w-full flex-wrap items-center gap-2 empty:hidden">{actions}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A platform page's title, as PageHeading draws an organisation's: the line above it (its group in the platform
 * menu, or a way back), the title, one line about it and its actions; the title takes focus when the page opens, not when
 * one of its tabs does.
 */
import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import { useI18n } from "@m-ai-a/ui/i18n";
import { covered } from "../session/covered";
import { useSessionIfAny } from "../session/session";
import { platformPageOf } from "../shell/nav";

let shown = false;

export function PlatformHeading({
  title,
  description,
  more,
  actions,
  phoneActions = true,
  above,
  meta,
}: {
  title: string;
  description?: string;
  /** The rest of the description, left out where the menu is a drawer: a narrow screen starts with the page's content. */
  more?: string;
  actions?: React.ReactNode;
  /** `false`: on a phone the page offers the actions itself, elsewhere, and none take a row under the title. */
  phoneActions?: boolean;
  /** In place of the group's name: a way back (the customers' list above a customer). */
  above?: React.ReactNode;
  /** Under the title: badges and facts about what the page shows. */
  meta?: React.ReactNode;
}) {
  const { t } = useI18n();
  const ref = React.useRef<HTMLHeadingElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const group = platformPageOf(pathname)?.group.label;
  const under = covered(useSessionIfAny()?.state);
  React.useEffect(() => {
    if (!under) document.title = `${title} · ${t("Provider console")}`;
  }, [title, t, under]);
  React.useEffect(() => {
    // A tab has its own address: whoever chose it stays on it, or the next arrow key would do nothing.
    if (shown && !document.activeElement?.matches('[role="tab"]')) ref.current?.focus({ preventScroll: true });
    shown = true;
  }, [pathname]);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 grow basis-80 flex-col gap-1">
        {/* A page outside the menu's groups is the console's: where the menu is a drawer, the bar above already says so. */}
        {above ?? <p className={`text-2xs font-semibold tracking-label text-primary uppercase ${group ? "" : "hidden side-menu:block"}`}>{group ? t(group) : t("Provider console")}</p>}
        <h1 ref={ref} tabIndex={-1} className="font-heading text-2xl font-bold wrap-anywhere text-heading outline-none">
          {title}
        </h1>
        {meta ? <div className="mt-1 flex flex-wrap items-center gap-2">{meta}</div> : null}
        {description ? (
          <p className="mt-1 max-w-prose text-muted-foreground">
            {description}
            {more ? <span className="hidden side-menu:inline"> {more}</span> : null}
          </p>
        ) : null}
      </div>
      {actions ? <div className={`${phoneActions ? "flex" : "hidden sm:flex"} max-w-full shrink-0 flex-wrap gap-2`}>{actions}</div> : null}
    </div>
  );
}

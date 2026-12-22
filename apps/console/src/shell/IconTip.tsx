/**
 * A row's secondary action drawn as an icon: its name shows on hover and on keyboard focus (a tooltip), screen readers
 * read it from the button's own name (aria-label), and on a touch screen it answers a finger (--target-touch, 44 px at
 * 100 % text) while it looks as big as the row's other buttons. The row's main action and anything that deletes keep
 * their word (GitHub's and Material's icon buttons).
 */
import * as React from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@m-ai-a/ui/components/tooltip";

/**
 * On a touch screen the button's hit area (the kit's `touch-target`, 2 px round it) reaches --target-touch, centred on
 * the button; its look stays the same. That area reaches 6 px past a 32 px icon's edge and 8 px past a 28 px one (more
 * at a larger text), while the button before it reaches 2 px and rows leave gap-1 or gap-2 between them: 6 px more room
 * before the icon on a touch screen, so the two areas stay at least 2 px apart and a finger near one never gets the
 * other (e2e touch check).
 */
export const TOUCH_ICON = "pointer-coarse:ms-1.5 pointer-coarse:after:inset-[calc((100%_-_var(--target-touch))/2)]";

/**
 * A row's Delete, which keeps its word at every size: the outline button in the danger colour (GitHub's danger button),
 * so it is not taken for the row's main action.
 */
export const DELETE_WORD = "border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive";

/** Below Tailwind's `sm` (40rem, so a larger text counts too): a phone, or a window as narrow. */
const NARROW = "(width < 40rem)";

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(NARROW);
  mql.addEventListener("change", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    mql.removeEventListener("change", onChange);
    window.removeEventListener("resize", onChange);
  };
}

/** Whether the screen is narrow, where a row's secondary actions show as icons. */
export function useNarrow(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches,
    () => false,
  );
}

/** `children`: the icon button (or a trigger wrapping it), named with aria-label; `name`: the words shown beside it. */
export function IconTip({ name, children }: { name: string; children: React.ReactElement }) {
  // Its own provider: a page draws the same in the console and in a test that mounts it alone.
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

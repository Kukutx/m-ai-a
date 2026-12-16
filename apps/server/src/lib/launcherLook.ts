import type { PublicWidgetConfig } from "@m-ai-a/protocol";

type Theme = PublicWidgetConfig["theme"];

/** The button settings that a separate file of the widget draws (`launcher-look.ts`). */
const KEYS = [
  "launcherStyle",
  "launcherLabelMode",
  "launcherSize",
  "teaserMode",
  "teaserOnHover",
  "teaserPlacement",
  "teaserClosable",
  "iconUrlAnimated",
] as const;

/** The texts of a language besides the main one, as far as the button and its hint use them. */
type Version = { launcherLabel?: string | null; teaser?: string | null };

const some = (s: string | null | undefined) => !!s?.trim();

/**
 * The button settings as visitors get them. A value that changes nothing is left out of the public theme,
 * so a widget saved with it serves the config it served before: the size 56, the hint once, a moving image without a
 * still one (or none); the round style without a button text in any language, and the pill with one in every
 * language (each is what the button is anyway); `launcherLabelMode: "always"` or on a round button; the hint on hover
 * without a hint (no hint message in any language and no rotating question), or off (`false`) on a button that is not
 * a picture (`avatar`, `avatar-capsule`: absent, those show it on hover since 1.0.52, so off stays there whatever the
 * hint, as a page may bring one with data-teaser; the others do not), the rotating hint without a suggested question to
 * show (`asks`), `teaserPlacement` at its default or without a hint, and `teaserClosable` at its default or with nothing
 * to close (no hint, no text always shown beside a picture). While the widget is paused (`pause`) no hint shows, so the
 * hint's settings change nothing, but the text beside a picture keeps `teaserClosable`; hidden, no button shows either,
 * so none does. `look` is set when one is left: the loader then fetches the file that draws them, and reads nothing
 * else to decide.
 */
export function launcherLookOf(
  theme: Theme,
  texts: Record<string, Version> = {},
  asks = true,
  pause: "notice" | "hide" | null = null,
): { theme: Theme; look: boolean } {
  const t: Theme = { ...theme };
  const versions = Object.values(texts);
  // A version without its own text shows the main one.
  const labels = [theme.launcherLabel, ...versions.map((v) => (v.launcherLabel === undefined ? theme.launcherLabel : v.launcherLabel))];
  // The text beside a picture, always shown, has a close button of its own, which teaserClosable turns off too; it
  // shows while paused with a notice as well.
  const textX = t.launcherStyle === "avatar-capsule" && t.launcherLabelMode !== "hover" && labels.some(some);
  if (pause) {
    delete t.teaserMode;
    delete t.teaserOnHover;
    delete t.teaserPlacement;
    if (!textX) delete t.teaserClosable;
  }
  if (pause == "hide") for (const k of KEYS) delete t[k];
  const greets = [theme.teaser, ...versions.map((v) => v.teaser)].some(some);
  const rotates = t.teaserMode === "rotate" && asks;
  const hasHint = greets || rotates;
  if (t.launcherSize === 56) delete t.launcherSize;
  if (t.teaserMode === "once" || !rotates) delete t.teaserMode;
  const picture = t.launcherStyle === "avatar" || t.launcherStyle === "avatar-capsule";
  // Off on a picture, where absent shows it, stays off whatever the hint: the page may bring one (data-teaser).
  if (!(t.teaserOnHover === false && picture) && (!hasHint || t.teaserOnHover !== true)) delete t.teaserOnHover;
  if (t.teaserPlacement !== "beside" || !hasHint) delete t.teaserPlacement;
  if (t.teaserClosable !== false || !(hasHint || textX)) delete t.teaserClosable;
  if (!t.iconUrlAnimated || !t.iconUrl) delete t.iconUrlAnimated;
  const pillOrCapsule = t.launcherStyle === "pill" || t.launcherStyle === "avatar-capsule" || (!t.launcherStyle && labels.some(some));
  if (t.launcherLabelMode !== "hover" || !pillOrCapsule) delete t.launcherLabelMode;
  if ((t.launcherStyle === "icon" && !labels.some(some)) || (t.launcherStyle === "pill" && labels.every(some))) delete t.launcherStyle;
  // A button with text and a hint: the hint takes the text's place (the separate file), never a second prompt above it.
  return { theme: t, look: KEYS.some((k) => k in t) || (!pause && pillOrCapsule && hasHint) };
}

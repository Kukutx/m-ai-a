import type { MascotPictures, PublicWidgetConfig } from "@m-ai-a/protocol";
import type { Config } from "../config.js";

type Theme = PublicWidgetConfig["theme"];
type MascotConfig = Pick<
  Config,
  "PUBLIC_BASE_URL" | "WIDGET_MASCOT_BUTTON" | "WIDGET_MASCOT_BUTTON_MOVING" | "WIDGET_MASCOT_HEADER" | "WIDGET_MASCOT_MESSAGE" | "WIDGET_MASCOT_WELCOME"
>;

/**
 * The installation's mascot pictures (WIDGET_MASCOT_*, 1.0.55) as absolute addresses: one on this server (`/…`) on
 * PUBLIC_BASE_URL's host, as visitors' browsers reach it from any site; null where unset.
 */
export function mascotPictures(cfg: MascotConfig): MascotPictures {
  const address = (v: string | undefined) => (v ? new URL(v, cfg.PUBLIC_BASE_URL).href : null);
  return {
    button: address(cfg.WIDGET_MASCOT_BUTTON),
    buttonMoving: address(cfg.WIDGET_MASCOT_BUTTON_MOVING),
    header: address(cfg.WIDGET_MASCOT_HEADER),
    message: address(cfg.WIDGET_MASCOT_MESSAGE),
    welcome: address(cfg.WIDGET_MASCOT_WELCOME),
  };
}

const own = (v: string | null | undefined) => !!v?.trim();
const PICTURE_STYLES: readonly (string | undefined)[] = ["avatar", "avatar-capsule"];

/**
 * The mascot design's parts for visitors (1.0.55), from the public theme (`brand` already the organization's logo in
 * `iconUrl`). Each picture is the widget's own, else the installation's (`pictures`): the button's still picture with
 * its moving version (the mascot's moving one only with the mascot's still one), the header's mark, the mark beside
 * the answers, the character above the greeting. With a picture on the button, the button is that picture with its
 * text beside it (`avatar-capsule`) and 64px, where the widget chose no style or size; with a character for the
 * greeting, the chat starts on the welcome page where the widget did not choose a start (`savedStart`, the saved
 * `welcomeStyle`, absent on widgets saved before 1.0.50).
 *
 * `asked`: the design is the page's (data-preset), not the widget's saved one. The page asks for the look itself, so
 * the button becomes a picture of at least 64px and the chat starts on the welcome page whatever the widget chose;
 * its own pictures still come first.
 */
export function mascotLook(theme: Theme, pictures: MascotPictures, savedStart: string | undefined, asked = false): Theme {
  const t: Theme = { ...theme };
  if (!own(theme.iconUrl) && pictures.button) {
    t.iconUrl = pictures.button;
    if (!own(theme.iconUrlAnimated) && pictures.buttonMoving) t.iconUrlAnimated = pictures.buttonMoving;
  }
  if (!own(theme.headerIconUrl) && pictures.header) t.headerIconUrl = pictures.header;
  if (!own(theme.messageIconUrl) && pictures.message) t.messageIconUrl = pictures.message;
  if (!own(theme.welcomeImageUrl) && pictures.welcome) t.welcomeImageUrl = pictures.welcome;
  if (own(t.iconUrl)) {
    if (!PICTURE_STYLES.includes(theme.launcherStyle) && (asked || !theme.launcherStyle)) t.launcherStyle = "avatar-capsule";
    if (!theme.launcherSize || (asked && theme.launcherSize < 64)) t.launcherSize = 64;
  }
  if (own(t.welcomeImageUrl) && (asked || !savedStart)) t.welcomeStyle = "hero";
  return t;
}

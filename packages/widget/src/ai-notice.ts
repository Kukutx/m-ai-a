/** The AI notice (the assistant's `disclaimer`) and where it shows (`theme.aiNotice`, 1.0.56). */
import { I, h, link } from "./dom.js";
import { webUrl } from "./links.js";
import type { Env } from "./state.js";

/** Under the input box at every moment: `always`, and a widget saved before the setting. */
export const noticeUnder = (env: Env): boolean => !!env.cfg && (env.cfg.theme.aiNotice ?? "always") === "always";

/**
 * The line: `said` (the line that a person answers) or else the AI notice. A notice the site wrote stands word for word.
 * One the product wrote (the widget's own when none is set, or one of the config's `stockNotices`) has a short line too:
 * a press on it shows the whole text (`ga-foldable`).
 */
function noticeText({ cfg, t }: Env, said?: string): HTMLElement[] {
  if (said) return [h("span", { text: said })];
  const own = t.disclaimerDefault;
  const text = cfg?.assistant.disclaimer?.trim() || own;
  const brief = text === own ? "" : cfg?.stockNotices?.[text];
  // The AI notice's own class only for that notice, not for the line that a person answers.
  const full = h("span", { class: "ga-disclaimer-text", id: "ga-notice-full", tabindex: "-1", text });
  if (brief === undefined) return [full];
  // Its words drawn by CSS from its name, so the line read as text is the whole notice.
  const short = h("button", { class: "ga-disclaimer-short", type: "button", "aria-label": brief || t.disclaimerShort, "aria-expanded": "false", "aria-controls": "ga-notice-full", html: I.info });
  short.addEventListener("click", () => {
    short.parentElement!.classList.remove("ga-foldable");
    full.focus({ preventScroll: true });
  });
  return [full, short];
}

/** The line under the input box: that text, then the privacy link. */
export function footerLine(env: Env, said?: string): (HTMLElement | string)[] {
  const url = webUrl(env.cfg?.theme.privacyUrl);
  return [...noticeText(env, said), ...(url ? [" ", link(env.t, url, "inline", {}, env.t.privacy)] : [])];
}

/** Whether `p` shows the short line instead of the whole notice: not behind the message box's button, which opens the whole text. */
export function fold(p: HTMLElement): void {
  p.classList.toggle("ga-foldable", !!p.querySelector("button") && !p.matches(".ga-notes-open:not(.ga-told)"));
}

/**
 * The notice told once (`start`): one line under the greeting, or the conversation's first line; null otherwise. The notice
 * alone, the privacy link is in the menu. Not folded behind the message box's button on a short window, as the footer's
 * line is (`ga-notes-open`).
 */
export function startNotice(env: Env): HTMLElement | null {
  if (env.cfg?.theme.aiNotice !== "start") return null;
  const p = h("p", { class: "ga-disclaimer ga-notes-open ga-told" }, ...noticeText(env));
  fold(p);
  return p;
}

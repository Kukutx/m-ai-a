/** The AI notice (the assistant's `disclaimer`) with the privacy link after it, and where they show (`theme.aiNotice`, 1.0.56). */
import { I, h, link } from "./dom.js";
import { webUrl } from "./links.js";
import type { Env } from "./state.js";

/** Under the input box at every moment: `always`, and a widget saved before the setting. */
export const noticeUnder = (env: Env): boolean => !!env.cfg && (env.cfg.theme.aiNotice ?? "always") === "always";

/**
 * The line's parts: `said` (the line that a person answers) or else the AI notice, then the privacy link. A notice the
 * site wrote stands word for word. The widget's own (none set, or the same text saved in the console) has a short line
 * too, one line with the privacy link on a phone: a press on it shows the whole text (`ga-foldable`, unfolded).
 */
export function noticeLine(env: Env, said?: string): (HTMLElement | string)[] {
  const { cfg, t } = env;
  const own = t.disclaimerDefault;
  const text = said || (cfg?.theme.aiNotice === "off" ? "" : cfg?.assistant.disclaimer?.trim() || own);
  const url = webUrl(cfg?.theme.privacyUrl);
  const line: (HTMLElement | string)[] = [];
  // The AI notice's own class only for that notice, not for the line that a person answers.
  if (text) line.push(h("span", said ? { text } : { class: "ga-disclaimer-text", id: "ga-notice-full", tabindex: "-1", text }));
  if (!said && text === own) {
    // Its words drawn by CSS from its name, so the line read as text is the whole notice.
    const short = h("button", { class: "ga-disclaimer-short", type: "button", "aria-label": t.disclaimerShort, "aria-expanded": "false", "aria-controls": "ga-notice-full", html: I.info });
    short.addEventListener("click", () => {
      short.parentElement!.classList.remove("ga-foldable");
      (line[0] as HTMLElement).focus({ preventScroll: true });
    });
    line.push(short);
  }
  if (url) line.push(" ", link(t, url, "inline", {}, t.privacy));
  return line;
}

/** Whether `p` shows the short line instead of the widget's own notice: not behind the message box's button, which opens the whole text. */
export function fold(p: HTMLElement): void {
  p.classList.toggle("ga-foldable", !!p.querySelector("button") && !p.matches(".ga-notes-open:not(.ga-told)"));
}

/**
 * The line where it is not under the input box (`start`, `off`): once, at the start of the conversation, under the greeting
 * or as the first line; null with nothing in it. With `off`, the privacy link alone. Not folded behind the message box's
 * button on a short window, as the footer's line is (`ga-notes-open`).
 */
export function startNotice(env: Env): HTMLElement | null {
  const line = env.cfg && !noticeUnder(env) ? noticeLine(env) : [];
  if (!line.length) return null;
  const p = h("p", { class: "ga-disclaimer ga-notes-open ga-told" }, ...line);
  fold(p);
  return p;
}

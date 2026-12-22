/** The AI notice (the assistant's `disclaimer`) and where it shows (`theme.aiNotice`, 1.0.56). */
import { I, h } from "./dom.js";
import type { Env } from "./state.js";

/**
 * The notice's text. One the site or its page (`strings.disclaimerDefault`) wrote stands word for word. One the product
 * wrote (the widget's own when none is set, or one of the config's `stockNotices`) is a short line first: a press on it puts
 * the whole text in its place, with the focus.
 */
export function noticeText({ cfg, t }: Env): HTMLElement[] {
  const own = t.disclaimerDefault;
  const text = cfg!.assistant.disclaimer?.trim() || own;
  const stock = cfg!.stockNotices?.[text];
  const brief = stock || ((stock === "" || text === own) && t.disclaimerShort);
  const full = h("span", { class: "ga-full", tabindex: "-1", text });
  if (!brief) return [full];
  const short = h("button", { class: "ga-brief", type: "button", "aria-expanded": "false", html: I.info }, brief);
  short.addEventListener("click", () => {
    short.remove();
    full.focus({ preventScroll: true });
  });
  return [short, full];
}

/**
 * The notice told once (`start`): one line under the greeting, or the conversation's first line; empty otherwise. The notice
 * alone, the privacy link is in the menu. Not hidden behind the message box's button on a short window, as the footer's
 * line is (`ga-notes-open`).
 */
export const startNotice = (env: Env): HTMLElement | "" =>
  env.cfg?.theme.aiNotice === "start" ? h("p", { class: "ga-disclaimer ga-notes-open ga-told" }, ...noticeText(env)) : "";

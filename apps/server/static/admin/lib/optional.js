// ------------------------------------------------------------------ the empty list of something optional
import { h } from "./ui.js";

/**
 * What the list of something optional shows while it is empty: that it is optional, what happens without it, and who
 * gives its connection details. With something in the list it goes: the line at the top of the page says what the page is for.
 */
export function optionalEmpty(title, ...lines) {
  return h("div", { class: "optional-empty" }, h("p", {}, h("strong", { text: title })), lines.map((text) => h("p", { class: "muted", text })));
}

// The one mark of what the AI prepared for people who work here, in the same words and look wherever the console shows
// such a text (1.0.60: the summary of a request). A person reads it before relying on it.
import { tx } from "./i18n.js";
import { h } from "./ui.js";

export const aiMark = () => h("span", { class: "badge ai-mark", title: tx("Written by the AI model: it can be wrong or leave something out."), text: tx("Prepared by AI") });

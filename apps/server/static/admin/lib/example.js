import { tx } from "./i18n.js";
import { h } from "./ui.js";

/** The mark beside its name in a list of what the installation made by itself to try the product, or null. */
export const exampleMark = (item) =>
  item.example ? [" ", h("span", { class: "badge", title: tx("Made by the installation to try the product. It becomes yours when you change it."), text: tx("Example") })] : null;

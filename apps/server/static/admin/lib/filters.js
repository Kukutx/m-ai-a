// The filters above a list (1.0.56, admin.css «Filters above a list»). On a wide screen they share a row, and a filter
// says what it is by its first choice or its placeholder. On a phone its name stands over it, and the field is as wide
// as the list below. A page marks its row «filters» and names each filter here; nothing else is its own.
import { h } from "./ui.js";

/**
 * A filter with its name, for a row marked `filters`. `short`: its placeholder shows whole on a phone, so the name comes
 * over it only where very large text would cut it.
 */
export function filterField(name, control, { short = false } = {}) {
  control.setAttribute("aria-label", name);
  return h("label", { class: short ? "filter filter-short" : "filter" }, h("span", { class: "filter-name", text: name }), control);
}

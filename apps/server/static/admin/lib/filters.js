// The filters above a list (1.0.56, admin.css «Filters above a list»). On a wide screen they share a row, and a filter
// says what it is by its first choice or its placeholder. On a phone its name stands over it, and the field is as wide
// as the list below. A page marks its row «filters» and names each filter here; nothing else is its own.
import { tx } from "./i18n.js";
import { fmtNumber, h } from "./ui.js";

/**
 * A filter with its name, for a row marked `filters`. `short`: its placeholder shows whole on a phone, so the name comes
 * over it only where very large text would cut it.
 */
export function filterField(name, control, { short = false } = {}) {
  control.setAttribute("aria-label", name);
  return h("label", { class: short ? "filter filter-short" : "filter" }, h("span", { class: "filter-name", text: name }), control);
}

/**
 * On a phone, the filters after the search behind «Filters», which says how many are on; wider, all on the row (admin.css
 * .cv-filters). `on`: how many are on now. Gives what goes after the search, and `count`, for when one changes.
 */
export function foldedFilters(id, fields, on) {
  const box = h("div", { class: "cv-filters", id }, ...fields);
  const button = h("button", {
    class: "btn cv-filters-btn",
    type: "button",
    "aria-expanded": "false",
    "aria-controls": id,
    onclick: () => button.setAttribute("aria-expanded", String(box.classList.toggle("open"))),
  });
  const count = () => {
    const n = on();
    button.textContent = n ? tx("Filters ({0})", fmtNumber(n)) : tx("Filters");
    button.classList.toggle("on", n > 0);
  };
  count();
  return { parts: [button, box], count };
}

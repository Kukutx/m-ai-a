// Settings shown as text, for a card whose fields the operator of a shared server sets: each one's name and value, as
// a page of details, instead of a form whose every control is greyed out. Those who can change them get the form.
import { tx } from "./i18n.js";
import { h } from "./ui.js";

/**
 * A list of settings as names and values, in the columns of a form's row (form.css .fm-row). `items`: [label, value],
 * the value a text, a node (a picture, a colour) or empty; empty ones are left out, and «Not set» says when none is.
 */
export function readout(items) {
  const shown = items.filter(([, value]) => value !== null && value !== undefined && value !== "");
  if (!shown.length) return h("p", { class: "muted", text: tx("Not set") });
  return h(
    "dl",
    { class: "fm-row readout", style: "margin-top:0" },
    shown.map(([label, value]) =>
      h(
        "div",
        {},
        // A field's name, as a form's label (admin.css label).
        h("dt", { style: "font-weight:550;font-size:.8125rem", text: label }),
        h("dd", { style: "margin-inline-start:0;overflow-wrap:anywhere", dir: "auto" }, value),
      ),
    ),
  );
}

/**
 * A picture at its address on this server, as it shows; `onBand`: on the frame band's colour (admin.css .on-band).
 * `alt`: what it shows where that is known (a logo's name); else its file's name, which says which picture is set.
 */
export function picture(src, { onBand = false, alt = null } = {}) {
  if (!src) return null;
  const name = src.startsWith("data:") ? "" : (src.split(/[?#]/)[0].split("/").pop() ?? "");
  let file = name;
  try {
    file = decodeURIComponent(name);
  } catch {
    // A name that is not valid escaping is shown as it is.
  }
  return h("span", { class: `logo-box frame-image${onBand ? " on-band" : ""}` }, h("img", { src, alt: alt || file }));
}

/** A colour: its swatch and its code. */
export function colour(code) {
  if (!code) return null;
  return h(
    "span",
    { class: "row", style: "gap:8px;align-items:center" },
    h("span", { "aria-hidden": "true", style: `display:inline-block;width:1.25rem;height:1.25rem;border-radius:var(--radius-small);border:1px solid var(--border);background:${code}` }),
    h("code", { class: "mono", text: code }),
  );
}

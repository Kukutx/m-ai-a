// The form pattern of the classic console (docs/console-form-pattern.md) as a check: what breaks it in a dialog or a
// form, in words. One copy for every spec that opens a console form: console-forms holds every dialog to it; other
// specs (an editor, a settings page) call it on what they open.
import { OPTIONAL_MARK } from "../apps/server/static/admin/lib/labels.js";

/**
 * What breaks the pattern in `root` (a dialog or a form), in words; an empty list when nothing does.
 * `only: "fields"` checks only what each field says: «(optional)» on a field that may be left empty, no «*» or
 * «(required)» in a label (required is said by the control: required, aria-required; a field that is not required yet
 * should not be left empty carries data-optional-unmarked="<why>" instead of «(optional)»), no placeholder
 * that repeats its label, an example placeholder that starts «e.g.» («es.», «例如»), no hint that repeats its placeholder
 * (no layout: rows, short fields, tick boxes, «?», nothing past a card's, a group's or a dialog's edge, at most two
 * fields side by side).
 * «(optional)» is read in the console's languages: (optional), (facoltativo/a/i/e), （可选）, with the console's own
 * pattern (lib/labels.js).
 */
export const audit = (root, { only = null } = {}) =>
  root.evaluate((el, [only, optionalMark]) => {
    const out = [];
    const shown = (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
    const labelOf = (n) => (n.closest("label, fieldset, .fm-check")?.querySelector(".fm-label, .label-line, legend, .fm-check-text")?.textContent ?? n.getAttribute("name") ?? n.tagName).trim().slice(0, 50);
    if (only !== "fields") {
      const CONTROL = "input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea";
      // Rows of fields: every cell used, the controls level (a short field's row leaves its second column empty on purpose).
      for (const grid of el.querySelectorAll(".two, .fm-row:not(.fm-narrow)")) {
        if (!shown(grid)) continue;
        const box = grid.getBoundingClientRect();
        const rows = [];
        for (const kid of [...grid.children].filter(shown)) {
          const r = kid.getBoundingClientRect();
          const line = rows.find((x) => Math.abs(x.top - r.top) <= 2);
          if (line) line.kids.push(kid);
          else rows.push({ top: r.top, kids: [kid] });
        }
        for (const { kids } of rows) {
          const rects = kids.map((k) => k.getBoundingClientRect());
          const span = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
          const names = kids.map((k) => labelOf(k.querySelector(CONTROL) ?? k)).join(" | ");
          if (span < box.width - 2) out.push(`empty cell: ${names} use ${Math.round(span)} of ${Math.round(box.width)} px`);
          const tops = kids.map((k) => [...k.querySelectorAll(CONTROL)].find(shown)).filter(Boolean).map((c) => c.getBoundingClientRect().top);
          if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 1) out.push(`controls not level: ${names} (${tops.map((t) => Math.round(t)).join(", ")})`);
        }
      }
      // A short field is one column of a row of two: it ends where the first of two fields side by side ends.
      const sideBySide = [...el.querySelectorAll(".fm-row:not(.fm-narrow)")].filter(shown).map((r) => [...r.children].filter(shown)).filter((k) => k.length > 1 && Math.abs(k[0].getBoundingClientRect().top - k[1].getBoundingClientRect().top) <= 2);
      for (const short of el.querySelectorAll(".fm-row.fm-narrow")) {
        const kid = [...short.children].find(shown);
        if (!kid) continue;
        const r = kid.getBoundingClientRect();
        // Its own form's columns: the forms of one page (Settings' cards) have different widths.
        const pair = sideBySide.find((k) => k[0].closest("form") === kid.closest("form") && Math.abs(k[0].getBoundingClientRect().left - r.left) <= 1);
        if (pair && Math.abs(pair[0].getBoundingClientRect().right - r.right) > 1) out.push(`short field not one column: ${labelOf(kid.querySelector(CONTROL) ?? kid)} ends at ${Math.round(r.right)}, a column at ${Math.round(pair[0].getBoundingClientRect().right)}`);
      }
      // A tick box's hint starts where its text starts.
      for (const box of el.querySelectorAll(".fm-check")) {
        const text = box.querySelector(".fm-check-text");
        const hint = [...box.querySelectorAll(":scope > .hint")].find(shown);
        if (!shown(text) || !hint) continue;
        const dx = Math.round(hint.getBoundingClientRect().left - text.getBoundingClientRect().left);
        if (Math.abs(dx) > 1) out.push(`tick box hint not under its text: ${labelOf(text)} (${dx} px)`);
      }
      // «?»: right after the label, the tick box's text, the note's or the line's text; never at the far edge or on a row of its own.
      for (const q of el.querySelectorAll(".hint-more")) {
        if (!shown(q)) continue;
        const slot = q.parentElement;
        const where = labelOf(q);
        if (!slot.matches(".label-line, .fm-check-body, .fm-note-line, .help-block > .hint-line")) {
          out.push(`«?» outside its place: ${where} (in ${slot.className || slot.tagName})`);
          continue;
        }
        // Where the text itself ends, on its last line: the text keeps room for its «?» at its end (padding), which the «?» sits in.
        const before = q.previousElementSibling ?? null;
        const range = document.createRange();
        if (before) range.selectNodeContents(before);
        const text = before ? [...range.getClientRects()].at(-1) : null;
        const r = q.getBoundingClientRect();
        if (text && (r.left - text.right > 12 || r.left < text.right - 2 || r.bottom < text.top || r.top > text.bottom)) out.push(`«?» away from its text: ${where} (${Math.round(r.left - text.right)} px)`);
      }
      // Nothing sticks out sideways (a phone with large text above all): a card, a group of fields or a dialog holds
      // what is in it, no part past its border and no sideways scrolling. Apart: what floats over the page (a menu, a
      // tip), what a part cuts off on purpose (an ellipsis), and a block of code or a row of tabs that scrolls in its own
      // box. A table is no exception: on a phone it is a stacked list.
      const BOXES = ".card, fieldset, dialog";
      const floats = (n, box) => {
        for (let a = n; a && a !== box; a = a.parentElement) {
          const s = getComputedStyle(a);
          if (s.position === "fixed" || s.position === "absolute") return true;
          if (a === n) continue;
          if (/hidden|clip/.test(s.overflowX)) return true;
          if (/auto|scroll/.test(s.overflowX) && a.matches(":has(> pre), pre, [role=tablist], :has(> [role=tablist])")) return true;
        }
        return false;
      };
      const what = (n) => (n.getAttribute("aria-label") || n.textContent || n.getAttribute("placeholder") || n.tagName).replace(/\s+/g, " ").trim().slice(0, 50);
      for (const box of [el, ...el.querySelectorAll(BOXES)].filter((b) => b.matches(BOXES) && shown(b))) {
        const r = box.getBoundingClientRect();
        const s = getComputedStyle(box);
        const left = r.left + parseFloat(s.borderLeftWidth);
        const right = r.right - parseFloat(s.borderRightWidth);
        const past = [...box.querySelectorAll("*")].filter((n) => {
          if (!shown(n) || floats(n, box)) return false;
          const b = n.getBoundingClientRect();
          return b.width > 1 && (b.right > right + 1 || b.left < left - 1);
        });
        // The outermost part that sticks out names the place; the box scrolls sideways when its content is wider.
        const first = past.find((n) => !past.includes(n.parentElement));
        if (first) out.push(`past the edge of ${box.tagName === "FIELDSET" ? `«${box.querySelector(":scope > legend")?.textContent.trim() ?? "a group"}»` : box.tagName === "DIALOG" ? "the dialog" : "its card"}: ${what(first)} (${Math.round(Math.max(first.getBoundingClientRect().right - right, left - first.getBoundingClientRect().left))} px)`);
        else if (box.scrollWidth > box.clientWidth + 1 && !/hidden|clip/.test(s.overflowX)) out.push(`${box.tagName === "DIALOG" ? "the dialog" : "a card"} scrolls sideways: ${what(box).slice(0, 30)} (${box.scrollWidth - box.clientWidth} px)`);
      }
      // At most two fields side by side (form pattern rule 4): a form on a wide screen stays two fields wide.
      for (const form of [el, ...el.querySelectorAll("form")].filter((f) => f.matches("form:not(.row)") && shown(f))) {
        const fields = [...form.querySelectorAll(".fm-field, form > label, .two > label")].filter((f) => shown(f) && f.closest("form") === form && !f.closest("form.row"));
        const lines = [];
        for (const f of fields) {
          const top = Math.round(f.getBoundingClientRect().top);
          const line = lines.find((x) => Math.abs(x.top - top) <= 2);
          if (line) line.fields.push(f);
          else lines.push({ top, fields: [f] });
        }
        for (const { fields: line } of lines) if (line.length > 2) out.push(`more than two fields side by side: ${line.map((f) => labelOf(f.querySelector(CONTROL) ?? f)).join(" | ")}`);
      }
    }
    // A field that may be left empty says so in its label, «(optional)» (GOV.UK), or the name of its group does. A tick
    // box, a choice, a list (its empty choice has a name of its own: Automatic, Not set) and a field that cannot be
    // changed are no such field; nor is one in a part whose line says that all of its fields may be left empty
    // (data-all-optional).
    const OPTIONAL = new RegExp(optionalMark, "i");
    // A required field says it on its control (required, aria-required), never in its label: no «*», «(required)».
    const REQUIRED = /\*|[(（]\s*(required|obbligatori[oaie]|必填)\s*[)）]/i;
    const nameOf = (c) =>
      ((c.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") || c.labels?.[0]?.textContent || c.getAttribute("aria-label") || "").trim();
    for (const c of el.querySelectorAll("input, select, textarea")) {
      if (shown(c) && c.type !== "hidden" && REQUIRED.test(nameOf(c))) out.push(`required said in its label: ${nameOf(c).slice(0, 50)}`);
      if (!shown(c) || c.disabled || c.readOnly || ["checkbox", "radio", "hidden", "file", "search", "submit", "button", "color", "range"].includes(c.type)) continue;
      const name = nameOf(c);
      // A placeholder does not say again the field's name.
      const p = (c.placeholder ?? "").toLowerCase().replace(/[…."«»“”]/g, "").trim();
      const n = name.toLowerCase().replace(OPTIONAL, "").replace(/\?$/, "").trim();
      // An example in a placeholder says it is one: «es.», «e.g.», «例如» (GOV.UK: a placeholder is no value and no
      // instruction). A placeholder that shows what an empty field takes instead (a default) carries data-placeholder="default".
      if ((c.placeholder ?? "").trim() && c.type !== "search" && c.dataset.placeholder !== "default" && !/^(ad es\.|es\.|e\.g\.|例如)/i.test(c.placeholder.trim()))
        out.push(`example without «e.g.»: ${name.slice(0, 50)} «${c.placeholder.slice(0, 40)}»`);
      if (p && n.length > 2 && p.includes(n)) out.push(`placeholder repeats the label: ${name.slice(0, 50)} «${c.placeholder}»`);
      if (c.required || c.getAttribute("aria-required") === "true" || c.closest("[data-all-optional]")) continue;
      // Not required, yet not to be left empty either (the websites a widget may run on): unmarked, with its reason.
      if (c.hasAttribute("data-optional-unmarked")) {
        if (!c.dataset.optionalUnmarked.trim()) out.push(`data-optional-unmarked without its reason: ${name.slice(0, 50)}`);
        continue;
      }
      if (c.tagName === "SELECT") continue;
      const group = c.closest("fieldset")?.querySelector(":scope > legend")?.textContent ?? "";
      if (!OPTIONAL.test(name) && !OPTIONAL.test(group)) out.push(`optional, not said in its label: ${name.slice(0, 50) || c.name}`);
    }
    // A hint does not say again what the placeholder shows.
    const plain = (s) => s.toLowerCase().replace(/[…."«»“”]/g, "").replace(/^(e\.?g\.?|ad es\.?|es\.?|ad esempio|for example|per esempio)\s+/, "").trim();
    for (const c of el.querySelectorAll("[placeholder]")) {
      if (!shown(c) || !c.placeholder.trim()) continue;
      const p = plain(c.placeholder);
      if (p.length < 3) continue;
      const ids = (c.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const hints = [...ids.map((id) => document.getElementById(id)), ...(c.closest("label")?.querySelectorAll(":scope > .hint") ?? [])].filter(shown).map((n) => n.textContent.toLowerCase());
      if (hints.some((t) => t.includes(p))) out.push(`hint repeats the placeholder «${c.placeholder}»: ${labelOf(c)}`);
    }
    return out;
  }, [only, OPTIONAL_MARK.source]);

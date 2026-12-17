// The form pattern of the classic console (docs/console-form-pattern.md) as a check: what breaks it in a dialog or a
// form, in words. One copy for every spec that opens a console form: console-forms holds every dialog to it; other
// specs (an editor, a settings page) call it on what they open.
import { OPTIONAL_MARK } from "../apps/server/static/admin/lib/labels.js";

/**
 * What breaks the pattern in `root` (a dialog or a form), in words; an empty list when nothing does.
 * `only: "fields"` checks only what each field says: «(optional)» on a field that may be left empty, no «*» or
 * «(required)» in a label (required is said by the control: required, aria-required), no placeholder
 * that repeats its label, no hint that repeats its placeholder (no layout: rows, short fields, tick boxes, «?»).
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
        const pair = sideBySide.find((k) => Math.abs(k[0].getBoundingClientRect().left - r.left) <= 1);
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
      if (p && n.length > 2 && p.includes(n)) out.push(`placeholder repeats the label: ${name.slice(0, 50)} «${c.placeholder}»`);
      if (c.required || c.getAttribute("aria-required") === "true" || c.closest("[data-all-optional]")) continue;
      if (c.tagName === "SELECT") continue;
      const group = c.closest("fieldset")?.querySelector(":scope > legend")?.textContent ?? "";
      if (!OPTIONAL.test(name) && !OPTIONAL.test(group)) out.push(`optional, not said in its label: ${name.slice(0, 50) || c.name}`);
    }
    // A hint does not say again what the placeholder shows.
    const plain = (s) => s.toLowerCase().replace(/[…."«»“”]/g, "").replace(/^(e\.?g\.?|es\.?|ad esempio|for example|per esempio)\s+/, "").trim();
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

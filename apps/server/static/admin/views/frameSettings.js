// ------------------------------------------------------------------ settings: the consoles' frame (1.0.55)
// A band on top, the console in a box on a background picture and a footer, for the whole installation; a setting of
// its own beside the theme (GET/PATCH /settings/console-frame). Off by default. Read-only when the operator sets it.
import { currentBrand } from "../lib/brand.js";
import { advanced, check, field, narrow, row, saveBar, unit } from "../lib/form.js";
import { tx } from "../lib/i18n.js";
import { contrast } from "../lib/tokens.js";
import { api, busySubmit, errorNotice, fmtDate, fmtNumber, guardUnsaved, h, notice, setBrand } from "../lib/ui.js";
import { colour as colourOf, picture, readout } from "../lib/readout.js";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
/** The server's own rule for a band colour of the frame's own: white text on it reads at 4.5:1 or more. */
const MIN_CONTRAST = 4.5;

/**
 * A picture of the frame: its preview, Choose and Remove, the limit under them. `value()`: undefined while unchanged,
 * null once removed, else the chosen image as a data URL (checked here for type and size, again by the server).
 */
function imageField(name, legend, current, maxBytes, hint, ro, changed, onBand = false) {
  let chosen;
  const msg = h("div");
  // A logo shows on the band's colour, as in the frame (they are often white).
  const box = h("span", { class: `logo-box frame-image${onBand ? " on-band" : ""}` });
  const file = h("input", { type: "file", name, accept: TYPES.join(","), hidden: true, "data-label": legend });
  const choose = h("button", { class: "btn", type: "button", text: tx("Choose an image…"), disabled: ro, onclick: () => file.click() });
  const remove = h("button", {
    class: "btn",
    type: "button",
    text: tx("Remove"),
    disabled: ro,
    onclick: () => {
      chosen = null;
      draw();
      changed(remove);
      choose.focus();
    },
  });
  const draw = () => {
    const src = chosen === undefined ? current : chosen;
    box.replaceChildren(...(src ? [h("img", { src, alt: "" })] : []));
    box.hidden = !src;
    remove.hidden = !src || ro;
  };
  // The file's own change tells the form it changed (guardUnsaved).
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    if (!TYPES.includes(f.type)) return msg.replaceChildren(notice(tx("Choose a PNG, JPEG or WebP image. SVG files are not accepted."), true));
    if (f.size > maxBytes) return msg.replaceChildren(notice(tx("The image is {0} KB; the limit is {1} KB. Save it smaller and try again.", fmtNumber(Math.ceil(f.size / 1024)), fmtNumber(maxBytes / 1024)), true));
    const reader = new FileReader();
    reader.onload = () => {
      chosen = String(reader.result);
      msg.replaceChildren();
      draw();
    };
    reader.onerror = () => msg.replaceChildren(notice(tx("The image could not be read."), true));
    reader.readAsDataURL(f);
  });
  draw();
  const el = h(
    "fieldset",
    { class: "field frame-image-field" },
    h("legend", { text: legend }),
    h("div", { class: "logo-field" }, box, h("div", {}, h("div", { class: "row" }, choose, remove, file), h("p", { class: "hint", text: hint }))),
    msg,
  );
  return { el, value: () => chosen };
}

/** "Last saved by … on …", or nothing before the first save. */
function savedLine(p, x) {
  p.hidden = !x.updatedAt;
  p.textContent = !x.updatedAt ? "" : x.updatedBy ? tx("Last saved by {0} on {1}.", x.updatedBy, fmtDate(x.updatedAt)) : tx("Last saved on {0}.", fmtDate(x.updatedAt));
}

/** The consoles' frame: on or off, its pictures, the band's colour, the footer. */
export function frameCard(view) {
  const fr = view.frame;
  const ro = !view.editable;
  if (ro) return frameReadout(view);
  const kb = (bytes) => fmtNumber(bytes / 1024);
  // A change made by a button (Remove, Default): the form counts it as unsaved, as a typed one.
  const changed = (el) => el.dispatchEvent(new Event("input", { bubbles: true }));
  const text = (name, max) => h("input", { name, value: fr[name] ?? "", maxlength: max, readonly: ro });

  const enabled = h("input", { type: "checkbox", name: "enabled", checked: fr.enabled === true, disabled: ro });
  const pictureHint = tx("Repeated around the box. PNG, JPEG or WebP, up to {0} KB.", kb(view.limits.picture));
  const logoHint = tx("PNG, JPEG or WebP, up to {0} KB, on the band's colour.", kb(view.limits.logo));
  const images = {
    background: imageField("background", tx("Background picture"), fr.background, view.limits.picture, pictureHint, ro, changed),
    bandLogo: imageField("bandLogo", tx("Logo in the band"), fr.bandLogo, view.limits.logo, logoHint, ro, changed, true),
    footerLogo: imageField("footerLogo", tx("Logo in the footer"), fr.footerLogo, view.limits.logo, logoHint, ro, changed, true),
    bandLogo2: imageField("bandLogo2", tx("Second logo in the band"), fr.bandLogo2, view.limits.logo, logoHint, ro, changed, true),
    backgroundDark: imageField("backgroundDark", tx("Background picture for the dark theme"), fr.backgroundDark, view.limits.picture, tx("Empty: no picture in the dark theme."), ro, changed),
  };
  const names = { bandLogoName: text("bandLogoName", 60), bandLogo2Name: text("bandLogo2Name", 60), footerLogoName: text("footerLogoName", 60) };
  const footerText = text("footerText", 120);
  const width = h("input", { type: "number", name: "backgroundWidth", min: 40, max: 4000, step: 1, value: fr.backgroundWidth ?? "", readonly: ro });

  // The band's colour: a picker and the same colour as text, with the theme's when empty; white text must read on it.
  const code = h("input", { name: "bandColor", value: fr.bandColor ?? "", maxlength: 7, spellcheck: "false", autocapitalize: "off", readonly: ro, class: "mono color-code", "aria-label": tx("Color code") });
  // Empty where no styles are computed (a test's minimal DOM): the picker then starts from black.
  const themeColour = () => globalThis.getComputedStyle?.(document.documentElement).getPropertyValue("--fill-from").trim() ?? "";
  const themeHex = () => (/^#[0-9a-f]{6}$/i.test(themeColour()) ? themeColour().toLowerCase() : "#000000");
  const picker = h("input", { type: "color", value: fr.bandColor ?? themeHex(), disabled: ro, "aria-label": tx("Pick a color") });
  const reset = h("button", { class: "btn", type: "button", text: tx("Default"), disabled: ro, onclick: () => { code.value = ""; picker.value = themeHex(); warn(); changed(code); } });
  const warning = h("p", { class: "notice warn small", hidden: true, role: "status" });
  const hex = () => (/^#[0-9a-f]{6}$/i.test(code.value.trim()) ? code.value.trim().toLowerCase() : null);
  // What is saved: empty, the theme's colour (null); anything else as typed, so one that is not a #rrggbb is refused by
  // the server at this field (reason "color") instead of being saved as the theme's colour without a word.
  const bandColor = () => (code.value.trim() ? (hex() ?? code.value.trim()) : null);
  const warn = () => {
    const c = hex();
    const ratio = c ? contrast(c, "#ffffff") : null;
    warning.hidden = ratio === null || ratio >= MIN_CONTRAST;
    warning.textContent = warning.hidden ? "" : tx("White text on this colour reaches {0}:1; at least 4.5:1 is needed.", fmtNumber(Math.floor(ratio * 10) / 10));
  };
  picker.addEventListener("input", () => { code.value = picker.value; warn(); });
  code.addEventListener("input", () => { if (hex()) picker.value = hex(); warn(); });
  warn();
  const colour = h(
    "fieldset",
    { class: "field" },
    h("legend", { text: tx("Band colour") }),
    h("div", { class: "row" }, picker, code, reset),
    h("p", { class: "hint", text: tx("Empty: the theme's colour. White text must be readable on it.") }),
    warning,
  );

  const saved = h("p", { class: "muted small" });
  savedLine(saved, view);
  const msg = h("div");
  const form = h(
    "form",
    {
      // Every field may stay empty: the frame then leaves that part out, as the line above them says.
      "data-all-optional": "",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const body = {
              enabled: enabled.checked,
              bandColor: bandColor(),
              backgroundWidth: width.value.trim() ? Number(width.value) : null,
              footerText: footerText.value.trim() || null,
              ...Object.fromEntries(Object.entries(names).map(([k, el]) => [k, el.value.trim() || null])),
              ...Object.fromEntries(Object.entries(images).map(([k, f]) => [k, f.value()]).filter(([, v]) => v !== undefined)),
            };
            const next = await api("PATCH", "/settings/console-frame", body);
            done();
            savedLine(saved, next);
            // This console shows the frame as saved at once (its pictures with their new addresses).
            const me = await api("GET", "/me");
            setBrand({ ...currentBrand(), frame: me.brand?.frame ?? null }, "console");
            msg.replaceChildren();
            actions?.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("p", { class: "muted", text: tx("A band on top, the console in a box on a background picture, and a footer, for both consoles and every organization. Colours stay with the theme; the sign-in page does not show it. Every part may be left empty.") }),
    check(enabled, tx("Show the frame"), tx("Off: the console looks as without it."), tx("On phones the band's colour and its first logo show in the bar at the top, without the picture or the box; the footer comes after the page.")),
    images.background.el,
    row(images.bandLogo.el, field(tx("Name of the logo"), names.bandLogoName, tx("Read out in place of the logo."))),
    row(field(tx("Footer text"), footerText, tx("Before the footer's logo.")), images.footerLogo.el),
    narrow(field(tx("Name of the footer logo"), names.footerLogoName, tx("Read out in place of the logo."))),
    advanced(
      colour,
      row(images.bandLogo2.el, field(tx("Name of the second logo"), names.bandLogo2Name, tx("Read out in place of the logo."))),
      images.backgroundDark.el,
      narrow(field(tx("Width of the picture"), unit(width, "px"), tx("One repetition; empty: the picture's own width."))),
    ),
    saved,
  );
  // The save state and button in a bar, as every card of Settings.
  const actions = ro ? null : saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  form.append(actions?.el ?? msg);
  const done = guardUnsaved(form);
  return h(
    "section",
    { class: "card set-frame", "aria-labelledby": "frame-title" },
    h("h2", { id: "frame-title", text: tx("Console frame") }),
    ro ? h("p", { class: "notice small", text: tx("Set by the operator of this server.") }) : null,
    form,
  );
}

/** The frame as text and pictures, where the operator of the server sets it; the empty parts left out. */
function frameReadout(view) {
  const fr = view.frame;
  const saved = h("p", { class: "muted small" });
  savedLine(saved, view);
  return h(
    "section",
    { class: "card set-frame", "aria-labelledby": "frame-title" },
    h("h2", { id: "frame-title", text: tx("Console frame") }),
    h("p", { class: "notice small", text: tx("Set by the operator of this server.") }),
    readout([
      [tx("Show the frame"), fr.enabled === true ? tx("Yes") : tx("No")],
      [tx("Background picture"), picture(fr.background)],
      [tx("Logo in the band"), picture(fr.bandLogo, { onBand: true, alt: fr.bandLogoName })],
      [tx("Name of the logo"), fr.bandLogoName],
      [tx("Footer text"), fr.footerText],
      [tx("Logo in the footer"), picture(fr.footerLogo, { onBand: true, alt: fr.footerLogoName })],
      [tx("Name of the footer logo"), fr.footerLogoName],
      [tx("Band colour"), colourOf(fr.bandColor)],
      [tx("Second logo in the band"), picture(fr.bandLogo2, { onBand: true, alt: fr.bandLogo2Name })],
      [tx("Name of the second logo"), fr.bandLogo2Name],
      [tx("Background picture for the dark theme"), picture(fr.backgroundDark)],
      [tx("Width of the picture"), fr.backgroundWidth ? `${fmtNumber(fr.backgroundWidth)} px` : null],
    ]),
    saved,
  );
}

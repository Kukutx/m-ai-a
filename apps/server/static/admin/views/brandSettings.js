// ------------------------------------------------------------------ settings: console look (brand)
import { accentContrast, accentTokens, brandName, currentBrand, currentTheme, darkTheme, LOGO_MAX_BYTES, LOGO_TYPES, PRODUCT_MARK, rememberBrand } from "../lib/brand.js";
import { LANG, tx } from "../lib/i18n.js";
import { route } from "../lib/nav.js";
import { api, brand, busy, busySubmit, confirmAction, errorNotice, fmtNumber, guardUnsaved, h, helpLine, notice, setBrand, supportLine } from "../lib/ui.js";
import { THEMES } from "../lib/tokens.js";
import { field, row, saveBar } from "../lib/form.js";

// The theme's own accent, which an organisation's colour replaces (the theme in use now: it can change on this page).
const defaultAccent = () => THEMES[currentTheme()].accent;
const ratio = (n) => new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 }).format(n);

/** "#abc", "abc" or "#aabbcc" → "#aabbcc"; anything else → null. */
function parseHex(value) {
  let v = value.trim().toLowerCase();
  if (!v.startsWith("#")) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join("")}`;
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

/** After a change, the sign-in page's cached brand is refreshed too, so it does not show the old one first. */
export function refreshSignInCache() {
  fetch("/auth/brand", { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((b) => b && rememberBrand(b, "signin"))
    .catch(() => {});
}

/**
 * What a button changes counts as unsaved, like typing (see guardUnsaved): sent by the field it sets, so a value back to
 * what is saved leaves nothing to save; by the button itself where there is no field (the logo).
 */
const changed = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));

export function brandCard(saved) {
  let logo = saved.logo;
  let logoChanged = false;
  let accent = saved.accentColor;
  // Without a name or logo of its own the console shows the installation's mark (its sign-in page's), else the product's.
  // Read each time: the sign-in page's form on this page may have saved a new mark since this card was drawn.
  const page = () => currentBrand().page;
  // The installation's parts stay as they are: its sign-in page's mark and its frame (PATCH /settings answers neither).
  const withPage = (b) => ({ ...b, page: page(), frame: currentBrand().frame });
  // Named by their place in the API's body, so a refused save marks the field at fault.
  // An empty name or subtitle shows the default, which their placeholders show.
  const name = h("input", { name: "brand.name", value: saved.name ?? "", maxlength: 60, placeholder: brandName({ page: page() }), "data-placeholder": "default" });
  const pageLogoHint = h("p", { class: "hint", text: tx("Without one: the logo of the sign-in page.") });
  const subtitle = h("input", { name: "brand.subtitle", value: saved.subtitle ?? "", maxlength: 60, placeholder: tx("Admin console"), "data-placeholder": "default" });
  const contact = h("input", { name: "brand.supportContact", value: saved.supportContact ?? "", maxlength: 120, placeholder: tx("e.g. IT help desk, ext. 1234") });
  const msg = h("div");

  // Logo: a hidden file input behind a button, a preview and Remove.
  const logoMsg = h("div");
  const logoBox = h("span", { class: "logo-box" });
  // Without a logo: the console's own mark, as in the menu, and its name under the buttons.
  const builtInMark = () => h("img", { class: "product", src: PRODUCT_MARK, alt: tx("Built-in icon") });
  const builtInHint = h("p", { class: "hint", text: tx("Built-in icon") });
  const file = h("input", { type: "file", accept: LOGO_TYPES.join(","), hidden: true });
  const choose = h("button", { class: "btn", type: "button", text: tx("Choose an image…"), onclick: () => file.click() });
  const removeLogo = h("button", { class: "btn", type: "button", text: tx("Remove logo"), onclick: (e) => { logo = null; logoChanged = true; update(); changed(e.currentTarget); choose.focus(); } });
  file.addEventListener("change", () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    if (!LOGO_TYPES.includes(f.type)) return logoMsg.replaceChildren(notice(tx("Choose a PNG, JPEG or WebP image. SVG files are not accepted."), true));
    if (f.size > LOGO_MAX_BYTES) return logoMsg.replaceChildren(notice(tx("The image is {0} KB; the limit is {1} KB. Save it smaller and try again.", fmtNumber(Math.ceil(f.size / 1024)), fmtNumber(LOGO_MAX_BYTES / 1024)), true));
    const reader = new FileReader();
    reader.onload = () => {
      logo = String(reader.result);
      logoChanged = true;
      logoMsg.replaceChildren();
      update();
    };
    reader.onerror = () => logoMsg.replaceChildren(notice(tx("The image could not be read."), true));
    reader.readAsDataURL(f);
  });

  // Accent colour: a picker and the same colour as text, kept in step.
  const picker = h("input", { type: "color", value: accent ?? defaultAccent(), "aria-label": tx("Pick a color") });
  const code = h("input", { name: "brand.accentColor", value: accent ?? "", maxlength: 7, placeholder: defaultAccent(), "data-placeholder": "default", spellcheck: "false", "aria-label": tx("Color code"), class: "mono color-code" });
  const resetAccent = h("button", { class: "btn", type: "button", text: tx("Default"), onclick: () => { accent = null; code.value = ""; picker.value = defaultAccent(); update(); changed(code); } });
  picker.addEventListener("input", () => { accent = picker.value; code.value = accent; update(); });
  code.addEventListener("input", () => {
    const hex = code.value.trim() ? parseHex(code.value) : null;
    if (hex || !code.value.trim()) {
      accent = hex;
      picker.value = hex ?? defaultAccent();
    }
    update();
  });
  const pageWarn = h("p", { class: "notice warn small", id: "brand-accent-page" });
  const textWarn = h("p", { class: "notice warn small", id: "brand-accent-text" });

  // A picture of the console only: nothing in it can be focused or used (the support link would be).
  const preview = h("div", { class: "brand-preview", "aria-hidden": "true", inert: true });
  const draft = () => ({
    name: name.value.trim() || null,
    subtitle: subtitle.value.trim() || null,
    logo,
    accentColor: accent,
    supportContact: contact.value.trim() || null,
  });

  function update() {
    const d = draft();
    const mark = page();
    name.placeholder = brandName({ page: mark });
    pageLogoHint.hidden = !mark?.logo;
    logoBox.replaceChildren(
      d.logo
        ? h("img", { src: d.logo, alt: tx("Current logo") })
        : mark?.logo
          ? h("img", { src: mark.logo, alt: tx("The sign-in page's logo"), onerror: (e) => { e.currentTarget.replaceWith(builtInMark()); builtInHint.hidden = false; } })
          : builtInMark(),
    );
    builtInHint.hidden = !!(d.logo || mark?.logo);
    removeLogo.hidden = !d.logo;
    // Warnings for the light theme; the dark theme picks a readable shade by itself.
    const c = d.accentColor ? accentContrast(d.accentColor) : null;
    pageWarn.hidden = !c || c.page >= 4.5;
    textWarn.hidden = !c || c.text >= 4.5;
    if (c) {
      pageWarn.textContent = tx("On the light theme this color has a contrast of {0}:1 with the page; links and highlights need at least 4.5:1 to be easy to read. A darker shade works better.", ratio(c.page));
      textWarn.textContent = tx("Button text on this color has a contrast of only {0}:1; at least 4.5:1 is recommended.", ratio(c.text));
    }
    const warned = [!pageWarn.hidden && pageWarn.id, !textWarn.hidden && textWarn.id].filter(Boolean).join(" ");
    if (warned) code.setAttribute("aria-describedby", warned);
    else code.removeAttribute("aria-describedby");
    // The preview uses this colour in the theme on screen now.
    const t = d.accentColor ? accentTokens(d.accentColor)[darkTheme() ? "dark" : "light"] : null;
    preview.style.cssText = t ? Object.entries(t).map(([k, v]) => `${k}:${v}`).join(";") : "";
    preview.replaceChildren(
      h("div", { class: "brand-preview-side" }, brand(tx("Admin console"), withPage(d)), h("span", { class: "nav-item", "aria-current": "page" }, tx("Settings"))),
      h("div", { class: "brand-preview-main" }, h("span", { class: "btn primary", "aria-hidden": "true" }, tx("Send")), d.supportContact ? supportLine(d) : h("p", { class: "small muted", text: tx("No support contact.") })),
    );
  }
  for (const input of [name, subtitle, contact]) input.addEventListener("input", update);
  // A new mark saved elsewhere (the sign-in page's form on this page) shows here at once, not at the next keystroke.
  document.addEventListener("m-ai-a-brand", function redraw() {
    if (!name.isConnected) return document.removeEventListener("m-ai-a-brand", redraw);
    update();
  });
  update();

  async function save(body, done) {
    try {
      const r = await api("PATCH", "/settings", { brand: body });
      setBrand(withPage(r.brand), "console");
      refreshSignInCache();
      // False when something changed while it saved (guardUnsaved): that stays to save.
      done(r.brand, clean());
    } catch (err) {
      msg.replaceChildren(errorNotice(err, msg.closest("form")));
    }
  }

  const card = h(
    "div",
    { class: "card set-brand" },
    h("h2", { text: tx("Console look") }),
    helpLine(tx("Your organization's name, logo and colour."), tx("Everyone who signs in sees them. The sign-in page shows them too when this server has only one organization.")),
    h(
      "form",
      {
        class: "brand-form",
        // Settings: an empty field is the product's own, which its placeholder shows; none is marked optional.
        "data-all-optional": "",
        onsubmit: (e) =>
          busySubmit(e, async () => {
            if (code.value.trim() && !parseHex(code.value)) {
              msg.replaceChildren(notice(tx("Enter the color as a code like #1a5fb4, or leave it empty for the default."), true));
              code.focus();
              return;
            }
            const body = { ...draft() };
            if (!logoChanged) delete body.logo;
            await save(body, (_, whole) => {
              // A logo chosen or removed while it saved is still to save.
              if (whole) logoChanged = false;
              msg.replaceChildren();
              actions.saved(tx("Saved. The console now uses this look."));
            });
          }),
      },
      row(field(tx("Name"), name), field(tx("Subtitle"), subtitle)),
      // Logo and colour are groups of controls, shown unboxed like the fields beside them.
      h(
        "div",
        { class: "two" },
        h(
          "fieldset",
          { class: "field" },
          h("legend", { text: tx("Logo or icon") }),
          h(
            "div",
            { class: "logo-field" },
            logoBox,
            h(
              "div",
              {},
              h("div", { class: "row" }, choose, removeLogo, file),
              builtInHint,
              h("p", { class: "hint", text: tx("Square PNG, JPEG or WebP, up to {0} KB.", fmtNumber(LOGO_MAX_BYTES / 1024)) }),
              pageLogoHint,
            ),
          ),
          logoMsg,
        ),
        h(
          "fieldset",
          { class: "field" },
          h("legend", { text: tx("Accent color") }),
          h("div", { class: "row" }, picker, code, resetAccent),
          h("p", { class: "hint", text: tx("Buttons, links and highlights.") }),
          pageWarn,
          textWarn,
        ),
      ),
      h("div", {}, field(tx("Support contact"), contact, tx("Shown as \"Need help?\". An e-mail or web address becomes a link."))),
      h("div", { class: "brand-preview-wrap" }, h("p", { class: "small muted", text: tx("Preview") }), preview),
    ),
  );
  const form = card.querySelector("form");
  // Save with its state, in view at the bottom while the form is longer than the window; Restore beside it.
  const restore = h("button", {
    class: "btn",
    type: "button",
    text: tx("Restore the default look"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        if (!(await confirmAction(tx("Remove the name, logo, color and support contact set here? The console goes back to its default look."), tx("Restore"), { danger: false }))) return;
        await save({ name: null, subtitle: null, logo: null, accentColor: null, supportContact: null }, () => route());
      }),
  });
  const actions = saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg, extra: restore });
  form.append(actions.el);
  // Leaving Settings with changes not saved asks first.
  const clean = guardUnsaved(form);
  return card;
}

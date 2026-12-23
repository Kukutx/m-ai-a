// ------------------------------------------------------------------ settings: the installation's theme and sign-in page
import { currentBrand, useBrand } from "../lib/brand.js";
import { LANGS, tx } from "../lib/i18n.js";
import { installationLanguage, languageBar, languageName, versionField, versionTexts } from "../lib/languages.js";
import { THEME_ATTRIBUTE } from "../lib/tokens.js";
import { api, busySubmit, errorNotice, fmtDate, guardUnsaved, h, setBrand } from "../lib/ui.js";
import { advanced, field, row, saveBar, setHint } from "../lib/form.js";
import { refreshSignInCache } from "./brandSettings.js";
import { picture, readout } from "../lib/readout.js";

/** Each theme the product ships, by its name and what it looks like; one this console does not know has its name only. */
const THEMES = () => ({
  "m-ai-a": ["M-AI-A", tx("Teal, gradient buttons, rounded corners.")],
  institutional: [tx("Institutional"), tx("Blue, the device's own fonts, flat buttons, small corners.")],
});

/** "Last saved by … on …", or nothing before the first save. */
function savedLine() {
  const p = h("p", { class: "muted small" });
  return {
    p,
    show(x) {
      p.hidden = !x.updatedAt;
      p.textContent = !x.updatedAt ? "" : x.updatedBy ? tx("Last saved by {0} on {1}.", x.updatedBy, fmtDate(x.updatedAt)) : tx("Last saved on {0}.", fmtDate(x.updatedAt));
    },
  };
}

/** The installation's theme (GET/PATCH /settings/console-theme): both consoles, every organization. */
function themeForm(view) {
  const ro = !view.editable;
  const themes = THEMES();
  const select = h(
    "select",
    { name: "theme", disabled: ro },
    view.themes.map((name) => h("option", { value: name, text: themes[name]?.[0] ?? name, selected: name === view.name })),
  );
  // The names are short enough for any width; the chosen one is described under the list.
  const look = () => [themes[select.value]?.[1], tx("For both consoles and the sign-in page.")].filter(Boolean).join(" ");
  const themeField = field(tx("Theme"), select, look());
  select.addEventListener("change", () => setHint(themeField, look()));
  const saved = savedLine();
  saved.show(view);
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const next = await api("PATCH", "/settings/console-theme", { name: select.value });
            done();
            saved.show(next);
            // The new theme at once: the server writes it on every page from now on.
            if (next.name === view.themes[0]) document.documentElement.removeAttribute(THEME_ATTRIBUTE);
            else document.documentElement.setAttribute(THEME_ATTRIBUTE, next.name);
            useBrand(currentBrand(), "console");
            refreshSignInCache();
            msg.replaceChildren();
            actions?.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    themeField,
    saved.p,
  );
  const actions = ro ? null : saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  form.append(actions?.el ?? msg);
  const done = guardUnsaved(form);
  return form;
}

/** The sign-in page's texts that are written per language, with their names and longest lengths (names are not translated). */
const PAGE_TEXTS = () => ({ title: [tx("Title"), 80], text: [tx("Sentence under the title"), 200], serviceText: [tx("Service line"), 120] });

/**
 * The sign-in page's texts in one more language: the same three fields, each left empty showing the console's own text
 * in that language (or no service line, which has none), with the main text under each to translate from.
 */
function pageVersion(code, saved, main, ro) {
  const fields = Object.entries(PAGE_TEXTS()).map(([key, [label, max]]) => {
    const control = h("input", { value: saved[key] ?? "", maxlength: max, readonly: ro });
    return [key, versionField(code, { label, control, path: `texts.${code}.${key}`, value: () => control.value.trim() || undefined, main: () => main[key].value.trim(), builtIn: key === "serviceText" ? null : tx("Main text: the console's own.") })];
  });
  return {
    el: fields.map(([, v]) => v.el),
    missing: () => fields.filter(([, v]) => v.missing()).length,
    onScreen: () => true,
    refresh: (lang) => fields.forEach(([, v]) => v.refresh(lang)),
    value: () => Object.fromEntries(fields.map(([key, v]) => [key, v.value()]).filter(([, v]) => v !== undefined)),
  };
}

/**
 * The sign-in page's texts and pictures (GET/PATCH /settings/sign-in-page); every one may be left empty. The texts
 * have a language (the installation's until one is chosen) and versions in the console's other languages: a person
 * sees those of their console's language, else the console's own, never two languages on one page.
 */
function signInPageForm(view) {
  const p = view.page;
  const ro = !view.editable;
  // A text's placeholder is the product's own text, which an empty field shows; a picture's is an example of its address.
  const text = (name, max, placeholder) => h("input", { name, value: p[name] ?? "", maxlength: max, readonly: ro, placeholder, "data-placeholder": placeholder && "default" });
  const image = (name) => h("input", { name, value: p[name] ?? "", maxlength: 500, readonly: ro, placeholder: tx("e.g. {0}", { logo: "/images/logo.svg", mascot: "/images/picture.png", background: "/images/background.jpg", serviceLogo: "/images/service-logo.svg", poweredByLogo: "/images/powered-by.svg" }[name] ?? "/images/logo.png"), spellcheck: "false", autocapitalize: "off", class: "mono" });
  // Texts saved before 1.0.52 name no language: they are in the installation's.
  const installed = installationLanguage() ?? "en";
  const mainLanguage = p.language ?? installed;
  const codes = [...new Set([...Object.keys(LANGS), mainLanguage])];
  const language = h("select", { name: "language", disabled: ro }, codes.map((code) => h("option", { value: code, lang: code, text: LANGS[code] ?? languageName(code), selected: code === mainLanguage })));
  const f = {
    title: text("title", 80, tx("Manage your digital assistant")),
    text: text("text", 200, tx("Sign in to set up the assistant and follow its work.")),
    logo: image("logo"),
    logoName: text("logoName", 60),
    mascot: image("mascot"),
    background: image("background"),
    serviceText: text("serviceText", 120),
    serviceLogo: image("serviceLogo"),
    poweredByName: text("poweredByName", 60),
    poweredByLogo: image("poweredByLogo"),
  };
  const bar = languageBar({
    legend: tx("Texts beside the form"),
    main: [
      field(tx("Language of these texts"), language, tx("The language you write the texts below in.")),
      row(field(tx("Title"), f.title), field(tx("Sentence under the title"), f.text)),
      row(field(tx("Service line"), f.serviceText, tx("Under the texts, e.g. whose service this is.")), field(tx("Logo of the service line"), f.serviceLogo)),
    ],
    codes: Object.keys(p.texts ?? {}),
    mainLanguage: () => language.value,
    version: (code) => pageVersion(code, p.texts?.[code] ?? {}, f, ro),
    languages: () => Object.entries(LANGS),
    note: tx("People who open the page in a language with texts here read those; everyone else reads the product's own texts."),
    allAdded: tx("Every language of the console already has texts here."),
    readOnly: ro,
  });
  // A language with its own texts below is not offered for the main texts (its version would never be read).
  const offerLanguages = () => {
    const versions = bar.versions();
    for (const o of language.options) o.disabled = o.value !== language.value && versions.has(o.value);
  };
  for (const type of ["focus", "pointerdown"]) language.addEventListener(type, offerLanguages);
  const saved = savedLine();
  saved.show(view);
  const msg = h("div");
  const form = h(
    "form",
    {
      // Settings: an empty field is the product's own, as the line above them says; none is marked optional.
      "data-all-optional": "",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const body = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim() || null]));
            // Still the installation's language: left unnamed, so the texts follow it.
            body.language = !p.language && language.value === installed ? null : language.value;
            body.texts = versionTexts(bar.versions());
            const next = await api("PATCH", "/settings/sign-in-page", body);
            done();
            saved.show(next);
            // The menu and the tab show the installation's mark where the organization has none: draw them again.
            setBrand({ ...currentBrand(), page: next.page }, "console");
            refreshSignInCache();
            msg.replaceChildren();
            actions?.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
            bar.reveal(form.querySelector("[aria-invalid=true]"));
          }
        }),
    },
    h("p", { class: "muted", text: tx("Texts and pictures beside the sign-in form. Empty: the product's own. A picture is an address on this server, for example /images/logo.png.") }),
    bar.el,
    row(field(tx("Logo above the texts"), f.logo), field(tx("Name beside the logo"), f.logoName, tx("Also read out in place of the logo."), tx("Where an organization set no name or logo of its own, the console's menu and browser tab show this logo and name."))),
    // The page's extras, which most installations leave as they are.
    advanced(
      row(field(tx("Picture beside the form"), f.mascot, tx("Shown on computers and tablets, small on phones.")), field(tx("Background beside the form"), f.background, tx("Fills the panel beside the form when there is no picture; on computers only."))),
      row(field(tx("\"Powered by\" name"), f.poweredByName), field(tx("\"Powered by\" logo"), f.poweredByLogo)),
    ),
    saved.p,
  );
  const actions = ro ? null : saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  form.append(actions?.el ?? msg);
  // Tab names and counts follow the form: the main texts, their language and each version's fields.
  form.addEventListener("input", () => bar.refresh());
  form.addEventListener("change", () => bar.refresh());
  const done = guardUnsaved(form);
  return form;
}

/**
 * The installation's look: its theme and its sign-in page, a card each with its own Save (1.0.55: one Save per card).
 * One for the whole server; read-only when the operator of a shared server sets it (platform API).
 */
export function appearanceCards(theme, page) {
  const byOperator = (x) => (!x.editable ? h("p", { class: "notice small", text: tx("Set by the operator of this server.") }) : null);
  return [
    h("section", { class: "card set-theme", "aria-labelledby": "theme-title" }, h("h2", { id: "theme-title", text: tx("Theme") }), byOperator(theme), theme.editable ? themeForm(theme) : themeReadout(theme)),
    h("section", { class: "card set-signin", "aria-labelledby": "signin-title" }, h("h2", { id: "signin-title", text: tx("Sign-in page") }), byOperator(page), page.editable ? signInPageForm(page) : signInReadout(page)),
  ];
}

/** The theme as text, where the operator of the server sets it. */
function themeReadout(view) {
  const saved = savedLine();
  saved.show(view);
  return [readout([[tx("Theme"), THEMES()[view.name]?.[0] ?? view.name]]), saved.p];
}

/** The sign-in page's texts and pictures as text and pictures, where the operator sets them; empty ones are the product's own. */
function signInReadout(view) {
  const p = view.page;
  const named = (code) => LANGS[code] ?? languageName(code);
  const texts = p.title || p.text || p.serviceText;
  const saved = savedLine();
  saved.show(view);
  return [
    readout([
      [tx("Language of these texts"), texts ? named(p.language ?? installationLanguage() ?? "en") : null],
      [tx("Title"), p.title],
      [tx("Sentence under the title"), p.text],
      [tx("Service line"), p.serviceText],
      [tx("Logo of the service line"), picture(p.serviceLogo)],
      // Each other language's texts, readable as the main ones: its title, the sentence and the service line under it.
      ...Object.entries(p.texts ?? {}).map(([code, t]) => {
        const lines = [t?.title, t?.text, t?.serviceText].filter(Boolean).map((text, i) => h("div", { class: i ? "muted" : "", lang: code, text }));
        return [tx("Texts in {0}", named(code)), lines.length ? lines : null];
      }),
      [tx("Logo above the texts"), picture(p.logo, { alt: p.logoName })],
      [tx("Name beside the logo"), p.logoName],
      [tx("Picture beside the form"), picture(p.mascot)],
      [tx("Background beside the form"), picture(p.background)],
      [tx("\"Powered by\" name"), p.poweredByName],
      [tx("\"Powered by\" logo"), picture(p.poweredByLogo, { alt: p.poweredByName })],
    ]),
    saved.p,
  ];
}

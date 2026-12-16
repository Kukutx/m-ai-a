// ------------------------------------------------------------------ settings: the installation's theme and sign-in page
import { currentBrand, useBrand } from "../lib/brand.js";
import { LANGS, tx } from "../lib/i18n.js";
import { installationLanguage, languageBar, languageName, versionField, versionTexts } from "../lib/languages.js";
import { THEME_ATTRIBUTE } from "../lib/tokens.js";
import { api, busySubmit, errorNotice, field, fmtDate, guardUnsaved, h, notice, setBrand } from "../lib/ui.js";
import { refreshSignInCache } from "./brandSettings.js";

/** What each theme the product ships looks like; a theme this console does not know is shown by its name. */
const THEME_LABELS = () => ({
  "m-ai-a": tx("M-AI-A: teal, gradient buttons, rounded corners"),
  institutional: tx("Institutional: blue, the device's own fonts, flat buttons, small corners"),
});

const IMAGE_HINT = () => tx("An address on this server that starts with /, such as /images/logo.png. Empty: none.");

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
  const labels = THEME_LABELS();
  const select = h(
    "select",
    { name: "theme", disabled: ro },
    view.themes.map((name) => h("option", { value: name, text: labels[name] ?? name, selected: name === view.name })),
  );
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
            msg.replaceChildren(notice(tx("Saved.")));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(tx("Theme"), select, tx("Colours, fonts, corners and buttons of both consoles and of the sign-in page. An organization's own colour stays on top of it.")),
    saved.p,
    msg,
    ro ? null : h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })),
  );
  const done = guardUnsaved(form);
  return form;
}

/** The sign-in page's texts that are written per language, with their names and longest lengths (names are not translated). */
const PAGE_TEXTS = () => ({ title: [tx("Title"), 80], text: [tx("Sentence under the title"), 200], serviceText: [tx("Service line"), 120] });

/**
 * The sign-in page's texts in one more language: the same three fields, each left empty showing the console's own text
 * in that language (or no service line), with the main text under each to translate from.
 */
function pageVersion(code, saved, main, ro) {
  const fields = Object.entries(PAGE_TEXTS()).map(([key, [label, max]]) => {
    const control = h("input", { value: saved[key] ?? "", maxlength: max, readonly: ro });
    return [key, versionField(code, { label, control, path: `texts.${code}.${key}`, value: () => control.value.trim() || undefined, main: () => main[key].value.trim(), builtIn: tx("Main text: the console's own.") })];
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
  const text = (name, max, placeholder) => h("input", { name, value: p[name] ?? "", maxlength: max, readonly: ro, placeholder });
  const image = (name) => h("input", { name, value: p[name] ?? "", maxlength: 500, readonly: ro, placeholder: "/…", spellcheck: "false", autocapitalize: "off", class: "mono" });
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
      field(tx("Language of these texts"), language, tx("The language you write them in. A person whose console is in another language reads the texts of that language below, else the console's own.")),
      h("div", { class: "two" }, field(tx("Title"), f.title), field(tx("Sentence under the title"), f.text)),
      field(tx("Service line"), f.serviceText, tx("Under the texts, e.g. whose service this is.")),
    ],
    codes: Object.keys(p.texts ?? {}),
    mainLanguage: () => language.value,
    version: (code) => pageVersion(code, p.texts?.[code] ?? {}, f, ro),
    languages: () => Object.entries(LANGS),
    note: tx("People whose console is in a language with texts here read them; the others, and each text left empty, read the console's own texts in their language."),
    allAdded: tx("Every language of the console already has texts here."),
  });
  language.addEventListener("change", () => bar.refresh());
  // A language with its own texts below is not offered for the main texts (its version would never be read).
  const offerLanguages = () => {
    const versions = bar.versions();
    for (const o of language.options) o.disabled = o.value !== language.value && versions.has(o.value);
  };
  for (const type of ["focus", "pointerdown"]) language.addEventListener(type, offerLanguages);
  for (const key of Object.keys(PAGE_TEXTS())) f[key].addEventListener("input", () => bar.refresh());
  const saved = savedLine();
  saved.show(view);
  const msg = h("div");
  const form = h(
    "form",
    {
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
            msg.replaceChildren(notice(tx("Saved.")));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
            bar.reveal(form.querySelector("[aria-invalid=true]"));
          }
        }),
    },
    h("p", { class: "muted", text: tx("What the sign-in page shows beside the form. Empty fields keep the product's own text, or show nothing; without a picture the form and the texts stand side by side in the middle.") }),
    bar.el,
    h("div", { class: "two" }, field(tx("Logo above the texts"), f.logo, IMAGE_HINT()), field(tx("Name beside the logo"), f.logoName, tx("Also read out in place of the logo. Where an organization set no name or logo of its own, the console's menu and browser tab show this logo and name."))),
    h("div", { class: "two" }, field(tx("Picture beside the form"), f.mascot, tx("Shown on computers and tablets, small on phones, with a greeting.")), field(tx("Page background"), f.background, tx("Light pages only; the dark theme leaves it out."))),
    h("div", { class: "two" }, field(tx("Logo of the service line"), f.serviceLogo, IMAGE_HINT()), h("div")),
    h("div", { class: "two" }, field(tx("\"Powered by\" name"), f.poweredByName), field(tx("\"Powered by\" logo"), f.poweredByLogo, IMAGE_HINT())),
    saved.p,
    msg,
    ro ? null : h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })),
  );
  const done = guardUnsaved(form);
  return form;
}

/**
 * The installation's look: its theme and its sign-in page. One for the whole server; read-only when the operator of
 * a shared server sets it (platform API).
 */
export function appearanceCard(theme, page) {
  return h(
    "section",
    { class: "card", "aria-labelledby": "appearance-title" },
    h("h2", { id: "appearance-title", text: tx("Theme and sign-in page") }),
    !theme.editable || !page.editable ? h("p", { class: "notice small", text: tx("Set by the operator of this server.") }) : null,
    themeForm(theme),
    h("h3", { class: "card-part", text: tx("Sign-in page") }),
    signInPageForm(page),
  );
}

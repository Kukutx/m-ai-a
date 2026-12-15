// ------------------------------------------------------------------ settings: the installation's theme and sign-in page
import { currentBrand, useBrand } from "../lib/brand.js";
import { tx } from "../lib/i18n.js";
import { THEME_ATTRIBUTE } from "../lib/tokens.js";
import { api, busySubmit, errorNotice, field, fmtDate, guardUnsaved, h, notice } from "../lib/ui.js";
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

/** The sign-in page's texts and pictures (GET/PATCH /settings/sign-in-page); every one may be left empty. */
function signInPageForm(view) {
  const p = view.page;
  const ro = !view.editable;
  const text = (name, max, placeholder) => h("input", { name, value: p[name] ?? "", maxlength: max, readonly: ro, placeholder });
  const image = (name) => h("input", { name, value: p[name] ?? "", maxlength: 500, readonly: ro, placeholder: "/…", spellcheck: "false", autocapitalize: "off", class: "mono" });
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
            const next = await api("PATCH", "/settings/sign-in-page", body);
            done();
            saved.show(next);
            refreshSignInCache();
            msg.replaceChildren(notice(tx("Saved.")));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("p", { class: "muted", text: tx("What the sign-in page shows beside the form. Empty fields keep the product's own text, or show nothing; without a picture the form and the texts stand side by side in the middle.") }),
    h("div", { class: "two" }, field(tx("Title"), f.title), field(tx("Sentence under the title"), f.text)),
    h("div", { class: "two" }, field(tx("Logo above the texts"), f.logo, IMAGE_HINT()), field(tx("Name beside the logo"), f.logoName, tx("Also read out in place of the logo."))),
    h("div", { class: "two" }, field(tx("Picture beside the form"), f.mascot, tx("Shown on computers and tablets, small on phones, with a greeting.")), field(tx("Page background"), f.background, tx("Light pages only; the dark theme leaves it out."))),
    h("div", { class: "two" }, field(tx("Service line"), f.serviceText, tx("Under the texts, e.g. whose service this is.")), field(tx("Logo of the service line"), f.serviceLogo, IMAGE_HINT())),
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

// ------------------------------------------------------------------ settings: vendor details (one set for the installation)
import { LANG, tx } from "../lib/i18n.js";
import { api, busySubmit, errorNotice, fmtDate, guardUnsaved, h } from "../lib/ui.js";
import { field, narrow, row, saveBar, setHint } from "../lib/form.js";
import { readout } from "../lib/readout.js";

/** A country by its name in the console's language (the code when the browser has no name for it). */
function countryName(code) {
  try {
    return new Intl.DisplayNames([LANG], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Who supplies and runs this installation (GET/PATCH /settings/vendor); read-only when a platform operator sets it. */
export function vendorCard(view) {
  const v = view.vendor;
  if (!view.editable) return vendorReadout(view);
  const text = (name, max, placeholder) => h("input", { name, value: v[name] ?? "", maxlength: max, placeholder });
  const f = {
    legalName: text("legalName", 200, tx("e.g. Example S.r.l.")),
    // Its form in the hint, whole on a phone too, where a placeholder is cut: no placeholder to say it again.
    address: text("address", 500),
    privacyContact: text("privacyContact", 300, tx("e.g. dpo@example.com")),
    securityContact: text("securityContact", 300, tx("e.g. {0}", "security@example.com")),
    supportPeriodMonths: h("input", { name: "supportPeriodMonths", type: "number", min: 1, max: 600, step: 1, inputmode: "numeric", value: v.supportPeriodMonths ?? "" }),
    // Its hint says what it can be: no placeholder to say it again.
    hostingProvider: text("hostingProvider", 200),
    // The server's list, each marked when in the EU, by name in the console's language.
    hostingCountry: h(
      "select",
      { name: "hostingCountry" },
      h("option", { value: "", text: tx("Not set") }),
      [...view.countries]
        .map((c) => ({ ...c, name: countryName(c.code) }))
        .sort((a, b) => a.name.localeCompare(b.name, LANG))
        .map((c) => h("option", { value: c.code, text: c.eu ? `${c.name} · ${tx("EU")}` : c.name, selected: c.code === v.hostingCountry })),
    ),
  };
  const eu = new Map(view.countries.map((c) => [c.code, c.eu]));
  const countryField = field(tx("Hosting country"), f.hostingCountry);
  const showCountry = () => {
    const code = f.hostingCountry.value;
    setHint(
      countryField,
      !code
        ? tx("Not set: models on your own network count as region not known.")
        : eu.get(code)
          ? tx("In the European Union: models on your own network count as processing data in the EU.")
          : tx("Outside the European Union: models on your own network count as processing data outside the EU."),
    );
  };
  f.hostingCountry.addEventListener("change", showCountry);
  showCountry();
  const saved = h("p", { class: "muted small" });
  const showSaved = (x) => {
    saved.hidden = !x.updatedAt;
    saved.textContent = !x.updatedAt ? "" : x.updatedBy ? tx("Last saved by {0} on {1}.", x.updatedBy, fmtDate(x.updatedAt)) : tx("Last saved on {0}.", fmtDate(x.updatedAt));
  };
  showSaved(view);
  const msg = h("div");
  const form = h(
    "form",
    {
      // Settings: a field stays empty until it is known, as the line above them says; none is marked optional.
      "data-all-optional": "",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const value = (el) => el.value.trim() || null;
          try {
            const next = await api("PATCH", "/settings/vendor", {
              legalName: value(f.legalName),
              address: value(f.address),
              privacyContact: value(f.privacyContact),
              securityContact: value(f.securityContact),
              supportPeriodMonths: f.supportPeriodMonths.value ? Number(f.supportPeriodMonths.value) : null,
              hostingProvider: value(f.hostingProvider),
              hostingCountry: f.hostingCountry.value || null,
            });
            done();
            showSaved(next);
            msg.replaceChildren();
            actions.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    // The form has no «(optional)» marks (data-all-optional): said once, in sight, under what the form is for (GOV.UK),
    // the two lines together as a help line and its text.
    h(
      "div",
      { class: "help-block" },
      h("p", { class: "muted", text: tx("Who supplies and runs this installation, for privacy and tender documents.") }),
      h("p", { class: "muted small help-text", text: tx("Every field is optional: leave one empty until you know it. One set for the whole server.") }),
    ),
    row(field(tx("Legal name"), f.legalName), field(tx("Registered address"), f.address, tx("Street, postcode, town, country."))),
    row(
      field(tx("Data protection officer or privacy contact"), f.privacyContact, tx("A name, an e-mail address or a page.")),
      field(tx("Security contact"), f.securityContact, tx("An e-mail address or an https:// page where people report a vulnerability. Published in security.txt and on the page /security.")),
    ),
    // Where the server runs, side by side: who hosts it and in which country.
    row(field(tx("Hosting provider"), f.hostingProvider, tx("Who hosts the server: a cloud provider, a data centre or the organization itself.")), countryField),
    narrow(field(tx("Support period (months)"), f.supportPeriodMonths, tx("Security updates for each version."))),
    saved,
  );
  const actions = saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  form.append(actions.el);
  const done = guardUnsaved(form);
  // A named region, so assistive technology (and tests) find it by its title.
  return h("section", { class: "card set-vendor", "aria-labelledby": "vendor-title" }, h("h2", { id: "vendor-title", text: tx("Vendor details") }), form);
}

/** The vendor details as text, where the operator of the server sets them: what each says, the empty ones left out. */
function vendorReadout(view) {
  const v = view.vendor;
  const country = view.countries.find((c) => c.code === v.hostingCountry);
  const saved = h("p", { class: "muted small", hidden: !view.updatedAt, text: !view.updatedAt ? "" : view.updatedBy ? tx("Last saved by {0} on {1}.", view.updatedBy, fmtDate(view.updatedAt)) : tx("Last saved on {0}.", fmtDate(view.updatedAt)) });
  return h(
    "section",
    { class: "card set-vendor", "aria-labelledby": "vendor-title" },
    h("h2", { id: "vendor-title", text: tx("Vendor details") }),
    h("p", { class: "muted", text: tx("Who supplies and runs this installation, for privacy and tender documents.") }),
    h("p", { class: "notice small", text: tx("Set by the operator of this server.") }),
    readout([
      [tx("Legal name"), v.legalName],
      [tx("Registered address"), v.address],
      [tx("Data protection officer or privacy contact"), v.privacyContact],
      [tx("Security contact"), v.securityContact],
      [tx("Hosting provider"), v.hostingProvider],
      [tx("Hosting country"), country ? (country.eu ? `${countryName(country.code)} · ${tx("EU")}` : countryName(country.code)) : v.hostingCountry],
      [tx("Support period (months)"), v.supportPeriodMonths ? String(v.supportPeriodMonths) : null],
    ]),
    saved,
  );
}

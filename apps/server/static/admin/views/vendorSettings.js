// ------------------------------------------------------------------ settings: vendor details (one set for the installation)
import { LANG, tx } from "../lib/i18n.js";
import { api, busySubmit, errorNotice, fmtDate, guardUnsaved, h, notice } from "../lib/ui.js";
import { field, narrow, row, setHint } from "../lib/form.js";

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
  const ro = !view.editable;
  const text = (name, max, placeholder) => h("input", { name, value: v[name] ?? "", maxlength: max, readonly: ro, placeholder });
  const f = {
    legalName: text("legalName", 200, tx("e.g. Example S.r.l.")),
    // Its format in the hint: in grey in the box it read as an address already there.
    address: text("address", 500),
    privacyContact: text("privacyContact", 300, tx("e.g. dpo@example.com")),
    securityContact: text("securityContact", 300, tx("e.g. {0}", "security@example.com")),
    supportPeriodMonths: h("input", { name: "supportPeriodMonths", type: "number", min: 1, max: 600, step: 1, inputmode: "numeric", value: v.supportPeriodMonths ?? "", readonly: ro }),
    // Its hint says what it can be: no placeholder to say it again.
    hostingProvider: text("hostingProvider", 200),
    // The server's list, each marked when in the EU, by name in the console's language.
    hostingCountry: h(
      "select",
      { name: "hostingCountry", disabled: ro },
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
      // Every field may stay empty until it is known: said once, in a line at the top (GOV.UK), none marked one by one.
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
            msg.replaceChildren(notice(tx("Saved.")));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("p", { class: "muted", style: "margin-top:0", text: tx("Who supplies and runs this installation, for privacy and tender documents.") }),
    h("p", { class: "small muted", text: tx("All fields are optional: leave one empty until you know it. One set for the whole server.") }),
    ro ? h("p", { class: "notice small", text: tx("Set by the operator of this server.") }) : null,
    row(field(tx("Legal name"), f.legalName), field(tx("Registered address"), f.address, tx("Street and number, postcode, town, country."))),
    row(
      field(tx("Data protection officer or privacy contact"), f.privacyContact, tx("A name, an e-mail address or a page.")),
      field(tx("Security contact"), f.securityContact, tx("An e-mail address or an https:// page where people report a vulnerability.")),
    ),
    // Where the server runs, side by side: who hosts it and in which country.
    row(field(tx("Hosting provider"), f.hostingProvider, tx("Who hosts the server: a cloud provider, a data centre or the organization itself.")), countryField),
    narrow(field(tx("Support period (months)"), f.supportPeriodMonths, tx("Security updates for each version."))),
    saved,
    msg,
    ro ? null : h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })),
  );
  const done = guardUnsaved(form);
  // A named region, so assistive technology (and tests) find it by its title.
  return h("section", { class: "card set-vendor", "aria-labelledby": "vendor-title" }, h("h2", { id: "vendor-title", text: tx("Vendor details") }), form);
}

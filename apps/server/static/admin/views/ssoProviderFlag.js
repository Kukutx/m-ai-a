// ------------------------------------------------------------------ single sign-on: a provider that never says an address is verified
// Two calls for the single sign-on form (ssoCard in views/team.js): the switch with its hint, after «Create accounts on
// first sign-in», and its value in the PUT /v1/admin/sso body. Off by default; only an Owner changes it, like the rest
// of the form (read-only for the others).
import { check } from "../lib/form.js";
import { tx } from "../lib/i18n.js";
import { h } from "../lib/ui.js";

const NAME = "providerOmitsEmailVerified";

/** The switch with its hint; `sso` as GET /v1/admin/sso gives it (a server before 1.0.56 sends no value: off). */
export function providerFlagField(sso) {
  return check(
    h("input", { type: "checkbox", name: NAME, checked: sso?.providerOmitsEmailVerified === true }),
    tx("The provider never marks e-mail addresses as verified"),
    tx("Tick only if so: invitations are then linked by the address alone."),
    tx("Most providers say whether a person's e-mail address is verified (the email_verified claim), and an invitation is linked, or an account created on first sign-in, only through a verified one. Some never say it: tick this for them, and their addresses count as verified. An address the provider says is not verified never counts. Only the token of the sign-in is read for this, not the provider's userinfo. People who already signed in are not affected."),
  );
}

/** The PUT /v1/admin/sso body with the switch's value from `form`; without the switch there, the body as it is (the saved value stays). */
export function withProviderFlag(body, form) {
  const box = form.querySelector(`input[name="${NAME}"]`);
  return box ? { ...body, [NAME]: box.checked } : body;
}

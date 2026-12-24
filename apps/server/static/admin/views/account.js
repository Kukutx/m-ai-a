// ------------------------------------------------------------------ my account
// The signed-in person's own sign-in: password, second factor, recovery codes and sessions; their alerts on this computer.
import { isPerson, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { route } from "../lib/nav.js";
import { browserName, loadWebAuthn, passkeyCancelText, passkeyNameForm, passkeysAvailable, recoveryCodesPanel, signInErrorText, totpSetupPanel } from "../lib/signin.js";
import { cookieSession } from "../lib/session.js";
import { ApiError, announce, api, busySubmit, errorNotice, fmtDate, h, headRow, modal, notice, safely, rowAction } from "../lib/ui.js";
import { check, field, row } from "../lib/form.js";
import { toast } from "../lib/saving.js";
import { adoptBrowserName, nameForm } from "./inbox.js";
import { alertsPanel, answers } from "../lib/alerts.js";
import { reminderSwitch } from "../lib/reminders.js";

/** On the browser's console session, a person with an authenticator app confirms with a code: the password alone is not enough. */
const codeOnly = (sec) => !!sec.totp && !!cookieSession();

/** An error in words: the sign-in reasons first, then the console's usual texts. */
const errorBox = (err, form) => {
  const text = err instanceof ApiError ? (signInErrorText(err) ?? (err.details?.reason === "step_up" ? tx("The current password or code is wrong.") : null)) : passkeyCancelText(err);
  return text ? notice(text, true) : errorNotice(err, form);
};

const passwordInput = (autocomplete, name) => h("input", { type: "password", name, autocomplete, required: true, maxlength: 1024, spellcheck: "false", autocapitalize: "off" });

export async function account(main) {
  if (!isPerson()) {
    main.append(h("div", { class: "card" }, notice(tx("You are signed in with an admin key: it has no account of its own."))));
    return;
  }
  const [sec] = await Promise.all([api("GET", "/me/security"), adoptBrowserName()]);
  // The provider's staff answer no visitor.
  if (me.type === "user") main.append(visitorNameCard());
  // Alerts on this computer (1.0.55), for people who answer requests.
  if (answers()) main.append(h("div", { class: "card" }, h("h2", { text: tx("Alerts on this device") }), alertsPanel()));
  // The e-mail reminder is the person's, wherever they sign in (shown only where the server sends e-mail).
  if (answers()) main.append(reminderSwitch({ card: true }));
  if (sec.password && sec.localPasswords) {
    main.append(passwordCard(sec), factorCard(sec));
  } else {
    main.append(h("div", { class: "card" }, h("h2", { text: tx("Password and two-step verification") }), h("p", { text: tx("Your organization's sign-in service handles your password and two-step verification.") })));
  }
  main.append(sessionsCard(sec));
}

/**
 * Asks for the current password, or a code from the authenticator app, before a change to the second
 * factor; then runs `action` with it. The dialog shows what the server answers.
 */
function withStepUp(sec, title, action) {
  const strict = codeOnly(sec);
  const current = passwordInput("current-password", "current");
  const code = h("input", { name: "code", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 7, spellcheck: "false" });
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          // Nothing to check: say so here, without spending one of the person's tries.
          if (strict && !code.value.trim()) return msg.replaceChildren(notice(tx("The code must have 6 digits."), true));
          if (!current.value && !code.value.trim()) return msg.replaceChildren(notice(tx("Enter your current password, or a code from your authenticator app."), true));
          const proof = current.value && !strict ? { current: current.value } : { code: code.value.trim() };
          try {
            await action(proof, dlg);
          } catch (err) {
            msg.replaceChildren(errorBox(err, form));
          }
        }),
    },
    strict ? null : field(tx("Current password"), current),
    sec.totp ? field(strict ? tx("Code from your authenticator app") : tx("Or a code from your authenticator app"), code) : null,
    msg,
    h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit", text: tx("Continue") })),
  );
  current.required = !sec.totp;
  const dlg = modal(title, form);
  dlg.classList.add("narrow");
  (strict ? code : current).focus();
  return dlg;
}

/**
 * The name people see when this person answers in the Inbox (1.0.51: here, no longer beside every reply; 1.0.54: the
 * same form in a dialog from a conversation). Kept with the account, so the same on every device.
 */
function visitorNameCard() {
  return h("div", { class: "card" }, h("h2", { text: tx("Your name in replies") }), nameForm());
}

function passwordCard(sec) {
  const strict = codeOnly(sec);
  const current = passwordInput("current-password", "current");
  const code = h("input", { name: "code", autocomplete: "one-time-code", inputmode: "numeric", maxlength: 7, spellcheck: "false", required: true });
  const next = passwordInput("new-password", "password");
  const again = passwordInput("new-password", "again");
  const msg = h("div");
  const showTyped = () => [current, next, again].forEach((i) => (i.type = box.checked ? "text" : "password"));
  const box = h("input", { type: "checkbox", onchange: showTyped });
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          if (next.value !== again.value) return msg.replaceChildren(notice(tx("The two passwords are not the same."), true));
          try {
            await api("PUT", "/me/password", { current: current.value, password: next.value, ...(strict ? { code: code.value.trim() } : {}) });
            form.reset();
            // reset() unticks «Show password» without a change event: the fields hide what is typed again.
            showTyped();
            msg.replaceChildren(notice(tx("Password changed. Your other sessions were signed out.")));
            announce(tx("Password changed."));
          } catch (err) {
            msg.replaceChildren(errorBox(err, form));
          }
        }),
    },
    field(tx("Current password"), current),
    strict ? field(tx("Code from your authenticator app"), code) : null,
    row(field(tx("New password"), next, tx("15 to 128 characters. A sentence you remember works well.")), field(tx("Repeat the password"), again)),
    check(box, tx("Show password")),
    msg,
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Change password") })),
  );
  return h("div", { class: "card" }, h("h2", { text: tx("Password") }), form);
}

function factorCard(sec) {
  const missing = sec.secondFactorRequired && !sec.secondFactors.length;
  // Owners and admins keep their last factor: no Remove for it. Nor for the provider's staff: the provider's console asks for one.
  const factorCount = (sec.totp ? 1 : 0) + sec.passkeys.length;
  const keepLast = (sec.secondFactorRequired || me.type === "operator") && factorCount === 1;
  const showCodes = (codes, dlg) => {
    const body = dlg.querySelector(".dlg-body");
    body.replaceChildren(recoveryCodesPanel(codes, me.email, () => (dlg.close(), route())));
  };
  const setUp = () =>
    withStepUp(sec, sec.totp ? tx("Replace the authenticator app") : tx("Set up an authenticator app"), async (proof, dlg) => {
      const setup = await api("POST", "/me/totp", proof);
      const { panel, focus } = totpSetupPanel(setup, async (code) => {
        const r = await api("POST", "/me/totp/confirm", { code });
        toast(tx("Authenticator app set up. Your other sessions were signed out."));
        if (r.recoveryCodes?.length) return showCodes(r.recoveryCodes, dlg);
        dlg.close();
        route();
      });
      dlg.querySelector(".dlg-body").replaceChildren(panel);
      focus();
    });
  const remove = () =>
    withStepUp(sec, tx("Remove the authenticator app"), async (proof, dlg) => {
      await api("DELETE", "/me/totp", proof);
      dlg.close();
      toast(tx("Authenticator app removed."));
      route();
    });
  const newCodes = () =>
    withStepUp(sec, tx("Make new recovery codes"), async (proof, dlg) => {
      const r = await api("POST", "/me/recovery-codes", proof);
      showCodes(r.codes, dlg);
    });
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Two-step verification") }),
    missing
      ? notice(
          sec.secondFactorDueAt ? tx("Owners and admins must use two-step verification when they sign in with a password. Set it up by {0}.", fmtDate(sec.secondFactorDueAt)) : tx("Owners and admins must use two-step verification when they sign in with a password."),
          true,
        )
      : null,
    h(
      "div",
      { class: "row", style: "justify-content:space-between" },
      h("div", {}, h("strong", { text: tx("Authenticator app") }), h("div", { class: "small muted", text: sec.totp ? tx("On since {0}", fmtDate(sec.totp.confirmedAt)) : tx("Not set up") })),
      h(
        "div",
        { class: "row" },
        h("button", { class: `btn${sec.totp ? "" : " primary"}`, type: "button", text: sec.totp ? tx("Replace") : tx("Set up"), onclick: setUp }),
        // Owners and admins keep their last second factor: no Remove for it.
        sec.totp && !keepLast ? h("button", { class: "btn danger", type: "button", text: tx("Remove"), onclick: remove }) : null,
      ),
    ),
    passkeysPart(sec, keepLast, showCodes),
    sec.secondFactors.length
      ? h(
          "div",
          { class: "row", style: "justify-content:space-between;margin-top:16px" },
          h("div", {}, h("strong", { text: tx("Recovery codes") }), h("div", { class: "small muted", text: plural(sec.recoveryCodesLeft, tx("{0} recovery code left", sec.recoveryCodesLeft), tx("{0} recovery codes left", sec.recoveryCodesLeft)) })),
          h("button", { class: "btn", type: "button", text: tx("Make new recovery codes"), onclick: newCodes }),
        )
      : null,
  );
}

/** The person's passkeys: add (after a step-up), rename, remove. */
function passkeysPart(sec, keepLast, showCodes) {
  const add = () =>
    withStepUp(sec, tx("Add a passkey"), async (proof, dlg) => {
      const optionsJSON = await api("POST", "/me/passkeys/options", proof);
      const { form, focus } = passkeyNameForm(async (name) => {
        const { startRegistration } = await loadWebAuthn();
        const response = await startRegistration({ optionsJSON });
        const r = await api("POST", "/me/passkeys", { response, name });
        toast(tx("Passkey added. Your other sessions were signed out."));
        if (r.recoveryCodes?.length) return showCodes(r.recoveryCodes, dlg);
        dlg.close();
        route();
      });
      dlg.querySelector(".dlg-body").replaceChildren(form);
      focus();
    });
  const rename = (p) => {
    const name = h("input", { name: "name", maxlength: 64, required: true, value: p.name });
    const msg = h("div");
    const form = h(
      "form",
      {
        onsubmit: (e) =>
          busySubmit(e, async () => {
            try {
              await api("PATCH", `/me/passkeys/${p.id}`, { name: name.value.trim() });
              dlg.close();
              route();
            } catch (err) {
              msg.replaceChildren(errorBox(err, form));
            }
          }),
      },
      field(tx("Name of this passkey"), name),
      msg,
      h("div", { class: "row end" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })),
    );
    const dlg = modal(tx("Rename passkey"), form);
    dlg.classList.add("narrow");
    name.select();
  };
  const remove = (p) =>
    withStepUp(sec, tx("Remove passkey {0}", p.name), async (proof, dlg) => {
      await api("DELETE", `/me/passkeys/${p.id}`, proof);
      dlg.close();
      toast(tx("Passkey removed."));
      route();
    });
  return h(
    "div",
    { style: "margin-top:16px" },
    h(
      "div",
      { class: "row", style: "justify-content:space-between" },
      h("div", {}, h("strong", { text: tx("Passkeys") }), h("div", { class: "small muted", text: sec.passkeys.length ? plural(sec.passkeys.length, tx("{0} passkey", sec.passkeys.length), tx("{0} passkeys", sec.passkeys.length)) : tx("None yet") })),
      passkeysAvailable()
        ? h("button", { class: "btn", type: "button", text: tx("Add a passkey"), onclick: add })
        : h("span", { class: "small muted", text: tx("Passkeys need the console on an https:// address.") }),
    ),
    sec.passkeys.map((p) =>
      h(
        "div",
        { class: "row", style: "justify-content:space-between;margin-top:8px;padding-left:12px" },
        h("div", {}, h("span", { dir: "auto", text: p.name }), h("div", { class: "small muted", text: p.lastUsedAt ? tx("Added {0}, last used {1}", fmtDate(p.createdAt), fmtDate(p.lastUsedAt)) : tx("Added {0}", fmtDate(p.createdAt)) })),
        h(
          "div",
          { class: "row row-acts" },
          rowAction("edit", tx("Rename"), { onclick: () => rename(p) }),
          keepLast ? null : rowAction("trash", tx("Remove"), { danger: true, onclick: () => remove(p) }),
        ),
      ),
    ),
  );
}

function sessionsCard(sec) {
  const how = (s) => (s.method === "sso" ? tx("Single sign-on") : s.factor === "totp" ? tx("Password and authenticator app") : s.factor === "passkey" ? tx("Password and passkey") : s.factor === "recovery" ? tx("Password and recovery code") : tx("Password"));
  const rows = sec.sessions.map((s) =>
    h(
      "tr",
      { "data-id": s.id },
      h("td", { "data-label": tx("Signed in with") }, how(s), s.current ? h("span", { class: "badge ok", style: "margin-left:8px", text: tx("this session") }) : null),
      h("td", { class: "small", "data-label": tx("Started"), text: fmtDate(s.createdAt) }),
      h("td", { class: "small", "data-label": tx("Last seen"), text: fmtDate(s.lastSeenAt) }),
      h("td", { class: "small", "data-label": tx("Address"), text: s.ip ?? "—" }),
      h("td", { class: "small", "data-label": tx("Browser"), title: s.userAgent ?? "", text: browserName(s.userAgent) }),
    ),
  );
  const others = sec.sessions.filter((s) => !s.current).length;
  return h(
    "div",
    { class: "card" },
    h("h2", { text: tx("Sessions") }),
    h("table", { class: "stacked" }, headRow(tx("Signed in with"), tx("Started"), tx("Last seen"), tx("Address"), tx("Browser")), h("tbody", {}, rows)),
    others
      ? h(
          "div",
          { class: "row", style: "margin-top:12px" },
          h("button", {
            class: "btn",
            type: "button",
            text: tx("Sign out other sessions"),
            onclick: safely(async () => {
              const r = await api("DELETE", "/me/sessions");
              toast(plural(r.ended, tx("{0} other session signed out.", r.ended), tx("{0} other sessions signed out.", r.ended)));
              route();
            }),
          }),
        )
      : null,
  );
}

// ------------------------------------------------------------------ team and sign-in
import { registering } from "../lib/alerts.js";
import { isOwner, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { address, api, busySubmit, changedWhileSaving, confirmAction, copyButton, csv, deleteItem, errorNotice, fmtDate, fmtDateTwoLines, guardUnsaved, h, headRow, icon, modal, NOT_SIGN_IN, notice, ownerNote, platformRoleName, readOnly, roleName, safely, secretInput, showError, helpLine, formActions, ask, rowAction, rowMenu } from "../lib/ui.js";
import { toast } from "../lib/saving.js";
import { route } from "../lib/nav.js";
import { check, field, row, saveBar, setHint } from "../lib/form.js";
import { onIdentityChange } from "../lib/session.js";
import { providerFlagField, withProviderFlag } from "./ssoProviderFlag.js";

const ROLES = [
  ["owner", tx("Owner: everything, including other owners")],
  ["admin", tx("Admin: everything except owner-only actions")],
  ["editor", tx("Editor: maintain knowledge")],
  ["analyst", tx("Analyst: conversations, exports and insights")],
  ["agent", tx("Agent: read and answer conversations")],
  ["viewer", tx("Viewer: statistics only, no conversations")],
];
/** What each role may do, under the role chosen (the list shows the names alone, GOV.UK's select guidance). */
const ROLE_SCOPE = () => ({
  owner: tx("Everything, including other owners."),
  admin: tx("Everything except owner-only actions."),
  editor: tx("Maintains the knowledge."),
  analyst: tx("Conversations, exports and insights."),
  agent: tx("Reads and answers conversations."),
  viewer: tx("Statistics only, no conversations."),
});
const roleSelect = (value, { owner = me?.role === "owner", exclude = [], short = false } = {}) =>
  h(
    "select",
    { name: "role" },
    ROLES.filter(([r]) => (owner || r !== "owner" || r === value) && !exclude.includes(r)).map(([r, label]) =>
      h("option", { value: r, text: short ? roleName(r) : label, title: label, selected: r === value }),
    ),
  );

/** A person's second factor for password sign-ins: which, due by a date, or none. */
function secondFactorCell(u) {
  const names = { totp: tx("authenticator app"), passkey: tx("passkey") };
  if (u.secondFactors?.length) return u.secondFactors.map((f) => names[f] ?? f).join(", ");
  if (!u.password) return "—";
  if (u.secondFactorDueAt) return tx("due by {0}", fmtDateTwoLines(u.secondFactorDueAt));
  return u.role === "owner" || u.role === "admin" ? tx("required at next sign-in") : tx("none");
}

/** How a person signs in: single sign-on, a password, both, or not yet. */
const signInWay = (u) =>
  u.sso && u.password ? tx("Single sign-on and password") : u.sso ? tx("Single sign-on") : u.password ? tx("Password") : tx("Invitation pending");

/**
 * A set-password link for `u`: e-mailed when the server can send e-mail, otherwise (or when sending
 * failed) shown once here to copy and hand over. A new link ends the person's older ones.
 */
async function passwordLink(u, mail) {
  const who = u.name ?? u.email;
  const purpose = u.password ? "reset" : "invite";
  const r = await api("POST", `/users/${u.id}/password-link`, { purpose, send: mail });
  if (r.sent) {
    toast(tx("Link sent to {0}.", u.email));
    return;
  }
  const copy = copyButton(r.url);
  const dlg = modal(
    tx("Set-password link"),
    h(
      "div",
      {},
      notice(mail ? tx("The e-mail could not be sent: copy the link and give it to the person yourself.") : tx("E-mail is not set up on this server: copy the link and give it to the person yourself.")),
      h("p", { class: "small", text: tx("For {0}. It works once, until {1}. A new link ends this one.", who, fmtDate(r.expiresAt)) }),
      h("div", { class: "row" }, h("code", { class: "mono", style: "overflow-wrap:anywhere", text: r.url }), copy),
    ),
  );
  dlg.classList.add("narrow");
  copy.focus();
}

/** Which sites a person sees (1.0.51): every one, or the ones chosen. */
/** The roles a site limit applies to: those who manage no settings or people (1.0.51). */
const SCOPED_ROLES = new Set(["editor", "agent", "analyst", "viewer"]);
const scopeText = (u) => (u.widgetScope ? plural(u.widgetScope.length, tx("{0} site", u.widgetScope.length), tx("{0} sites", u.widgetScope.length)) : tx("All sites"));

/**
 * Limits a person to some sites (1.0.51): they see only those sites' requests, conversations and insights, as for a
 * team that answers for one office among many. Every site is the default.
 */
function scopeDialog(u, widgets) {
  const who = u.name ?? u.email;
  const all = h("input", { type: "radio", name: "scope", value: "all", checked: !u.widgetScope });
  const some = h("input", { type: "radio", name: "scope", value: "some", checked: !!u.widgetScope });
  const boxes = widgets.map((w) => h("input", { type: "checkbox", value: w.id, checked: !!u.widgetScope?.includes(w.id) }));
  const list = h("div", { class: "scope-sites" }, widgets.map((w, i) => h("label", { class: "check" }, boxes[i], h("span", { dir: "auto", text: w.name }))));
  const sync = () => boxes.forEach((b) => (b.disabled = all.checked));
  all.onchange = some.onchange = sync;
  boxes.forEach((b) => b.addEventListener("change", () => b.checked && ((some.checked = true), sync())));
  sync();
  const msg = h("div");
  const form = h(
    "form",
    {
      class: "form tm-scope-form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const ids = boxes.filter((b) => b.checked).map((b) => b.value);
          if (some.checked && !ids.length) return msg.replaceChildren(notice(tx("Choose at least one site, or every site."), true));
          try {
            await api("PATCH", `/users/${u.id}`, { widgetScope: some.checked ? ids : null });
            saved();
            dlg.close();
            toast(tx("Sites of {0} saved.", who));
            await backToRow(u.id);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("p", { class: "muted", style: "margin-top:0", text: tx("They see only the requests, conversations, insights and figures of these sites, without the question topics, which cover every site. Erasing a visitor's data across every site is not available to them.") }),
    h("label", { class: "check" }, all, tx("Every site")),
    h("label", { class: "check" }, some, tx("Only these sites")),
    list,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }),
  );
  // Closing the dialog with sites chosen and not saved asks first.
  const saved = guardUnsaved(form);
  const dlg = modal(tx("Sites of {0}", who), form);
}

/** After a row action the page shows again: the focus goes back to that person's row. */
/**
 * A person's actions: the one most needed now as a button (Unlock while their sign-in is held, Enable while disabled,
 * else their set-password link), the others behind «⋯», Remove last after a line (GitHub's and Linear's member lists).
 */
function rowActions(u, { who, mail, passwords, signInReset }) {
  const link = passwords && !u.disabled && signInReset
    ? {
        glyph: mail ? "mail" : u.password ? "key" : "refresh",
        label: mail ? tx("Send set-password link") : u.password ? tx("New password") : tx("New link"),
        run: async () => {
          // Handed over by hand, it ends the one the person may already have, and nothing tells them.
          const text = ask(tx("A new link for {0}? Any link sent or given before stops working."), who);
          if (!mail && !u.password && !(await confirmAction(text, tx("New link"), { danger: false }))) return;
          await passwordLink(u, mail);
        },
      }
    : null;
  const reset = u.secondFactors?.length && signInReset
    ? {
        glyph: "shield",
        label: tx("Reset verification"),
        run: async () => {
          const text = ask(tx("Reset the two-step verification of {0}? Their authenticator app, passkeys and recovery codes are removed and they are signed out. They set it up again at their next sign-in."), who);
          if (!(await confirmAction(text, tx("Reset two-step verification")))) return;
          await api("DELETE", `/users/${u.id}/second-factors`);
          toast(tx("Two-step verification of {0} reset.", who));
          await backToRow(u.id);
        },
      }
    : null;
  const unlock = u.signInHeld
    ? {
        glyph: "unlock",
        label: tx("Unlock"),
        run: async () => {
          await api("POST", `/users/${u.id}/unlock`);
          toast(tx("Sign-in attempts of {0} are let through again.", who));
          await backToRow(u.id);
        },
      }
    : null;
  const toggle = {
    glyph: "power",
    label: u.disabled ? tx("Enable") : tx("Disable"),
    run: async () => {
      // Nothing tells the person (no e-mail): the one who disables them does.
      const question = ask(tx("Disable {0}? They are signed out and cannot sign in until someone enables them again. They get no notice: tell them yourself."), who);
      if (!u.disabled && !(await confirmAction(question, tx("Disable")))) return;
      await api("PATCH", `/users/${u.id}`, { disabled: !u.disabled });
      toast(u.disabled ? tx("{0} can sign in again.", who) : tx("{0} is disabled.", who));
      await backToRow(u.id);
    },
  };
  const remove = {
    glyph: "trash",
    label: tx("Remove"),
    danger: true,
    run: async () => {
      // What goes with the account, and what does not: a request in their hands stays open (its conversation is kept).
      const question = ask(tx("Remove {0}? They are signed out at once, and their account and their own quick replies are deleted. Requests they are handling stay open: a colleague has to take them over."), u.name ? `${u.name} (${u.email})` : u.email);
      if (!(await confirmAction(question, tx("Remove")))) return;
      await deleteItem(`/users/${u.id}`);
      toast(tx("{0} removed.", who));
      route();
    },
  };
  const main = unlock ?? (u.disabled ? toggle : link);
  // A menu item runs with its «⋯» as the button it was asked from (busy, and the focus after it).
  const items = [unlock, link, reset, toggle, remove].filter((it) => it && it !== main).map((it) => ({ glyph: it.glyph, label: it.label, danger: it.danger, run: (trigger) => safely(it.run)({ currentTarget: trigger }) }));
  return [
    // Unlock and Enable keep their word: short, and what the person needs now.
    !main ? null : main === link ? rowAction(main.glyph, main.label, { "data-focus-key": "main", onclick: safely(main.run) }) : h("button", { class: "btn", type: "button", "data-focus-key": "main", text: main.label, onclick: safely(main.run) }),
    rowMenu(tx("More actions for {0}", who), items),
  ];
}

/**
 * Whether alerts reach a person with the console closed (1.0.56), for who may answer requests and has signed in. With
 * `joining`, their computer registering now, it is not said before that ends, and read again then.
 */
function alertsLine(u, joining) {
  if (u.alertsOn === undefined) return null;
  const line = h("div", { class: "small muted", style: "min-width:8em" });
  const say = (on) => (line.textContent = on ? tx("Alerts with the console closed: on") : tx("Alerts with the console closed: off"));
  if (!joining) say(u.alertsOn);
  else
    void joining
      .then(() => api("GET", "/users"))
      .then((users) => say(users.find((x) => x.id === u.id)?.alertsOn), () => {});
  return line;
}

async function backToRow(id) {
  await route();
  document.querySelector(`section.page:not(.pending) tr[data-user="${id}"]`)?.focus();
}

export async function team(main) {
  // This computer registering for alerts with a new sign-in: the line of the person signed in waits for it.
  const joining = registering();
  const [users, sso, methods, settings, widgets] = await Promise.all([
    api("GET", "/users"),
    api("GET", "/sso"),
    fetch("/auth/methods").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    api("GET", "/settings").catch(() => null),
    api("GET", "/widgets").catch(() => []),
  ]);
  // Mail set up on the server: links are e-mailed; otherwise they are copied and handed over.
  const mail = methods?.password?.forgotPassword === true;
  // Whether this organization allows passwords (a server before 1.0.44 has none to offer).
  const passwords = settings?.localPasswords === true;
  const rows = h("tbody");
  for (const u of users) {
    const self = me.type === "user" && me.id === u.id;
    const locked = self || (u.role === "owner" && me.role !== "owner");
    // A link or a second-factor reset for an owner or admin is for owners (it could take that account over).
    const signInReset = isOwner() || (u.role !== "owner" && u.role !== "admin");
    const who = u.name ?? u.email;
    // Short names in the table: the descriptions are in the invite form below.
    const role = roleSelect(u.role, { short: true });
    role.setAttribute("aria-label", tx("Role of {0}", who));
    role.title = ROLES.find(([r]) => r === u.role)?.[1] ?? "";
    // As wide as its longest name: the table does not squeeze it.
    role.style.width = "auto";
    role.disabled = locked;
    role.onchange = async () => {
      // Signs the person out of the console too: ask first, and put the menu back if not.
      if (!(await confirmAction(ask(tx("Change the role of {0} to {1}? They will have to sign in again."), who, roleName(role.value)), tx("Change role"), { danger: false }))) {
        role.value = u.role;
        return;
      }
      role.disabled = true;
      try {
        await api("PATCH", `/users/${u.id}`, { role: role.value });
        toast(tx("Role changed."));
        // The row's other cells follow the role: its sites, its reset links, what the role may do.
        await backToRow(u.id);
      } catch (err) {
        showError(err);
        route();
      } finally {
        role.disabled = locked;
      }
    };
    rows.append(
      h(
        "tr",
        { "data-user": u.id, tabindex: "-1" },
        h("td", { "data-label": tx("Person") }, h("strong", { dir: "auto" }, u.name ?? address(u.email)), u.name ? h("div", { class: "small muted" }, address(u.email)) : null, self ? h("span", { class: "badge", text: tx("you") }) : null),
        h(
          "td",
          { "data-label": tx("Role") },
          // An operator's platform role is set in the provider's console, never here (the server refuses it): its name alone,
          // without sites, which never limit an operator.
          u.platformRole ? platformRoleName(u.platformRole) : role,
          // Sites (1.0.51): only with more than one, and only for roles that change no settings (the server refuses the others).
          !u.platformRole && ((widgets.length > 1 && SCOPED_ROLES.has(u.role)) || u.widgetScope)
            ? h("div", {}, locked || !SCOPED_ROLES.has(u.role)
                ? h("span", { class: "small muted", text: scopeText(u) })
                : h("button", { class: "btn small tm-scope", type: "button", "aria-label": tx("Sites of {0}: {1}", who, scopeText(u)), onclick: () => scopeDialog(u, widgets) }, icon("widgets"), h("span", { text: scopeText(u) })))
            : null,
        ),
        h(
          "td",
          { "data-label": tx("Status") },
          u.disabled ? h("span", { class: "badge bad", text: tx("disabled") }) : u.lastLoginAt ? h("span", { class: "badge ok", text: tx("active") }) : h("span", { class: "badge warn", text: tx("invited") }),
          u.signInHeld ? [h("span", { class: "badge warn", text: tx("sign-in held") }), h("div", { class: "small muted", text: tx("Unlock lets them try again at once.") })] : null,
          alertsLine(u, self && !u.alertsOn ? joining : null),
        ),
        h(
          "td",
          { class: "small", "data-label": tx("Sign-in") },
          signInWay(u),
          // Who sends this person's link, when it is not whoever is looking.
          passwords && !u.password && !u.sso && !u.disabled && !signInReset ? h("div", { class: "muted", text: tx("An Owner sends the set-password link.") }) : null,
        ),
        h("td", { class: "small", "data-label": tx("Two-step verification"), text: secondFactorCell(u) }),
        h("td", { class: "small", "data-label": tx("Last sign-in"), text: u.lastLoginAt ? fmtDateTwoLines(u.lastLoginAt) : tx("never") }),
        h(
          "td",
          { class: "row keep-line" },
          locked ? null : rowActions(u, { who, mail, passwords, signInReset }),
        ),
      ),
    );
  }
  if (!users.length) rows.append(h("tr", {}, h("td", { colspan: 7, class: "muted", text: tx("No console users yet.") })));
  // Invite opens its form in a dialog, as every other «New»; what it said after an invitation shows on the page.
  const invite = h("button", { class: "btn primary", type: "button", text: tx("Invite"), onclick: () => inviteDialog({ mail, passwords, sso: sso.enabled, firstOwner: isOwner() && !users.some((u) => u.role === "owner") }) });
  const note = invited ? notice(invited) : null;
  invited = null;

  main.append(
    h(
      "div",
      { class: "card" },
      h("h2", { text: tx("People") }),
      h("div", { class: "row", style: "margin-bottom:12px" }, invite),
      note,
      h("table", { class: "stacked" }, headRow(tx("Person"), tx("Role"), tx("Status"), tx("Sign-in"), tx("Two-step verification"), tx("Last sign-in"), ""), rows),
    ),
    ssoCard(sso, { passwords }),
  );
  // A server before 1.0.44 has no switch; without single sign-on there is nothing to switch.
  if (settings?.localPasswords !== undefined && (sso.updatedAt || !passwords)) main.append(passwordsCard(sso, { on: passwords, users }));
}

/**
 * Whether this organization allows passwords next to single sign-on (owners only). Off needs single sign-on
 * enabled with an owner who has signed in with it; turning them on again lists the people who still have a
 * password from before, and clears those passwords unless they are kept.
 */
function passwordsCard(sso, { on, users }) {
  const owner = isOwner();
  const allow = h("input", { type: "checkbox", checked: on });
  const keep = h("input", { type: "checkbox" });
  const old = users.filter((u) => u.password);
  const why = on && !sso.enabled ? tx("To turn passwords off, enable single sign-on first.") : on && sso.ownerLinked === false ? tx("To turn passwords off, an Owner must first sign in with single sign-on.") : null;
  if (why) allow.disabled = true;
  const keepPart = h(
    "div",
    { hidden: true },
    old.length
      ? [
          h("p", { class: "small", text: tx("These people still have a password from before:") }),
          h("ul", { class: "small" }, old.map((u) => h("li", { dir: "auto", text: u.name ? `${u.name} (${u.email})` : u.email }))),
          check(keep, tx("Keep their passwords"), tx("Otherwise their passwords are cleared and they need a new set-password link.")),
        ]
      : null,
  );
  const allowBox = check(
    allow,
    tx("Allow passwords in this organization"),
    [
      on
        ? tx("People can also sign in with a password of the console's own; Owners and Admins also use two-step verification.")
        : tx("Passwords are off because this organization uses single sign-on: everyone signs in with it."),
      why,
    ]
      .filter(Boolean)
      .join(" "),
  );
  const state = allowBox.querySelector(".check-hint");
  allow.onchange = () => {
    keepPart.hidden = !(allow.checked && !on && old.length);
    // What is said about passwords being off no longer holds once the box is ticked.
    state.hidden = !on && allow.checked;
  };
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            if (allow.checked === on) return;
            if (!allow.checked && !(await confirmAction(tx("Turn passwords off? People signed in with a password are signed out, and set-password links stop working."), tx("Turn off")))) return;
            const sentAllow = allow.checked;
            await api("PATCH", "/settings", sentAllow ? { localPasswords: true, keepPasswords: keep.checked } : { localPasswords: false });
            // A box changed while it saved stays as it is, unsaved: the card is drawn again only otherwise.
            const meanwhile = changedWhileSaving(form);
            saved();
            toast(sentAllow ? tx("Passwords are allowed.") : tx("Passwords are off."));
            if (meanwhile) on = sentAllow;
            else route();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    allowBox,
    keepPart,
  );
  // Nothing to save while the switch cannot change: the line above says why.
  const actions = owner && !why ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg }) : null;
  form.append(actions?.el ?? msg, owner ? "" : ownerNote(tx("Only an Owner can turn passwords on or off.")));
  const saved = owner ? guardUnsaved(form) : () => {};
  if (!owner) readOnly(form);
  return h("div", { class: "card" }, h("h2", { text: tx("Passwords") }), form);
}

/** What the page says once it shows again after an invitation (an Admin who invited an Admin). */
let invited = null;
onIdentityChange(() => (invited = null));

/** The invitation form, in a dialog. */
function inviteDialog(opts) {
  modal(tx("Invite"), inviteForm(opts));
}

function inviteForm({ mail, passwords, sso, firstOwner }) {
  const email = h("input", { name: "email", type: "email", required: true, maxlength: 320, placeholder: tx("e.g. {0}", tx("name@company.com")) });
  const name = h("input", { name: "name", maxlength: 100 });
  // No Owner account yet (a new organization): the first person invited is usually its Owner.
  const role = roleSelect(firstOwner ? "owner" : "editor", { short: true });
  const roleField = field(tx("Role"), role, ROLE_SCOPE()[role.value], tx("Only owners can manage owners and full-access API keys, single sign-on and the retention period, and delete an assistant or a widget with its conversations."));
  role.addEventListener("change", () => setHint(roleField, ROLE_SCOPE()[role.value] ?? null));
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const u = await api("POST", "/users", { email: email.value.trim(), name: name.value.trim() || null, role: role.value });
            saved();
            // Where passwords are allowed, the invited person gets a link to set one (for an Owner or Admin, from an Owner).
            const fromOwner = passwords && !isOwner() && (u.role === "owner" || u.role === "admin");
            if (fromOwner) invited = tx("The set-password link will be sent to {0} by an Owner.", u.email);
            form.closest("dialog")?.close();
            route();
            if (passwords && !fromOwner) await passwordLink(u, mail).catch(showError);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    row(
      field(
        tx("E-mail"),
        email,
        passwords && sso
          ? tx("They sign in with single sign-on using this address, or with a password they set through a link.")
          : passwords
            ? mail
              ? tx("They get an e-mail with a link to set their password.")
              : tx("You get a link to send them.")
            : tx("They sign in with single sign-on using this address."),
      ),
      field(tx("Name (optional)"), name),
    ),
    roleField,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Invite") }), { msg }),
  );
  const saved = guardUnsaved(form);
  return form;
}

function ssoCard(sso, { passwords }) {
  // A wrong setting locks everyone out of signing in with it, and whoever controls the provider can
  // sign in as any invited person: only an Owner changes anything here. Other roles see it read-only.
  const owner = isOwner();
  // With passwords off it is the only way people sign in: it stays on, with the same provider.
  const kept = sso.updatedAt && !passwords;
  const issuer = h("input", { ...NOT_SIGN_IN, name: "issuer", value: sso.issuer, required: true, maxlength: 2048 });
  const clientId = h("input", { ...NOT_SIGN_IN, name: "clientId", value: sso.clientId, required: true });
  // A stored secret shows as dots, and its hint says what an empty box does (as channels' secrets do).
  const clientSecret = secretInput({ name: "clientSecret", placeholder: sso.hasClientSecret ? "••••••••" : "" });
  const storedHint = () => (owner ? tx("Stored. Leave empty to keep it.") : tx("Stored"));
  // Saved with another server key (SECRET_KEY): it counts as missing until it is entered again.
  const secretField = field(
    tx("Client secret (optional)"),
    clientSecret,
    sso.clientSecretUnreadable
      ? h("span", { class: "bad", text: owner ? tx("Client secret not readable: enter it again.") : tx("Client secret not readable: an Owner must enter it again.") })
      : sso.hasClientSecret
        ? storedHint()
        : null,
  );
  const domains = h("input", { ...NOT_SIGN_IN, name: "allowedDomains", value: sso.allowedDomains.join(", "), placeholder: tx("e.g. {0}", tx("company.com, subsidiary.com")) });
  const auto = h("select", { name: "autoProvisionRole" }, h("option", { value: "", text: tx("Off: invited people only (recommended)") }), ROLES.filter(([r]) => r !== "owner").map(([r, label]) => h("option", { value: r, text: tx("On, as {0}", label), selected: sso.autoProvisionRole === r })));
  const enabled = h("input", { type: "checkbox", checked: sso.updatedAt ? sso.enabled : true });
  if (kept) {
    issuer.readOnly = true;
    enabled.disabled = true;
  }
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const newSecret = !!clientSecret.value;
          try {
            const body = {
              enabled: enabled.checked,
              issuer: issuer.value.trim(),
              clientId: clientId.value.trim(),
              ...(newSecret ? { clientSecret: clientSecret.value } : {}),
              allowedDomains: csv(domains.value),
              autoProvisionRole: auto.value || null,
            };
            await api("PUT", "/sso", withProviderFlag(body, form));
            // The secret box shows empty once saved (stored, never shown): that is how the form now starts. One typed
            // while it saved is not the one saved: it stays, unsaved.
            if (!changedWhileSaving(form, clientSecret)) clientSecret.value = "";
            saved();
            // With passwords off, signing out before trying it could leave only admin keys.
            msg.replaceChildren(
              notice(
                kept
                  ? tx("Saved. Try it in a private window before you sign out: passwords are off, so single sign-on is the way in.")
                  : tx("Saved. Sign out and use “Sign in with single sign-on” to try it; your API key keeps working."),
              ),
            );
            // The notice above is what screen readers hear: the save line by the button is only shown.
            actions?.saved(undefined, { said: true });
            if (newSecret) {
              clientSecret.setAttribute("placeholder", "••••••••");
              setHint(secretField, storedHint());
            }
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    // The example under the box, where it wraps: on a phone the box cut the part a person has to replace.
    field(tx("Issuer URL"), issuer, owner && !kept ? address(tx("e.g. {0}", "https://login.microsoftonline.com/<tenant-id>/v2.0")) : null),
    row(field(tx("Client id"), clientId), secretField),
    field(tx("Allowed e-mail domains (optional)"), domains, tx("Comma-separated. Empty: any domain.")),
    field(tx("Create accounts on first sign-in"), auto),
    providerFlagField(sso),
    check(enabled, tx("Single sign-on enabled"), kept ? tx("Passwords are off, so the provider cannot be changed, switched off or removed: turn passwords on first.") : null),
  );
  const remove =
    owner && sso.updatedAt && !kept
      ? h("button", {
          class: "btn danger",
          type: "button",
          text: tx("Remove single sign-on"),
          onclick: safely(async () => {
            if (!(await confirmAction(tx("Remove single sign-on? People who signed in with it are signed out; passwords and API keys keep working."), tx("Remove single sign-on")))) return;
            await api("DELETE", "/sso");
            saved();
            toast(tx("Single sign-on removed."));
            route();
          }),
        })
      : null;
  // Save with its state, in view at the bottom while the form is longer than the window (a phone); a first setup can
  // always be sent.
  const actions = owner ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg, extra: remove, create: !sso.updatedAt }) : null;
  form.append(actions?.el ?? msg, owner ? "" : ownerNote(tx("Only an Owner can change single sign-on: a wrong setting can lock everyone out of signing in with it.")));
  const saved = owner ? guardUnsaved(form) : () => {};
  if (!owner) readOnly(form);
  return h(
    "div",
    { class: "card card-split" },
    h(
      "div",
      {},
      h("h2", { text: tx("Single sign-on (OpenID Connect)") }),
      helpLine(tx("People sign in with their work account."), tx("Ask your identity provider's administrators to require multi-factor authentication: after single sign-on the console does not ask for two-step verification."), "muted"),
      helpLine(tx("Redirect address to register with your provider:"), tx("Works with Microsoft Entra ID, Google Workspace, Okta, Auth0, Keycloak, Authentik, Zitadel and any OpenID Connect provider: create a web application there with this address.")),
      h("div", { class: "row readout-value", style: "margin-bottom:12px" }, h("code", { class: "mono", text: sso.redirectUri }), copyButton(sso.redirectUri)),
    ),
    // Nothing to keep yet: without a provider the rest of the form is for an Owner.
    sso.updatedAt || owner ? form : ownerNote(tx("Only an Owner can set up single sign-on.")),
  );
}

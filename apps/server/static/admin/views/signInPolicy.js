// ------------------------------------------------------------------ the organization's sign-in policy (1.0.54)
import { isOwner, me } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { announce, api, ask, busySubmit, confirmAction, errorNotice, field, guardUnsaved, h, notice, ownerNote, readOnly } from "../lib/ui.js";
import { route } from "../lib/nav.js";

/** The rules of a policy in one line: who uses two-step verification, the days to set it up, sessions. */
export function rulesText(r) {
  const who = r.secondFactor === "everyone" ? tx("Two-step verification for everyone") : tx("Two-step verification for Owners and Admins");
  const days =
    r.secondFactor === "everyone"
      ? tx("{0} to set it up, Owners and Admins {1}", daysText(r.graceDays), daysText(r.adminGraceDays))
      : tx("{0} to set it up", daysText(r.adminGraceDays));
  const idle = r.idleMinutes > 0 ? tx("signed out after {0} minutes with no console open", r.idleMinutes) : tx("no limit with no console open");
  return `${who} (${days}); ${tx("sessions of up to {0} hours", r.sessionHours)}; ${idle}.`;
}
const daysText = (n) => (n === 0 ? tx("at once") : plural(n, tx("{0} day", n), tx("{0} days", n)));

/** Why the server refused a change, in words; null: the console's usual words. */
function refusal(err) {
  const d = err?.details;
  switch (d?.reason) {
    case "second_factor_first":
      return tx("Set up your own two-step verification first (My account): the policy applies to you too.");
    case "platform_policy":
      return tx("This is the provider's own organization: its sign-in rules are fixed.");
    case "below_floor":
      return tx("This server allows at most {0} for this rule.", String(d.floor));
    case "idle_too_short":
      return tx("With no console open: at least {0} minutes, or the console signs people out while they work.", d.minimum);
    default:
      return null;
  }
}

/**
 * Owners choose the rules people sign in with: Standard, Strict or their own, never looser than the server's. People
 * without two-step verification set it up at their next sign-in, so nobody is locked out.
 */
export function signInPolicyCard(view, { users }) {
  const card = h("div", { class: "card", id: "sign-in-policy" }, h("h2", { text: tx("Sign-in policy") }));
  if (view.policy.preset === "platform") {
    card.append(h("p", { class: "muted", text: tx("This is the provider's own organization: its sign-in rules are fixed.") }), h("p", { text: rulesText(view.policy) }));
    return card;
  }
  const owner = isOwner();
  const { floor, presets } = view;
  const current = view.policy;
  const preset = (value, label) => {
    const input = h("input", { type: "radio", name: "sign-in-preset", value, checked: current.preset === value });
    const hint = value === "custom" ? tx("Choose each rule, within what this server allows.") : rulesText(presets[value]);
    return { input, el: h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: " " + hint }))) };
  };
  const standard = preset("standard", tx("Standard"));
  const strict = preset("strict", tx("Strict"));
  const custom = preset("custom", tx("Custom"));

  const start = current.preset === "custom" ? current : presets.strict;
  const number = (name, value, min, max) => h("input", { type: "number", name, value: String(Math.min(value, max)), min: String(min), max: String(max), step: "1", required: true, inputmode: "numeric" });
  const who = h(
    "select",
    { name: "secondFactor" },
    h("option", { value: "admins", text: tx("Owners and Admins"), selected: start.secondFactor === "admins" }),
    h("option", { value: "everyone", text: tx("Everyone"), selected: start.secondFactor === "everyone" }),
  );
  const graceDays = number("graceDays", start.graceDays, 0, floor.graceDays);
  const adminGraceDays = number("adminGraceDays", start.adminGraceDays, 0, floor.adminGraceDays);
  const sessionHours = number("sessionHours", start.sessionHours, 1, floor.sessionHours);
  const idleMin = 10;
  const idleMinutes = number("idleMinutes", start.idleMinutes > 0 ? start.idleMinutes : floor.idleMinutes || 60, idleMin, floor.idleMinutes > 0 ? floor.idleMinutes : 1440);
  const graceField = field(tx("Days for everyone else to set it up"), graceDays, tx("0: at their next sign-in. At most {0}.", floor.graceDays));
  const fields = h(
    "fieldset",
    { class: "box" },
    h("legend", { text: tx("Custom rules") }),
    h("div", { class: "two" }, field(tx("Two-step verification for"), who), graceField),
    h(
      "div",
      { class: "two" },
      field(tx("Days for Owners and Admins to set it up"), adminGraceDays, tx("0: at their next sign-in. At most {0}.", floor.adminGraceDays)),
      field(tx("Longest session (hours)"), sessionHours, tx("At most {0}.", floor.sessionHours)),
    ),
    h("div", { class: "two" }, field(tx("Signed out after (minutes with no console open)"), idleMinutes, floor.idleMinutes > 0 ? tx("From {0} to {1}.", idleMin, floor.idleMinutes) : tx("At least {0}.", idleMin))),
  );

  const chosen = () => (standard.input.checked ? "standard" : strict.input.checked ? "strict" : "custom");
  const rules = () =>
    chosen() === "custom"
      ? { secondFactor: who.value, graceDays: Number(graceDays.value), adminGraceDays: Number(adminGraceDays.value), sessionHours: Number(sessionHours.value), idleMinutes: Number(idleMinutes.value) }
      : presets[chosen()];
  // People with a password and no second factor yet, whom the chosen rules ask for one.
  const missing = (r) => users.filter((u) => u.password && !u.disabled && !u.secondFactors?.length && (r.secondFactor === "everyone" || u.role === "owner" || u.role === "admin")).length;
  const effect = h("div", { "aria-live": "polite" });
  const update = () => {
    fields.hidden = chosen() !== "custom";
    graceField.hidden = who.value !== "everyone";
    for (const x of fields.querySelectorAll("input,select")) x.disabled = !owner || chosen() !== "custom";
    const r = rules();
    const lines = [];
    const n = missing(r);
    if (n) lines.push(plural(n, tx("{0} person has no two-step verification yet: they set it up at their next sign-in.", n), tx("{0} people have no two-step verification yet: they set it up at their next sign-in.", n)));
    if (r.sessionHours < current.sessionHours) lines.push(tx("Sessions started more than {0} hours ago end when you save.", r.sessionHours));
    effect.replaceChildren(...lines.map((l) => h("p", { class: "small", text: l })));
  };
  for (const x of [standard.input, strict.input, custom.input, who]) x.addEventListener("change", update);
  sessionHours.addEventListener("input", update);

  // An Owner who signs in only with a password and has no second factor sets one up first (the server refuses otherwise).
  const meNoFactor = me.type === "user" && users.some((u) => u.id === me.id && u.password && !u.sso && !u.secondFactors?.length);
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const r = rules();
            const tighter = r.sessionHours < current.sessionHours || (r.secondFactor === "everyone" && current.secondFactor !== "everyone");
            if (tighter && !(await confirmAction(ask(tx("Apply the new sign-in rules? {0}"), effect.textContent || rulesText(r)), tx("Apply"), { danger: false }))) return;
            await api("PUT", "/settings/sign-in-policy", chosen() === "custom" ? { preset: "custom", ...r } : { preset: chosen() });
            saved();
            announce(tx("Sign-in policy saved. Every Owner gets an e-mail about it."));
            route();
          } catch (err) {
            const text = refusal(err);
            msg.replaceChildren(text ? notice(text, true) : errorNotice(err, form));
          }
        }),
    },
    h("p", { class: "muted small", style: "margin-top:0", text: tx("How people sign in to this organization's console. The rules never go below what this server requires.") }),
    view.chosen ? null : h("p", { class: "small", text: tx("No policy chosen yet: the server's rules apply.") }),
    h("div", { class: "choices" }, standard.el, strict.el, custom.el),
    fields,
    effect,
    owner && meNoFactor ? notice(tx("Set up your own two-step verification first (My account): the policy applies to you too."), true) : null,
    msg,
    owner ? h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })) : ownerNote(tx("Only an Owner can change the sign-in policy.")),
  );
  const saved = owner ? guardUnsaved(form) : () => {};
  if (!owner) readOnly(form);
  update();
  card.append(form);
  return card;
}

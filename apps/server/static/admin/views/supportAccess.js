// ------------------------------------------------------------------ settings: what the provider can see and when
import { plural, tx } from "../lib/i18n.js";
import { api, ApiError, ask, busySubmit, confirmAction, errorNotice, field, fmtDate, formActions, h, headRow, helpLine, modal, notice } from "../lib/ui.js";
import { me } from "../lib/auth.js";

/** What each scope lets the provider's operator do, as the approval names it. */
const SCOPE_TEXT = () => ({
  configuration: tx("Reads the configuration, the knowledge and the figures. E-mail addresses stay hidden."),
  conversations: tx("Reads the configuration, the knowledge, the figures and the conversations."),
  write: tx("Reads, and changes assistants, knowledge, playbooks and quality tests in the whole organization."),
});
const SCOPE_MORE = () =>
  tx("Never keys, single sign-on, settings, changes to users, exports or deletions, nor anything that sends data elsewhere (widgets, webhooks, actions, MCP servers, models, channels). Every page the provider opens is in the audit log.");
const SCOPE_NAME = () => ({ configuration: tx("Configuration"), conversations: tx("Configuration and conversations"), write: tx("Changes") });
const STATUS_NAME = () => ({
  requested: tx("Waiting"),
  active: tx("Active"),
  denied: tx("Denied"),
  cancelled: tx("Withdrawn"),
  expired: tx("Expired"),
  revoked: tx("Revoked"),
  ended: tx("Ended"),
});
const MODE_NAME = () => ({
  owner_approves: tx("An owner approves each request"),
  standing_configuration: tx("Configuration approved in advance"),
  off: tx("Off"),
});
const ROLE_NAME = () => ({ platform_owner: tx("Provider administrator"), operations: tx("Operations"), support: tx("Support") });
const hours = (n) => plural(n, tx("{0} hour", n), tx("{0} hours", n));
const sitesText = (g) => (g.sites ? plural(g.sites.length, tx("{0} site", g.sites.length), tx("{0} sites", g.sites.length)) : tx("Every site"));
/** An owner signed in as a person: only they decide on support access (a key never does). */
const ownerInPerson = () => me?.type === "user" && me?.role === "owner";

/**
 * The card on Settings (owners and admins): what the provider sees without asking, the organization's rule for support
 * access, the requests waiting (owners approve or deny), the access in progress (owners and admins revoke), the
 * history, the provider's operators and who the provider is. Drawn only when the server offers support access
 * (GET /support answers 404 otherwise).
 */
export function supportCard() {
  const card = h("div", { class: "card", id: "support-access", hidden: true });
  const load = async () => {
    let view;
    let history;
    try {
      [view, history] = await Promise.all([api("GET", "/support"), api("GET", "/support/grants?limit=20")]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return card.remove();
      card.hidden = false;
      return card.replaceChildren(h("h2", { text: tx("What the provider can see and when") }), errorNotice(err));
    }
    card.hidden = false;
    card.replaceChildren(...draw(view, history.items, load));
  };
  void load();
  return card;
}

function draw(v, history, reload) {
  const provider = v.provider.legalName || tx("The provider");
  return [
    h("h2", { text: tx("What the provider can see and when") }),
    helpLine(
      tx("Without asking, {0} sees only this organization's name, status, sites and figures.", provider),
      tx("Sites: their names, kinds and readiness. Figures: usage in tokens, sources that fail, people waiting for an answer, when the assistant and the console were last used, how many users there are and how many owners have not set up two-step verification. Never conversations, visitors' data, knowledge or e-mail addresses: for those, the provider asks for support access and an owner decides."),
    ),
    policyForm(v, reload),
    v.pending.length ? h("h3", { text: tx("Requests waiting") }) : null,
    ...v.pending.map((g) => pendingBlock(g, reload)),
    h("h3", { text: tx("Support access in progress") }),
    v.active.length ? activeTable(v.active, reload) : h("p", { class: "muted small", text: tx("None.") }),
    h("h3", { text: tx("History") }),
    history.length ? historyTable(history) : h("p", { class: "muted small", text: tx("No request yet.") }),
    h("h3", { text: tx("Who can ask") }),
    v.operators.length
      ? h("ul", { class: "small" }, v.operators.map((o) => h("li", {}, h("span", { dir: "auto", text: o.name }), ` · ${ROLE_NAME()[o.role] ?? o.role}`)))
      : h("p", { class: "muted small", text: tx("Nobody yet.") }),
    h("h3", { text: tx("The provider") }),
    providerFacts(v.provider),
  ];
}

function providerFacts(p) {
  const rows = [
    [tx("Name"), p.legalName],
    [tx("Hosting"), [p.hostingProvider, p.hostingCountry].filter(Boolean).join(", ")],
    [tx("Privacy contact"), p.privacyContact],
    [tx("Security contact"), p.securityContact],
  ].filter(([, value]) => value);
  if (!rows.length) return h("p", { class: "muted small", text: tx("Not set yet.") });
  return h("dl", { class: "small" }, rows.flatMap(([label, value]) => [h("dt", { text: label }), h("dd", { dir: "auto", text: value })]));
}

function policyForm(v, reload) {
  const decide = ownerInPerson();
  const mode = h(
    "select",
    { name: "mode", disabled: !decide },
    Object.entries(MODE_NAME()).map(([k, t]) => h("option", { value: k, text: t, selected: v.policy.mode === k })),
  );
  const months = h("input", { type: "number", name: "standingMonths", min: 1, max: 12, step: 1, value: 3, required: true, disabled: !decide });
  const monthsField = field(tx("Months"), months);
  const showMonths = () => {
    monthsField.hidden = mode.value !== "standing_configuration";
    months.disabled = !decide || monthsField.hidden;
  };
  mode.addEventListener("change", showMonths);
  showMonths();
  const msg = h("div");
  const until = v.policy.mode === "standing_configuration" && v.policy.standingUntil ? h("p", { class: "muted small", text: tx("Approved in advance until {0}.", fmtDate(v.policy.standingUntil)) }) : null;
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            if (mode.value === "off" && v.active.length + v.pending.length && !(await confirmAction(tx("Turn support access off? Requests waiting and access in progress end now."), tx("Turn off")))) return;
            await api("PATCH", "/support", { mode: mode.value, ...(mode.value === "standing_configuration" ? { standingMonths: Number(months.value) } : {}) });
            await reload();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(
      tx("Support access"),
      mode,
      decide ? null : tx("Only an owner changes this."),
      tx("Approved in advance: the provider reads the configuration and the figures without asking, for the months you choose, and you get an e-mail each time. Conversations and changes always wait for an owner."),
    ),
    monthsField,
    until,
    msg,
    decide ? h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })) : null,
  );
  return form;
}

function grantFacts(g) {
  return h(
    "div",
    { class: "small" },
    h("div", {}, h("strong", { dir: "auto", text: g.operator.name }), ` · ${SCOPE_NAME()[g.scope]} · ${sitesText(g)} · ${hours(g.hours)}`),
    h("div", { dir: "auto", text: tx("Reason: {0}", g.reason) }),
    g.ticket ? h("div", { dir: "auto", text: tx("Ticket: {0}", g.ticket) }) : null,
  );
}

function pendingBlock(g, reload) {
  const decide = ownerInPerson();
  const msg = h("div");
  const deny = h("button", {
    class: "btn",
    type: "button",
    text: tx("Deny"),
    onclick: async () => {
      try {
        await api("POST", `/support/${g.id}/deny`);
        await reload();
      } catch (err) {
        msg.replaceChildren(errorNotice(err));
      }
    },
  });
  const approve = h("button", { class: "btn primary", type: "button", text: tx("Approve"), onclick: () => approveDialog(g, reload) });
  return h(
    "div",
    { class: "notice", role: "group", "aria-label": tx("Request from {0}", g.operator.name) },
    grantFacts(g),
    helpLine(SCOPE_TEXT()[g.scope], SCOPE_MORE()),
    h("p", { class: "muted small", text: tx("If nobody answers, it lapses on {0}.", fmtDate(g.requestExpiresAt)) }),
    msg,
    decide ? h("div", { class: "row" }, approve, deny) : h("p", { class: "muted small", text: tx("Only an owner approves or denies.") }),
  );
}

/** The owner's approval: the scope named again (a tick for conversations or changes), never wider than asked; fewer hours allowed. */
function approveDialog(g, reload) {
  const scopes = g.scope === "configuration" ? ["configuration"] : [g.scope, "configuration"];
  const scope = h("select", { name: "scope" }, scopes.map((s) => h("option", { value: s, text: SCOPE_NAME()[s], selected: s === g.scope })));
  const explain = h("span");
  const tick = h("input", { type: "checkbox", name: "allow" });
  const tickField = h("label", { class: "check" }, tick, tx("I allow the provider to read or change what this scope names"));
  const showScope = () => {
    explain.textContent = SCOPE_TEXT()[scope.value];
    tickField.hidden = scope.value === "configuration";
    tick.required = !tickField.hidden;
  };
  scope.addEventListener("change", showScope);
  showScope();
  const length = h("input", { type: "number", name: "hours", min: 1, max: g.hours, step: 1, value: g.hours, required: true });
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            await api("POST", `/support/${g.id}/approve`, { scope: scope.value, hours: Number(length.value) });
            dlg.close();
            await reload();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    grantFacts(g),
    field(tx("Scope"), scope, explain, SCOPE_MORE()),
    tickField,
    field(tx("Hours"), length, tx("At most {0}.", g.hours)),
    helpLine(tx("Your approval is kept as the organization's instruction to the provider."), tx("It is stored with the access and in the audit log, with your name and the time.")),
    msg,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Approve") })),
  );
  const dlg = modal(tx("Approve support access"), form);
}

function activeTable(list, reload) {
  const decide = ownerInPerson();
  const row = (g) => {
    const msg = h("div");
    const send = async (path) => {
      try {
        await api("POST", `/support/${g.id}/${path}`);
        await reload();
      } catch (err) {
        msg.replaceChildren(errorNotice(err));
      }
    };
    const extension = g.extension
      ? h(
          "div",
          {},
          notice(tx("Asks for {0} more. Reason: {1}", hours(g.extension.hours), g.extension.reason)),
          decide
            ? h(
                "div",
                { class: "row" },
                h("button", { class: "btn", type: "button", text: tx("Give more time"), onclick: () => send("approve") }),
                h("button", { class: "btn", type: "button", text: tx("Refuse more time"), onclick: () => send("deny") }),
              )
            : null,
        )
      : null;
    const revoke = h("button", {
      class: "btn danger",
      type: "button",
      text: tx("Revoke"),
      onclick: async () => {
        if (await confirmAction(ask(tx("Revoke the access of {0}? It ends now, with every session open on it."), g.operator.name), tx("Revoke"))) await send("revoke");
      },
    });
    return h(
      "tr",
      {},
      h("td", {}, grantFacts(g), extension, msg),
      h("td", { class: "small", text: fmtDate(g.expiresAt) }),
      h("td", { class: "small", text: g.openSessions ? tx("Yes") : tx("No") }),
      h("td", {}, revoke),
    );
  };
  return h("table", {}, headRow(tx("Who and why"), tx("Until"), tx("In the console now"), ""), h("tbody", {}, list.map(row)));
}

function historyTable(list) {
  const decidedBy = (g) => (g.standing ? tx("Approved in advance") : (g.decidedBy?.name ?? "—"));
  return h(
    "table",
    {},
    headRow(tx("Who and why"), tx("Status"), tx("Asked"), tx("Decided by")),
    h(
      "tbody",
      {},
      list.map((g) =>
        h(
          "tr",
          {},
          h("td", {}, grantFacts(g)),
          h("td", { class: "small", text: STATUS_NAME()[g.status] ?? g.status }),
          h("td", { class: "small", text: fmtDate(g.requestedAt) }),
          h("td", { class: "small", dir: "auto", text: decidedBy(g) }),
        ),
      ),
    ),
  );
}

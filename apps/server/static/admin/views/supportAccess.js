// ------------------------------------------------------------------ settings: what the provider can see and when
import { plural, tx } from "../lib/i18n.js";
import { api, ask, busy, busySubmit, confirmAction, errorNotice, field, fmtDate, formActions, guardUnsaved, h, headRow, helpLine, modal, notice, platformRoleName, present } from "../lib/ui.js";
import { saveBar } from "../lib/form.js";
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
const hours = (n) => plural(n, tx("{0} hour", n), tx("{0} hours", n));
const sitesText = (g) => (g.sites ? plural(g.sites.length, tx("{0} site", g.sites.length), tx("{0} sites", g.sites.length)) : tx("Every site"));
/** An owner signed in as a person: only they decide on support access (a key never does). */
const ownerInPerson = () => me?.type === "user" && me?.role === "owner";

/**
 * The card on Settings (owners and admins): what the provider sees without asking, how the provider looks after the
 * organization (managed or not, who set it and when), the organization's rule for support access, the requests waiting
 * (owners approve or deny), the access in progress (owners and admins revoke), the history, the provider's operators
 * and who the provider is. The server answers in every mode (`available`): where support access does not reach the
 * organization, the card shows the history it was under, and nothing at all when there never was any.
 * `ready`: once its data is there and it is known whether it shows (`hidden`), so the page waits for it with the rest.
 */
export function supportCard() {
  const card = h("div", { class: "card", id: "support-access", hidden: true });
  /** The rule's form as last drawn: kept, with its focus, while it holds changes not saved. */
  let policy = null;
  // Never rejects: a failure, an answer this card cannot read included, shows on the card.
  const load = async (savedAt = null) => {
    try {
      const [view, history] = await Promise.all([api("GET", "/support"), api("GET", "/support/grants?limit=20")]);
      if (!view.available && !history.items.length && !view.management.setAt) return card.remove();
      // replaceChildren() would print a left-out part (null) as text.
      const kept = policy?.dataset.dirty ? policy : null;
      policy = view.available ? (kept ?? policyForm(view, load, savedAt)) : null;
      const parts = present(draw(view, history.items, load, policy));
      const focused = kept?.contains(document.activeElement) ? document.activeElement : null;
      const within = card.contains(document.activeElement);
      card.hidden = false;
      card.replaceChildren(...parts);
      focused?.focus({ preventScroll: true });
      // The button pressed is gone with what it decided: the focus stays on the card, at its title.
      if (within && !focused) {
        const title = card.querySelector("h2");
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
      }
    } catch (err) {
      card.hidden = false;
      card.replaceChildren(h("h2", { text: tx("What the provider can see and when") }), errorNotice(err));
    }
  };
  card.ready = load();
  return card;
}

function draw(v, history, reload, policy) {
  // The provider's legal name, or null: without it each sentence has its own wording, since «the provider» does not fit
  // every place a name does (it. «da {0}» against «dal fornitore»).
  const legal = v.provider.legalName || null;
  const live = v.available;
  return [
    h("h2", { text: tx("What the provider can see and when") }),
    helpLine(
      legal ? tx("Without asking, {0} sees only this organization's name, status, sites and figures.", legal) : tx("Without asking, the provider sees only this organization's name, status, sites and figures."),
      tx("Sites: their names, kinds and readiness. Figures: usage in tokens, sources that fail, people waiting for an answer, when the assistant and the console were last used, how many users there are and how many owners have not set up two-step verification. Never conversations, visitors' data, knowledge or e-mail addresses: for those, the provider asks for support access and an owner decides."),
    ),
    managementBlock(v.management, legal, reload),
    live ? policy : h("p", { class: "muted small", text: tx("Support access does not reach this organization now: the history stays here.") }),
    live && v.pending.length ? h("h3", { text: tx("Requests waiting") }) : null,
    ...(live ? v.pending.map((g) => pendingBlock(g, reload)) : []),
    live ? h("h3", { text: tx("Support access in progress") }) : null,
    live ? (v.active.length ? activeTable(v.active, reload) : h("p", { class: "muted small", text: tx("None.") })) : null,
    h("h3", { text: tx("History") }),
    history.length ? historyTable(history) : h("p", { class: "muted small", text: tx("No request yet.") }),
    // Who may ask only while support access reaches the organization (the server lists nobody otherwise).
    live ? h("h3", { text: tx("Who can ask") }) : null,
    !live
      ? null
      : v.operators.length
        ? h("ul", { class: "small" }, v.operators.map((o) => h("li", {}, h("span", { dir: "auto", text: o.name }), ` · ${platformRoleName(o.role)}`)))
        : h("p", { class: "muted small", text: tx("Nobody yet.") }),
    h("h3", { text: tx("The provider") }),
    providerFacts(v.provider),
  ];
}

/** Who set the management mode and when, as one line («by X on date»), or null when not known. */
function setLine(m) {
  if (!m.setAt) return null;
  return m.setBy ? tx("Set by {0} on {1}.", m.setBy, fmtDate(m.setAt)) : tx("Set on {0}.", fmtDate(m.setAt));
}

/**
 * How the provider looks after this organization. Managed: its operators enter without asking each time, the owners get
 * an e-mail at each entry, a revoke stops new entries until an owner allows them again (the button), the rule «Off»
 * stops them all. Its state only, after being managed: since when.
 */
function managementBlock(m, legal, reload) {
  if (m.mode !== "managed") {
    return m.setAt ? h("p", { class: "muted small", text: `${tx("Not managed by the provider: it asks an owner for any access.")} ${setLine(m)}` }) : null;
  }
  const msg = h("div");
  const allow = h("button", {
    class: "btn",
    type: "button",
    text: tx("Allow entries again"),
    onclick: (e) => busy(e.currentTarget, async () => {
      const question = legal ? ask(tx("Let the operators of {0} enter again without asking each time?"), legal) : tx("Let the provider's operators enter again without asking each time?");
      if (!(await confirmAction(question, tx("Allow")))) return;
      try {
        await api("POST", "/support/management/allow");
        await reload();
      } catch (err) {
        msg.replaceChildren(errorNotice(err));
      }
    }),
  });
  const paused = m.paused
    ? h(
        "div",
        { class: "notice", role: "status" },
        h("p", { text: tx("Entries without asking are stopped since {0}, after {1} revoked one: an operator asks first, and an owner decides.", fmtDate(m.paused.at), m.paused.by || "—") }),
        msg,
        ownerInPerson() ? h("div", { class: "row" }, allow) : h("p", { class: "muted small", text: tx("Only an owner allows them again.") }),
      )
    : null;
  return h(
    "section",
    { "aria-label": tx("Managed by the provider") },
    h("h3", { dir: "auto", text: legal ? tx("Managed by {0}", legal) : tx("Managed by the provider") }),
    helpLine(
      legal
        ? tx("{0} manages this organization: its operators enter this console without asking each time. You get an e-mail at each entry.", legal)
        : tx("The provider manages this organization: its operators enter this console without asking each time. You get an e-mail at each entry."),
      tx("They read the configuration and the figures and change assistants, knowledge, playbooks and quality tests. Conversations and quality-test cases always wait for an owner. Every page they open is in the audit log. Revoking an entry stops new entries without asking until an owner allows them again; turning support access off stops them all."),
    ),
    setLine(m) ? h("p", { class: "muted small", dir: "auto", text: setLine(m) }) : null,
    paused,
  );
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

function policyForm(v, reload, savedAt = null) {
  const decide = ownerInPerson();
  const mode = h(
    "select",
    { name: "mode", disabled: !decide },
    Object.entries(MODE_NAME()).map(([k, t]) => h("option", { value: k, text: t, selected: v.policy.mode === k })),
  );
  // Approved in advance already: empty, so a number written there is a change to save, also the same as before (it counts
  // from today).
  const inForce = v.policy.mode === "standing_configuration" && !!v.policy.standingUntil;
  const months = h("input", { type: "number", name: "standingMonths", min: 1, max: 12, step: 1, value: inForce ? "" : 3, required: true, disabled: !decide });
  const monthsField = field(tx("Months"), months, inForce ? tx("Approved in advance until {0}. A new number of months counts from today.", fmtDate(v.policy.standingUntil)) : null);
  const showMonths = () => {
    monthsField.hidden = mode.value !== "standing_configuration";
    months.disabled = !decide || monthsField.hidden;
  };
  mode.addEventListener("change", showMonths);
  showMonths();
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            if (mode.value === "off" && v.active.length + v.pending.length && !(await confirmAction(tx("Turn support access off? Requests waiting and access in progress end now."), tx("Turn off")))) return;
            await api("PATCH", "/support", { mode: mode.value, ...(mode.value === "standing_configuration" ? { standingMonths: Number(months.value) } : {}) });
            saved();
            bar.saved();
            // Drawn again with what the server has: it still says when it was saved.
            await reload(new Date());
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
  );
  const bar = decide ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg, savedAt }) : null;
  if (bar) form.append(bar.el);
  const saved = guardUnsaved(form);
  return form;
}

/** What approved a grant, as the page names it: the owner, the organization's standing rule, or the management agreement. */
function approvalText(g) {
  if (g.approvedBy === "management") return tx("Management agreement");
  if (g.approvedBy === "standing") return tx("Approved in advance");
  return g.decidedBy?.name ?? "—";
}

function grantFacts(g) {
  const m = g.approvedBy === "management" ? g.management : null;
  return h(
    "div",
    { class: "small" },
    h("div", {}, h("strong", { dir: "auto", text: g.operator.name }), h("span", { text: ` · ${SCOPE_NAME()[g.scope]} · ${sitesText(g)} · ${hours(g.hours)}` })),
    h("div", { dir: "auto", text: tx("Reason: {0}", g.reason) }),
    g.ticket ? h("div", { dir: "auto", text: tx("Ticket: {0}", g.ticket) }) : null,
    m
      ? h("div", { class: "muted", dir: "auto", text: m.setBy && m.setAt ? tx("Approved by the management agreement, set by {0} on {1}.", m.setBy, fmtDate(m.setAt)) : tx("Approved by the management agreement.") })
      : null,
  );
}

function pendingBlock(g, reload) {
  const decide = ownerInPerson();
  const msg = h("div");
  const deny = h("button", {
    class: "btn",
    type: "button",
    text: tx("Deny"),
    onclick: (e) => busy(e.currentTarget, async () => {
      try {
        await api("POST", `/support/${g.id}/deny`);
        await reload();
      } catch (err) {
        msg.replaceChildren(errorNotice(err));
      }
    }),
  });
  const approve = h("button", { class: "btn primary", type: "button", text: tx("Approve"), onclick: () => approveDialog(g, reload) });
  return h(
    "div",
    { class: "notice", role: "group", "aria-label": tx("Request from {0}", g.operator.name), "data-waits": tx("Request from {0}: it lapses on {1}", g.operator.name, fmtDate(g.requestExpiresAt)) },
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
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Approve") }), { msg }),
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
          h("div", { "data-waits": "" }, notice(tx("Asks for {0} more. Reason: {1}", hours(g.extension.hours), g.extension.reason))),
          decide
            ? h(
                "div",
                { class: "row" },
                h("button", { class: "btn", type: "button", text: tx("Give more time"), onclick: (e) => busy(e.currentTarget, () => send("approve")) }),
                h("button", { class: "btn", type: "button", text: tx("Refuse more time"), onclick: (e) => busy(e.currentTarget, () => send("deny")) }),
              )
            : null,
        )
      : null;
    const question =
      g.approvedBy === "management"
        ? tx("Revoke the access of {0}? It ends now, with every session open on it, and so does every other entry of the provider without asking: none is made again until an owner allows it.")
        : tx("Revoke the access of {0}? It ends now, with every session open on it.");
    const revoke = h("button", {
      class: "btn danger",
      type: "button",
      text: tx("Revoke"),
      onclick: (e) => busy(e.currentTarget, async () => {
        if (await confirmAction(ask(question, g.operator.name), tx("Revoke"))) await send("revoke");
      }),
    });
    return h(
      "tr",
      { "data-id": g.id },
      h("td", { "data-label": tx("Who and why") }, grantFacts(g), extension, msg),
      h("td", { class: "small", "data-label": tx("Until"), text: fmtDate(g.expiresAt) }),
      h("td", { class: "small", "data-label": tx("In the console now") }, h("span", { "data-waits": g.openSessions && g.scope === "write" ? tx("{0} is in the console now and can make changes", g.operator.name) : null, text: g.openSessions ? tx("Yes") : tx("No") })),
      h("td", { class: "row" }, revoke),
    );
  };
  return h("table", { class: "stacked" }, headRow(tx("Who and why"), tx("Until"), tx("In the console now"), ""), h("tbody", {}, list.map(row)));
}

function historyTable(list) {
  return h(
    "table",
    { class: "stacked" },
    headRow(tx("Who and why"), tx("Status"), tx("Asked"), tx("Decided by")),
    h(
      "tbody",
      {},
      list.map((g) =>
        h(
          "tr",
          { "data-id": g.id },
          h("td", { "data-label": tx("Who and why") }, grantFacts(g)),
          h("td", { class: "small", "data-label": tx("Status"), text: STATUS_NAME()[g.status] ?? g.status }),
          h("td", { class: "small", "data-label": tx("Asked"), text: fmtDate(g.requestedAt) }),
          h("td", { class: "small", "data-label": tx("Decided by"), dir: "auto", text: approvalText(g) }),
        ),
      ),
    ),
  );
}

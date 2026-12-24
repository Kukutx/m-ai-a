// ------------------------------------------------------------------ settings: recovery of access the provider started
import { tx } from "../lib/i18n.js";
import { announce, api, ApiError, ask, confirmAction, errorNotice, fmtDate, h, headRow, helpLine } from "../lib/ui.js";

const open = (r) => r.status === "waiting" || r.status === "awaiting_approval";

/** Where a recovery stands, with its date or who ended it. */
function stateText(r) {
  if (r.status === "awaiting_approval") return tx("Waiting for a second approval at the provider");
  if (r.status === "waiting") return r.sendAfter ? tx("The link goes on {0}", fmtDate(r.sendAfter)) : tx("The link goes after the wait");
  if (r.status === "sent") return r.sentAt ? tx("Link sent on {0}", fmtDate(r.sentAt)) : tx("Link sent");
  return r.cancelledBy ? tx("Cancelled by {0}", r.cancelledBy) : tx("Cancelled");
}

/**
 * The card on Settings (owners and admins), drawn once the provider has started a recovery of access: a link to set a
 * password, sent by e-mail only and after a wait, to an owner of the organization or to a new address it asked for in
 * writing. Until the link goes, an owner or admin cancels it here; the e-mail to the owners points to this card. Not
 * drawn where the route is not offered (403 in the platform organization's console, 404 on an older server).
 */
export function recoveryCard() {
  const card = h("div", { class: "card", id: "recovery-access", hidden: true });
  const load = async () => {
    let list;
    try {
      list = await api("GET", "/settings/recoveries");
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) return card.remove();
      card.hidden = false;
      return card.replaceChildren(h("h2", { text: tx("Recovery of access") }), errorNotice(err));
    }
    // An answer without a list (an older server) draws nothing, like an empty one.
    if (!list?.items?.length) return card.remove();
    card.hidden = false;
    card.replaceChildren(...draw(list.items, load));
  };
  // The page waits for it with the rest of its data (supportAccess.js).
  card.ready = load();
  return card;
}

function draw(items, reload) {
  return [
    h("h2", { text: tx("Recovery of access") }),
    helpLine(
      tx("When none of your owners can sign in, your provider can send a link to set a password."),
      tx("The link goes by e-mail only, after a wait: to an owner of this organization, or to a new address it asked for in writing. Until it is sent, an owner or admin can cancel it here. Every step is in the audit log."),
    ),
    h("table", { class: "stacked" }, headRow(tx("Address"), tx("Who and why"), tx("State"), ""), h("tbody", {}, items.map((r) => row(r, reload)))),
  ];
}

function row(r, reload) {
  const msg = h("div");
  const cancel = open(r)
    ? h("button", {
        class: "btn danger",
        type: "button",
        text: tx("Cancel the recovery"),
        onclick: async () => {
          if (!(await confirmAction(ask(tx("Cancel the recovery of access to {0}? No link is sent."), r.email), tx("Cancel the recovery"), { cancelLabel: tx("Close") }))) return;
          try {
            await api("POST", `/settings/recoveries/${encodeURIComponent(r.id)}/cancel`);
            announce(tx("Recovery of access cancelled."));
            await reload();
          } catch (err) {
            msg.replaceChildren(errorNotice(err));
          }
        },
      })
    : null;
  return h(
    "tr",
    { "data-id": r.id },
    h(
      "td",
      { "data-label": tx("Address") },
      h("strong", { dir: "auto", text: r.email }),
      r.newAddress ? h("span", { class: "badge", style: "margin-inline-start:6px", text: tx("New address") }) : null,
      r.writtenRequest ? h("div", { class: "small muted", dir: "auto", text: tx("Written request: {0}", r.writtenRequest) }) : null,
    ),
    h(
      "td",
      { class: "small", "data-label": tx("Who and why") },
      h("div", { dir: "auto", text: tx("{0}, of your provider, on {1}", r.requestedBy, fmtDate(r.requestedAt)) }),
      h("div", { dir: "auto", text: tx("Reason: {0}", r.reason) }),
      h("div", { dir: "auto", text: tx("Ticket: {0}", r.ticket) }),
    ),
    h("td", { class: "small", "data-label": tx("State") }, h("span", { "data-waits": open(r) ? "" : null, text: stateText(r) })),
    h("td", {}, cancel, msg),
  );
}

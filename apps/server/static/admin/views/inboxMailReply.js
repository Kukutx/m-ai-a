// ------------------------------------------------------------------ inbox: reply by e-mail (1.0.55)
// To the e-mail address a person left with the leave-a-contact form: the text goes in the organization's name and the
// person's language, with a line saying it answers the request they left on the site, and is kept in the conversation.
// A tool of the reply box (inbox.js), shown only when an address was left; off, it says why. In the thread, such a reply
// says it went by e-mail (mailReplyMark), so the next person does not take it for one the visitor read in the chat.
import { tx } from "../lib/i18n.js";
import { announce, api, busySubmit, errorNotice, field, formActions, guardUnsaved, h, icon, modal, notice } from "../lib/ui.js";

/** Why a reply cannot go by e-mail (GET .../reply/email `reason`, and the 409s of sending). */
const REASONS = () => ({
  mail_not_configured: tx("This server does not send e-mail. Ask whoever runs the server to set up e-mail; until then, call or write to the person yourself."),
  no_contact_email: tx("The person left no e-mail address."),
  mail_failed: tx("The mail server did not take the e-mail. Try again in a few minutes."),
});

/**
 * «Send by e-mail» among the reply box's tools, for a request whose person left an e-mail address (null otherwise, and on a
 * channel, where the chat is the way back). The text in the reply box goes into the dialog, and leaves the box once sent.
 */
export function mailReplyButton(id, state, input) {
  const to = state?.handoffContact?.email;
  if (!to || state?.channel) return null;
  const path = `/conversations/${encodeURIComponent(id)}/reply/email`;
  // Read once: whether this server sends e-mail, and the organization's name the e-mail carries.
  const status = api("GET", path).catch(() => null);
  const label = h("span", { class: "ib-tool-text", text: tx("Send by e-mail") });
  const button = h(
    "button",
    {
      class: "btn ghost ib-tool",
      type: "button",
      "aria-label": tx("Send by e-mail"),
      title: tx("Send by e-mail"),
      onclick: async () => openDialog(path, to, await status, input),
    },
    icon("mail"),
    label,
  );
  status.then((s) => {
    if (s && !s.available) button.title = REASONS()[s.reason] ?? "";
  });
  keepSendInRow(button, label);
  return button;
}

/**
 * The tools and Send share one row: where the words of this tool would push Send onto a line of its own (a laptop's
 * Inbox with its hint), the tool shows its envelope alone, its name in its tip and for screen readers. Measured again when
 * the row's width changes.
 */
function keepSendInRow(button, label) {
  let width = -1;
  const fit = () => {
    const row = button.parentElement;
    const send = row?.querySelector('[type="submit"]');
    if (!row || !send || row.clientWidth === width) return;
    width = row.clientWidth;
    label.hidden = false;
    if (send.offsetTop > button.offsetTop + button.offsetHeight / 2) label.hidden = true;
  };
  requestAnimationFrame(() => {
    fit();
    if (typeof ResizeObserver === "function" && button.parentElement) new ResizeObserver(fit).observe(button.parentElement);
  });
}

function openDialog(path, to, status, input) {
  const reasons = REASONS();
  if (status && !status.available) {
    modal(tx("Reply by e-mail"), h("div", { class: "form" }, notice(reasons[status.reason] ?? reasons.mail_failed), formActions(null)));
    return;
  }
  const fromBox = input?.value ?? "";
  const text = h("textarea", { name: "content", rows: 8, maxlength: 8000, required: true, dir: "auto" });
  text.value = fromBox;
  const msg = h("div");
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const content = text.value.trim();
          if (!content) return;
          try {
            await api("POST", path, { content });
          } catch (err) {
            const reason = err?.details?.reason;
            msg.replaceChildren(reasons[reason] ? notice(reasons[reason], true) : errorNotice(err, form));
            return;
          }
          saved();
          // What was in the reply box went by e-mail: it leaves the box, which then counts as unsaved no longer.
          if (input && fromBox.trim() && input.value === fromBox) {
            input.value = "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
          dlg.close();
          announce(tx("Sent by e-mail to {0}.", to));
        }),
    },
    h("p", { class: "muted", dir: "auto", text: status?.from ? tx("To {0}, from {1}, in the person's language.", to, status.from) : tx("To {0}, in the person's language.", to) }),
    field(tx("Reply"), text, tx("It ends with a line saying it answers the request left on the site. It is also kept in this conversation; the request stays as it is.")),
    msg,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Send by e-mail") })),
  );
  const saved = guardUnsaved(form);
  const dlg = modal(tx("Reply by e-mail"), form);
}

/** Beside the author and time of a reply that went by e-mail (`via`) in the Inbox thread: an envelope and «Sent by e-mail». */
export const mailReplyMark = (m) =>
  m?.via === "email" ? h("span", { class: "ib-msg-via", style: "display:inline-flex;align-items:center;gap:4px" }, icon("mail"), h("span", { text: tx("Sent by e-mail") })) : null;

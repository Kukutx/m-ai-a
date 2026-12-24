// ------------------------------------------------------------------ inbox: reply by e-mail (1.0.55)
// To the e-mail address a person left with the leave-a-contact form: the text goes in the organization's name and the
// person's language, with a line saying it answers the request they left on the site, and is kept in the conversation.
// A tool of the reply box (inbox.js), shown only when an address was left; off, it says why. The dialog says where the
// person's answers go (or that they are not read), and that the address is not verified. In the thread, such a reply says
// it went by e-mail and to whom (mailReplyMark), so the next person does not take it for one the visitor read in the chat,
// or that the mail server did not confirm it (it may have gone out: nothing sends it again).
import { tx } from "../lib/i18n.js";
import { announce, api, busySubmit, errorNotice, field, formActions, guardUnsaved, h, icon, modal, notice, present } from "../lib/ui.js";

/** Why a reply cannot go by e-mail (GET .../reply/email `reason`, and the 409s of sending). */
const REASONS = () => ({
  mail_reply_off: tx("Replies by e-mail are off for this organization. An owner or admin can turn them on in Settings."),
  mail_not_configured: tx("This server does not send e-mail. Ask whoever runs the server to set up e-mail; until then, call or write to the person yourself."),
  no_contact_email: tx("The person left no e-mail address."),
  mail_failed: tx("The mail server did not take the e-mail. Try again in a few minutes."),
  already_sent: tx("The same text went to this address a few minutes ago; it is in the conversation."),
  already_sent_uncertain: tx("The same text went to this address a few minutes ago, but the mail server did not confirm it: it may have gone out. It is in the conversation."),
  being_sent: tx("The same text is being sent to this address from another window. Check the conversation in a minute."),
  being_sent_repeat: tx("This reply is still being sent. Check the conversation in a minute."),
});

/**
 * «Send by e-mail» among the reply box's tools, for a request whose person left an e-mail address (null otherwise, and on a
 * channel, where the chat is the way back). The text in the reply box goes into the dialog, and leaves the box once sent.
 * `boxNow`: the reply box on screen, another one if the page was drawn again meanwhile; `sending` runs the sending itself.
 */
export function mailReplyButton(id, state, input, { boxNow = () => input, sending = (send) => send() } = {}) {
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
      onclick: async () => openDialog(path, to, await status, input, { boxNow, sending }),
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

/** One key per reply being written: a second tab's or a retry's send of it returns the first e-mail. */
const newKey = () =>
  typeof crypto?.randomUUID === "function" ? crypto.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

function openDialog(path, shown, status, input, { boxNow, sending }) {
  const reasons = REASONS();
  let to = status?.to ?? shown;
  const key = newKey();
  if (status && !status.available) {
    modal(tx("Reply by e-mail"), h("div", { class: "form" }, notice(reasons[status.reason] ?? reasons.mail_failed), formActions(null)));
    return;
  }
  const fromBox = input?.value ?? "";
  const text = h("textarea", { name: "content", rows: 8, maxlength: 8000, required: true, dir: "auto" });
  text.value = fromBox;
  const msg = h("div");
  const toLine = () => (status?.from ? tx("To {0}, from {1}, in the person's language.", to, status.from) : tx("To {0}, in the person's language.", to));
  const line = h("p", { class: "muted", style: "margin:0", dir: "auto", text: toLine() });
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const content = text.value.trim();
          if (!content) return;
          let sent;
          try {
            sent = await sending(() => api("POST", path, { content, to, key }));
          } catch (err) {
            const d = err?.details;
            const reason =
              d?.reason === "already_sent" && d.state === "uncertain" ? "already_sent_uncertain" : d?.reason === "being_sent" && d.repeat ? "being_sent_repeat" : d?.reason;
            if (reason === "contact_changed" && err.details.to) {
              // The person left another address after this was opened: shown, and sent only when asked again.
              to = err.details.to;
              line.textContent = toLine();
              msg.replaceChildren(notice(tx("The person left another address meanwhile: {0}. Check it and send again.", to), true));
              return;
            }
            msg.replaceChildren(reasons[reason] ? notice(reasons[reason], true) : errorNotice(err, form));
            return;
          }
          saved();
          // What was in the reply box went by e-mail: it leaves the box, which then counts as unsaved no longer.
          for (const box of present([input, boxNow()])) {
            if (!fromBox.trim() || box.value !== fromBox) continue;
            box.value = "";
            box.dispatchEvent(new Event("input", { bubbles: true }));
          }
          dlg.close();
          // 202: the mail server did not confirm it; it may have gone out, so it is kept, marked, and not sent again.
          if (sent?.viaUncertain) announce(tx("The mail server did not confirm the e-mail: it may have gone out. It is kept in the conversation; check before sending it again."));
          else announce(tx("Sent by e-mail to {0}.", sent?.viaAddress ?? to));
        }),
    },
    // Where it goes, that the address is the person's own, where answers go: read together, so set close.
    h(
      "div",
      { style: "display:grid;gap:6px" },
      line,
      h("p", { class: "muted", style: "margin:0", dir: "auto", text: tx("The address was typed by the person and is not verified: write only what answers the request.") }),
      status?.replyTo
        ? h("p", { class: "muted", style: "margin:0", dir: "auto", text: tx("Answers go to {0}.", status.replyTo) })
        : notice(tx("Answers to this e-mail are not read: it asks the person to come back to the site. To receive them, set the office e-mail in the assistant's handoff settings or in the group's contacts.")),
    ),
    field(tx("Reply"), text, tx("It ends with a line saying it answers the request left on the site. It is also kept in this conversation; the request stays as it is.")),
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Send by e-mail") }), { msg }),
  );
  const saved = guardUnsaved(form);
  const dlg = modal(tx("Reply by e-mail"), form);
}

/**
 * Beside the author and time of a reply that went by e-mail (`via`) in the Inbox thread: an envelope and «Sent by e-mail
 * to …» (the address only for those who reply to visitors, `viaAddress`).
 */
export const mailReplyMark = (m) =>
  m?.via === "email"
    ? h(
        "span",
        { class: "ib-msg-via", style: "display:inline-flex;align-items:center;gap:4px" },
        icon("mail"),
        h("span", {
          dir: "auto",
          text: m.viaUncertain
            ? m.viaAddress ? tx("E-mail to {0}, not confirmed by the mail server", m.viaAddress) : tx("E-mail not confirmed by the mail server")
            : m.viaAddress ? tx("Sent by e-mail to {0}", m.viaAddress) : tx("Sent by e-mail"),
        }),
      )
    : null;

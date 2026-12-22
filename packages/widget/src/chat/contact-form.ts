/**
 * The leave-a-contact form (1.0.49), with the widget's `contactForm` on: where the visitor would only get the office's
 * contacts (after the wait limit, or outside operator hours when a request is not passed on), they leave an e-mail or a
 * phone and an optional short message for the team. Checked as the server checks it; one form per notice, kept with
 * what was typed when the notice is drawn again. Sent like a question: with the privacy acknowledgement when the server
 * asks for it again (its notice shows when it is not given here), and never thanked for when a person joined meanwhile.
 */
import { ApiError, type Client } from "../client.js";
import { h, link } from "../dom.js";
import { webUrl } from "../links.js";
import type { Env } from "../state.js";
import type { ChatController } from "./controller.js";
import type { ViewMessage } from "./model.js";

/** As the server's limits (protocol HandoffContactRequest). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9][0-9 ()./-]*[0-9]$/;
const MESSAGE_MAX = 500;

export interface ContactDeps {
  env: Env;
  client: Client;
  chat: ChatController;
  announce(text: string): void;
}

const forms = new WeakMap<ViewMessage, HTMLElement>();
let ids = 0;

/**
 * What is wrong with each field, as a text for the visitor under it (1.0.55); empty when they can be sent. Neither given:
 * said under the e-mail field, the first one.
 */
export function contactProblems(t: Env["t"], email: string, phone: string): { email?: string; phone?: string } {
  if (!email && !phone) return { email: t.contactFormNeeded };
  return {
    ...(email && (email.length > 254 || !EMAIL.test(email)) ? { email: t.contactEmailInvalid } : {}),
    ...(phone && (phone.length > 30 || !PHONE.test(phone) || phone.replace(/\D/g, "").length < 5) ? { phone: t.contactPhoneInvalid } : {}),
  };
}

/** The form under the notice `vm`; null when the widget does not offer it or there is no conversation to leave it on. */
export function contactForm(d: ContactDeps, vm: ViewMessage): HTMLElement | null {
  if (d.env.cfg?.features.contactForm !== true || !d.env.cfg.handoff?.enabled) return null;
  const kept = forms.get(vm);
  if (kept) return kept;
  const t = d.env.t;
  const n = ++ids;
  /** Each field with its label above and what is wrong with it right under it (1.0.55), marked and announced there. */
  const field = (name: string, label: string, input: HTMLElement, error?: HTMLElement) =>
    h("div", { class: "ga-contact-field" }, h("label", { for: `ga-cf${n}-${name}`, text: label }), input, error);
  const fieldError = (name: string) => h("p", { id: `ga-cf${n}-${name}-error`, class: "ga-contact-error", role: "alert", hidden: true });
  const email = h("input", { id: `ga-cf${n}-email`, name: "email", type: "email", autocomplete: "email", inputmode: "email", maxlength: 254, dir: "ltr" });
  const phone = h("input", { id: `ga-cf${n}-phone`, name: "phone", type: "tel", autocomplete: "tel", inputmode: "tel", maxlength: 30, dir: "ltr" });
  const message = h("textarea", { id: `ga-cf${n}-message`, name: "message", rows: 2, maxlength: MESSAGE_MAX });
  const errors = { email: fieldError("email"), phone: fieldError("phone") };
  // What went wrong in sending (not with a field): by the button.
  const error = h("p", { id: `ga-cf${n}-error`, class: "ga-contact-error", role: "alert", hidden: true });
  const send = h("button", { type: "submit", class: "ga-btn ga-btn-primary", text: t.contactFormSend });
  const cfg = d.env.cfg;
  const privacy = webUrl(cfg.theme.privacyUrl || cfg.privacyAck?.url || null);
  const form = h(
    "form",
    { class: "ga-contact-form", novalidate: true, "aria-labelledby": `ga-cf${n}-title` },
    h("b", { id: `ga-cf${n}-title`, text: t.contactFormTitle }),
    h("p", { text: t.contactFormIntro }),
    field("email", t.contactFormEmail, email, errors.email),
    field("phone", t.contactFormPhone, phone, errors.phone),
    field("message", t.contactFormMessage, message),
    h("p", { class: "ga-contact-privacy" }, `${t.contactFormPrivacy} `, privacy ? link(t, privacy, "inline", {}, t.privacy) : null),
    error,
    send,
  );
  /** The problems shown, each under its field (none: all cleared); the focus on the first field to correct. */
  const show = (problems: { email?: string; phone?: string }) => {
    for (const [name, el] of [["email", email], ["phone", phone]] as const) {
      const text = problems[name];
      errors[name].textContent = text ?? "";
      errors[name].hidden = !text;
      el.setAttribute("aria-invalid", String(!!text));
      if (text) el.setAttribute("aria-describedby", errors[name].id);
      else el.removeAttribute("aria-describedby");
    }
    if (problems.email || problems.phone) (problems.email ? email : phone).focus();
  };
  // Read out by its role; the focus stays where the visitor sent from.
  const fail = (text: string) => {
    error.textContent = text;
    error.hidden = false;
  };
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (send.disabled) return;
    const body = { email: email.value.trim(), phone: phone.value.trim(), message: message.value.trim() };
    const problems = contactProblems(t, body.email, body.phone);
    error.hidden = true;
    show(problems);
    if (problems.email || problems.phone) return;
    const id = d.chat.conversationId;
    if (!id) return fail(t.contactFormFailed);
    send.disabled = true;
    // The form gives way to a line; the focus stays in the chat (the button it was on is gone), and the line is read out
    // once, by the live region.
    const closed = (text: string) => {
      const done = h("p", { class: "ga-contact-sent", tabindex: -1, text });
      form.replaceWith(done);
      forms.set(vm, done);
      done.focus();
      d.announce(text);
    };
    const fields = { ...(body.email ? { email: body.email } : {}), ...(body.phone ? { phone: body.phone } : {}), ...(body.message ? { message: body.message } : {}) };
    d.chat
      .withAck(id, () => d.chat.human.sent(() => d.client.handoffContact(id, fields)))
      .then((r) => {
        // Says where the answer will go (XC-26): the e-mail address, else the phone number left.
        closed(t.contactFormSent.replace("{contact}", body.email || body.phone));
        d.chat.human.contactLeft(id, r);
      })
      .catch((err: unknown) => {
        send.disabled = false;
        // Not acknowledged here (a newer notice, or asked again after some days): its notice shows; the form keeps what was typed.
        if (d.chat.ackRefused(err)) return;
        if (err instanceof ApiError && err.status === 409 && (err.details as { reason?: unknown } | null)?.reason === "handoff_taken") return closed(t.contactFormTaken);
        fail(err instanceof ApiError && err.status === 400 ? t.contactFormInvalid : err instanceof ApiError && err.code === "rate_limited" ? t.handoffLimited : t.contactFormFailed);
      });
  });
  forms.set(vm, form);
  return form;
}

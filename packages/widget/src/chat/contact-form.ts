/**
 * The leave-a-contact form (1.0.49), with the widget's `contactForm` on: where the visitor would only get the office's
 * contacts (after the wait limit, or outside operator hours when a request is not passed on), they leave an e-mail or a
 * phone and an optional short message for the team. Checked as the server checks it; one form per notice, kept with
 * what was typed when the notice is drawn again. Sent like a question: with the privacy acknowledgement when the server
 * asks for it again (its notice shows when it is not given here), and never thanked for when a person joined meanwhile.
 */
import { ApiError, teamGone, type Client } from "../client.js";
import { h, link } from "../dom.js";
import { webUrl } from "../links.js";
import { RTL } from "../shared.js";
import type { Env } from "../state.js";
import type { ChatController } from "./controller.js";
import type { ViewMessage } from "./model.js";

/** As the server's limits (protocol HandoffContactRequest). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9][0-9 ()./-]*[0-9]$/;
const MESSAGE_MAX = 500;

export interface ContactDeps {
  /** Its texts (`env.t`) in `lang` (1.0.54: the request's language). */
  env: Env;
  lang: string;
  client: Client;
  chat: ChatController;
  announce(text: string): void;
  /** The group chosen on the card whose answer offered the form (1.0.55; null: none): the contact goes there. Absent: no such card. */
  team?: string | null;
}

const forms = new WeakMap<ViewMessage, HTMLElement>();
let ids = 0;

/** What is wrong with the fields, as a text for the visitor, and the field to correct; null when they can be sent. */
export function contactProblem(t: Env["t"], email: string, phone: string): [text: string, field: "email" | "phone"] | null {
  if (!email && !phone) return [t.contactFormNeeded, "email"];
  if (email && (email.length > 254 || !EMAIL.test(email))) return [t.contactFormEmailInvalid, "email"];
  if (phone && (phone.length > 30 || !PHONE.test(phone) || phone.replace(/\D/g, "").length < 5)) return [t.contactFormPhoneInvalid, "phone"];
  return null;
}

/**
 * The form under the notice `vm`; null when the widget does not offer it or there is no conversation to leave it on.
 * `given` (1.0.54): a contact was left for the open request; on this notice (true) the line of thanks, not an empty form
 * again (a reload), and on an older one (false) nothing.
 */
export function contactForm(d: ContactDeps, vm: ViewMessage, given?: boolean): HTMLElement | null {
  if (d.env.cfg?.features.contactForm !== true || !d.env.cfg.handoff?.enabled) return null;
  const kept = forms.get(vm);
  const t = d.env.t;
  // This page's own line once sent, or its form while it is sent; else a contact left elsewhere (another tab, before a
  // reload) wins over a form kept here.
  if (kept && (kept.tagName !== "FORM" || kept.getAttribute("aria-busy") === "true")) return kept;
  const lang = { lang: d.lang, dir: RTL.has(d.lang) ? "rtl" : "ltr" };
  if (given !== undefined) return given ? h("p", { class: "ga-contact-sent", ...lang, text: t.contactFormSent }) : null;
  // Drawn again in the request's language once its texts are here (an untouched form).
  if (kept?.lang === d.lang) return kept;
  const n = ++ids;
  const field = (name: string, label: string, input: HTMLElement) =>
    h("label", { class: "ga-contact-field", for: `ga-cf${n}-${name}` }, h("span", { text: label }), input);
  const email = h("input", { id: `ga-cf${n}-email`, name: "email", type: "email", autocomplete: "email", inputmode: "email", maxlength: 254, dir: "ltr" });
  const phone = h("input", { id: `ga-cf${n}-phone`, name: "phone", type: "tel", autocomplete: "tel", inputmode: "tel", maxlength: 30, dir: "ltr" });
  const message = h("textarea", { id: `ga-cf${n}-message`, name: "message", rows: 2, maxlength: MESSAGE_MAX });
  const error = h("p", { id: `ga-cf${n}-error`, class: "ga-contact-error", role: "alert", hidden: true });
  const send = h("button", { type: "submit", class: "ga-btn ga-btn-primary", text: t.contactFormSend });
  const cfg = d.env.cfg;
  const privacy = webUrl(cfg.theme.privacyUrl || cfg.privacyAck?.url || null);
  const note = h("p", { class: "ga-contact-privacy" }, `${t.contactFormPrivacy} `, privacy ? link(t, privacy, "inline", {}, t.privacy) : null);
  const form = h(
    "form",
    { class: "ga-contact-form", novalidate: true, "aria-labelledby": `ga-cf${n}-title`, ...lang },
    h("b", { id: `ga-cf${n}-title`, text: t.contactFormTitle }),
    h("p", { text: t.contactFormIntro }),
    field("email", t.contactFormEmail, email),
    field("phone", t.contactFormPhone, phone),
    field("message", t.contactFormMessage, message),
    error,
    note,
    send,
  );
  // The error under the field to correct (1.0.54), which alone is marked and described by it; one that is no field's (not
  // sent, refused by the server) is the form's, before its button, with no field marked.
  const fail = (text: string, field: HTMLElement | null) => {
    error.textContent = text;
    error.hidden = false;
    if (field) field.closest("label")!.after(error);
    else note.before(error);
    for (const el of [email, phone]) {
      if (el === field) el.setAttribute("aria-describedby", error.id);
      else el.removeAttribute("aria-describedby");
      el.setAttribute("aria-invalid", String(el === field));
    }
    field?.focus();
  };
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (send.disabled) return;
    const body = { email: email.value.trim(), phone: phone.value.trim(), message: message.value.trim() };
    const problem = contactProblem(t, body.email, body.phone);
    if (problem) return fail(problem[0], problem[1] === "email" ? email : phone);
    const id = d.chat.conversationId;
    if (!id) return fail(t.contactFormFailed, null);
    send.disabled = true;
    form.setAttribute("aria-busy", "true");
    error.hidden = true;
    // The form gives way to a line; the focus stays in the chat (the button it was on is gone), and the line is read out
    // once, by the live region.
    const closed = (text: string) => {
      const done = h("p", { class: "ga-contact-sent", tabindex: -1, ...lang, text });
      form.replaceWith(done);
      forms.set(vm, done);
      done.focus();
      d.announce(text);
    };
    const fields = {
      ...(body.email ? { email: body.email } : {}),
      ...(body.phone ? { phone: body.phone } : {}),
      ...(body.message ? { message: body.message } : {}),
      ...(d.team !== undefined ? { teamId: d.team } : {}),
    };
    d.chat
      .withAck(id, () => d.client.handoffContact(id, fields))
      .then((r) => {
        closed(t.contactFormSent);
        d.chat.human.contactLeft(id, r);
      })
      .catch((err: unknown) => {
        send.disabled = false;
        form.removeAttribute("aria-busy");
        // Not acknowledged here (a newer notice, or asked again after some days): its notice shows; the form keeps what was typed.
        if (d.chat.ackRefused(err)) return;
        if (err instanceof ApiError && err.status === 409 && (err.details as { reason?: unknown } | null)?.reason === "handoff_taken") return closed(t.contactFormTaken);
        // The group chosen is no longer offered (1.0.55): the form goes, nothing was left; the card asks again, saying so.
        if (teamGone(err)) {
          const gone = h("span", { hidden: true });
          form.replaceWith(gone);
          forms.set(vm, gone);
          return void d.chat.human.regroup();
        }
        fail(err instanceof ApiError && err.status === 400 ? t.contactFormInvalid : t.contactFormFailed, null);
      });
  });
  forms.set(vm, form);
  return form;
}

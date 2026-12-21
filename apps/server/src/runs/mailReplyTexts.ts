/**
 * The e-mail a person of the team sends to a visitor who left an address with the leave-a-contact form (1.0.55), in the
 * language of the conversation, plain text: the reply as written, then a short footer in the organization's name saying
 * it answers the request left on the website, and what to do if the reader left none (the address is not verified).
 * Nothing else of the visitor's: not their message, their phone or the conversation. The polite form of address
 * where the language has one, as an office writes.
 */
import type { Language } from "../i18n/languages/index.js";
import { oneLine } from "./handoffMailTexts.js";

interface ReplyWords {
  subject: (organisation: string) => string;
  footer: (organisation: string) => string;
  notYours: string;
}

export const MAIL_REPLY_TEXTS = {
  en: {
    subject: (o) => `${o}: reply to your request`,
    footer: (o) => `${o}: a reply to the request you left on the website.`,
    notYours: "If you did not leave a request, you can ignore this e-mail.",
  },
  it: {
    subject: (o) => `${o}: risposta alla Sua richiesta`,
    footer: (o) => `${o}: risposta alla richiesta che ha lasciato sul sito.`,
    notYours: "Se non ha lasciato nessuna richiesta, può ignorare questa e-mail.",
  },
  zh: {
    subject: (o) => `${o}：对您请求的回复`,
    footer: (o) => `${o}：这是对您在网站上留下的请求的回复。`,
    notYours: "如果您没有留下过请求，请忽略此邮件。",
  },
  es: {
    subject: (o) => `${o}: respuesta a su solicitud`,
    footer: (o) => `${o}: respuesta a la solicitud que dejó en el sitio web.`,
    notYours: "Si no dejó ninguna solicitud, puede ignorar este correo.",
  },
  fr: {
    subject: (o) => `${o} : réponse à votre demande`,
    footer: (o) => `${o} : réponse à la demande que vous avez laissée sur le site.`,
    notYours: "Si vous n'avez laissé aucune demande, vous pouvez ignorer ce message.",
  },
  de: {
    subject: (o) => `${o}: Antwort auf Ihre Anfrage`,
    footer: (o) => `${o}: Antwort auf die Anfrage, die Sie auf der Website hinterlassen haben.`,
    notYours: "Wenn Sie keine Anfrage hinterlassen haben, können Sie diese E-Mail ignorieren.",
  },
  ja: {
    subject: (o) => `${o}：お問い合わせへの回答`,
    footer: (o) => `${o}：ウェブサイトでお寄せいただいたお問い合わせへの回答です。`,
    notYours: "お心当たりがない場合は、このメールを破棄してください。",
  },
  pt: {
    subject: (o) => `${o}: resposta ao seu pedido`,
    footer: (o) => `${o}: resposta ao pedido que deixou no site.`,
    notYours: "Se não deixou nenhum pedido, pode ignorar este e-mail.",
  },
  sl: {
    subject: (o) => `${o}: odgovor na vašo zahtevo`,
    footer: (o) => `${o}: odgovor na zahtevo, ki ste jo oddali na spletni strani.`,
    notYours: "Če niste oddali zahteve, lahko to sporočilo prezrete.",
  },
  ro: {
    subject: (o) => `${o}: răspuns la solicitarea dumneavoastră`,
    footer: (o) => `${o}: răspuns la solicitarea pe care ați lăsat-o pe site.`,
    notYours: "Dacă nu ați lăsat nicio solicitare, puteți ignora acest e-mail.",
  },
  sq: {
    subject: (o) => `${o}: përgjigje për kërkesën tuaj`,
    footer: (o) => `${o}: përgjigje për kërkesën që keni lënë në faqen e internetit.`,
    notYours: "Nëse nuk keni lënë asnjë kërkesë, mund ta shpërfillni këtë e-mail.",
  },
  ar: {
    subject: (o) => `${o}: ردّ على طلبكم`,
    footer: (o) => `${o}: ردّ على الطلب الذي تركتموه على الموقع الإلكتروني.`,
    notYours: "إذا لم تتركوا أي طلب، يمكنكم تجاهل هذه الرسالة.",
  },
  uk: {
    subject: (o) => `${o}: відповідь на ваш запит`,
    footer: (o) => `${o}: відповідь на запит, який ви залишили на вебсайті.`,
    notYours: "Якщо ви не залишали запиту, можете проігнорувати цей лист.",
  },
} as const satisfies Record<Language, ReplyWords>;

/** The subject and text of a reply by e-mail: the reply as written, a line, the footer. */
export function mailReplyMail(p: { organisation: string; content: string }, lang: Language): { subject: string; text: string } {
  const w: ReplyWords = MAIL_REPLY_TEXTS[lang];
  const org = oneLine(p.organisation);
  const body = p.content.replace(/\r\n?/g, "\n").trim();
  return { subject: w.subject(org), text: `${body}\n\n-- \n${w.footer(org)}\n${w.notYours}\n` };
}

/**
 * The e-mail a person of the team sends to a visitor who left an address with the leave-a-contact form (1.0.55), in the
 * language of the conversation, plain text: the reply as written, then a short footer in the organization's name saying
 * it answers the request left on the website, and what to do if the reader left none (the address is not verified).
 * When the office has no public address for answers (Reply-To), one more line says answers to it are not read and to go
 * back to the website. Nothing else of the visitor's: not their message, their phone or the conversation. The polite form of address
 * where the language has one, as an office writes; in Italian impersonal, as the built-in visitor texts.
 */
import type { Language } from "../i18n/languages/index.js";
import { oneLine } from "./handoffMailTexts.js";

interface ReplyWords {
  subject: (organisation: string) => string;
  footer: (organisation: string) => string;
  notYours: string;
  /** When the office has no public address to answer to: answers to the e-mail are not read. */
  noReplies: string;
}

export const MAIL_REPLY_TEXTS = {
  en: {
    subject: (o) => `${o}: reply to your request`,
    footer: (o) => `${o}: a reply to the request you left on the website.`,
    notYours: "If you did not leave a request, you can ignore this e-mail.",
    noReplies: "Replies to this e-mail are not read: to continue, go back to the website.",
  },
  it: {
    subject: (o) => `${o}: risposta alla richiesta`,
    footer: (o) => `${o}: risposta alla richiesta lasciata sul sito.`,
    notYours: "Se non è stata lasciata alcuna richiesta, questa e-mail può essere ignorata.",
    noReplies: "Questa e-mail non riceve risposte: per continuare, tornare sul sito.",
  },
  zh: {
    subject: (o) => `${o}：对您请求的回复`,
    footer: (o) => `${o}：这是对您在网站上留下的请求的回复。`,
    notYours: "如果您没有留下过请求，请忽略此邮件。",
    noReplies: "此邮件不接收回复：如需继续，请回到网站。",
  },
  es: {
    subject: (o) => `${o}: respuesta a su solicitud`,
    footer: (o) => `${o}: respuesta a la solicitud que dejó en el sitio web.`,
    notYours: "Si no dejó ninguna solicitud, puede ignorar este correo.",
    noReplies: "Este correo no recibe respuestas: para continuar, vuelva al sitio web.",
  },
  fr: {
    subject: (o) => `${o} : réponse à votre demande`,
    footer: (o) => `${o} : réponse à la demande que vous avez laissée sur le site.`,
    notYours: "Si vous n'avez laissé aucune demande, vous pouvez ignorer ce message.",
    noReplies: "Ce message ne reçoit pas de réponses : pour continuer, revenez sur le site.",
  },
  de: {
    subject: (o) => `${o}: Antwort auf Ihre Anfrage`,
    footer: (o) => `${o}: Antwort auf die Anfrage, die Sie auf der Website hinterlassen haben.`,
    notYours: "Wenn Sie keine Anfrage hinterlassen haben, können Sie diese E-Mail ignorieren.",
    noReplies: "Antworten auf diese E-Mail werden nicht gelesen: Um fortzufahren, kehren Sie bitte zur Website zurück.",
  },
  ja: {
    subject: (o) => `${o}：お問い合わせへの回答`,
    footer: (o) => `${o}：ウェブサイトでお寄せいただいたお問い合わせへの回答です。`,
    notYours: "お心当たりがない場合は、このメールを破棄してください。",
    noReplies: "このメールには返信できません。続けるには、ウェブサイトにお戻りください。",
  },
  pt: {
    subject: (o) => `${o}: resposta ao seu pedido`,
    footer: (o) => `${o}: resposta ao pedido que deixou no site.`,
    notYours: "Se não deixou nenhum pedido, pode ignorar este e-mail.",
    noReplies: "Este e-mail não recebe respostas: para continuar, volte ao site.",
  },
  sl: {
    subject: (o) => `${o}: odgovor na vašo zahtevo`,
    footer: (o) => `${o}: odgovor na zahtevo, ki ste jo oddali na spletni strani.`,
    notYours: "Če niste oddali zahteve, lahko to sporočilo prezrete.",
    noReplies: "Na to sporočilo ni mogoče odgovoriti: za nadaljevanje se vrnite na spletno stran.",
  },
  ro: {
    subject: (o) => `${o}: răspuns la solicitarea dumneavoastră`,
    footer: (o) => `${o}: răspuns la solicitarea pe care ați lăsat-o pe site.`,
    notYours: "Dacă nu ați lăsat nicio solicitare, puteți ignora acest e-mail.",
    noReplies: "Acest e-mail nu primește răspunsuri: pentru a continua, reveniți pe site.",
  },
  sq: {
    subject: (o) => `${o}: përgjigje për kërkesën tuaj`,
    footer: (o) => `${o}: përgjigje për kërkesën që keni lënë në faqen e internetit.`,
    notYours: "Nëse nuk keni lënë asnjë kërkesë, mund ta shpërfillni këtë e-mail.",
    noReplies: "Ky e-mail nuk merr përgjigje: për të vazhduar, kthehuni në faqen e internetit.",
  },
  ar: {
    subject: (o) => `${o}: ردّ على طلبكم`,
    footer: (o) => `${o}: ردّ على الطلب الذي تركتموه على الموقع الإلكتروني.`,
    notYours: "إذا لم تتركوا أي طلب، يمكنكم تجاهل هذه الرسالة.",
    noReplies: "لا تُقرأ الردود على هذه الرسالة: للمتابعة، يُرجى العودة إلى الموقع الإلكتروني.",
  },
  uk: {
    subject: (o) => `${o}: відповідь на ваш запит`,
    footer: (o) => `${o}: відповідь на запит, який ви залишили на вебсайті.`,
    notYours: "Якщо ви не залишали запиту, можете проігнорувати цей лист.",
    noReplies: "Відповіді на цей лист не читаються: щоб продовжити, поверніться на вебсайт.",
  },
} as const satisfies Record<Language, ReplyWords>;

/** The subject and text of a reply by e-mail: the reply as written, a line, the footer (`answered`: the office reads answers). */
export function mailReplyMail(p: { organisation: string; content: string; answered: boolean }, lang: Language): { subject: string; text: string } {
  const w: ReplyWords = MAIL_REPLY_TEXTS[lang];
  const org = oneLine(p.organisation);
  const body = p.content.replace(/\r\n?/g, "\n").trim();
  return { subject: w.subject(org), text: `${body}\n\n-- \n${w.footer(org)}\n${p.answered ? "" : `${w.noReplies}\n`}${w.notYours}\n` };
}

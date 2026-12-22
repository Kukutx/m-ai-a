/**
 * The e-mail to the office about requests for a person (1.0.55), in English, Italian and Chinese, plain text, in the
 * language of the console's other e-mails (mailLanguage). It names the organization, the channel, the time and a link to
 * the request in the console, and never anything the person wrote or left: no message, no title, no reason, no contact.
 */
import { mailLanguage, type MailLanguage } from "../auth/mailTexts.js";

export type NoticeKind = "waiting" | "outside" | "contact" | "reminder";

export interface NoticeItem {
  kind: NoticeKind;
  /** The widget's or channel's name, as the organization set it. */
  channel: string;
  /** When the person started waiting, or left the contact (`contact`). */
  at: Date;
  /** The request in the console's Inbox. */
  link: string;
}

const LOCALE: Record<MailLanguage, string> = { en: "en-GB", it: "it-IT", zh: "zh-CN" };

/** A time in the organization's time zone (its operator hours'), else UTC, with the zone named. */
export function timeText(at: Date, timeZone: string | null, lang: MailLanguage): string {
  const zone = timeZone ?? "UTC";
  const text = new Intl.DateTimeFormat(LOCALE[lang], { timeZone: zone, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return `${text} (${zone})`;
}

/** A name set in the console, on one line and short: it goes into a subject. */
export const oneLine = (s: string, max = 80): string => {
  const line = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

interface Words {
  heading: Record<NoticeKind, string>;
  subject: Record<NoticeKind, (channel: string) => string>;
  many: (n: number, organisation: string) => string;
  intro: (n: number, organisation: string) => string;
  channel: string;
  since: string;
  left: string;
  open: string;
  nothingWritten: string;
  why: (organisation: string) => string;
  testSubject: (organisation: string) => string;
  testText: (organisation: string) => string;
}

const W: Record<MailLanguage, Words> = {
  en: {
    heading: {
      waiting: "Waiting for a person, and nobody who answers is online and available",
      outside: "Request left outside operator hours",
      contact: "Contact left: the team is to answer",
      reminder: "Still waiting: nobody has taken the request",
    },
    subject: {
      waiting: (c) => `Someone is waiting for a person: ${c}`,
      outside: (c) => `Request left outside operator hours: ${c}`,
      contact: (c) => `A contact was left for the team: ${c}`,
      reminder: (c) => `Still waiting for a person: ${c}`,
    },
    many: (n, o) => `${o}: ${n} requests for a person`,
    intro: (n, o) => `${o}: ${n === 1 ? "a request for a person" : `${n} requests for a person`} in the assistant's console.`,
    channel: "Channel",
    since: "Since",
    left: "Left at",
    open: "Open",
    nothingWritten: "What the person wrote is not in this e-mail: open the request in the console to read it and answer.",
    why: (o) => `You get this e-mail because this address is set for ${o} in the console, under Operator hours → E-mail to the office.`,
    testSubject: (o) => `Test: e-mail to the office for ${o}`,
    testText: (o) =>
      `This is a test from the assistant's console of ${o}.\n\nWhen someone waits for a person and nobody who answers is online and available, or leaves a contact, this address gets a short e-mail with the channel, the time and a link to the request: never what the person wrote.\n\nNothing to do.`,
  },
  it: {
    heading: {
      waiting: "In attesa di un operatore, e nessuno che può rispondere è collegato e disponibile",
      outside: "Richiesta lasciata fuori orario",
      contact: "Contatto lasciato: il team deve rispondere",
      reminder: "Ancora in attesa: nessuno ha preso in carico la richiesta",
    },
    subject: {
      waiting: (c) => `Una persona attende un operatore: ${c}`,
      outside: (c) => `Richiesta lasciata fuori orario: ${c}`,
      contact: (c) => `Una persona ha lasciato un contatto: ${c}`,
      reminder: (c) => `Ancora in attesa di un operatore: ${c}`,
    },
    many: (n, o) => `${o}: ${n} richieste di un operatore`,
    intro: (n, o) => `${o}: ${n === 1 ? "una richiesta di un operatore" : `${n} richieste di un operatore`} nella console dell'assistente.`,
    channel: "Canale",
    since: "Dalle",
    left: "Lasciato alle",
    open: "Apri",
    nothingWritten: "Quello che la persona ha scritto non è in questa e-mail: apri la richiesta nella console per leggerla e rispondere.",
    why: (o) => `Ricevi questa e-mail perché questo indirizzo è impostato per ${o} nella console, in Orari degli operatori → E-mail all'ufficio.`,
    testSubject: (o) => `Prova: e-mail all'ufficio per ${o}`,
    testText: (o) =>
      `Questa è una prova dalla console dell'assistente di ${o}.\n\nQuando una persona attende un operatore e nessuno che può rispondere è collegato e disponibile, o lascia un contatto, questo indirizzo riceve una breve e-mail con il canale, l'ora e un link alla richiesta: mai quello che la persona ha scritto.\n\nNon devi fare nulla.`,
  },
  zh: {
    heading: {
      waiting: "正在等待工作人员，且没有能回复的人在线并可用",
      outside: "在服务时间外留下的请求",
      contact: "已留下联系方式：需要团队回复",
      reminder: "仍在等待：还没有人接手此请求",
    },
    subject: {
      waiting: (c) => `有人在等待工作人员：${c}`,
      outside: (c) => `服务时间外留下的请求：${c}`,
      contact: (c) => `有人为团队留下了联系方式：${c}`,
      reminder: (c) => `仍在等待工作人员：${c}`,
    },
    many: (n, o) => `${o}：${n} 个人工请求`,
    intro: (n, o) => `${o}：助手控制台中有 ${n} 个人工请求。`,
    channel: "渠道",
    since: "开始于",
    left: "留下时间",
    open: "打开",
    nothingWritten: "此邮件不包含对方写的任何内容：请在控制台中打开请求查看并回复。",
    why: (o) => `你收到此邮件，是因为在 ${o} 的控制台“人工服务时间 → 发给办公室的邮件”中设置了此地址。`,
    testSubject: (o) => `测试：${o} 发给办公室的邮件`,
    testText: (o) =>
      `这是来自 ${o} 助手控制台的测试邮件。\n\n当有人等待工作人员而没有能回复的人在线并可用，或有人留下联系方式时，此地址会收到一封简短的邮件，包含渠道、时间和请求链接，绝不包含对方写的内容。\n\n无需任何操作。`,
  },
};

/** Subject and text of one e-mail about `items` (at least one), for the organization `organisation`. */
export function noticeMail(p: { organisation: string; items: NoticeItem[]; timeZone: string | null }, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const w = W[lang];
  const organisation = oneLine(p.organisation);
  const [first] = p.items;
  const subject = p.items.length === 1 ? w.subject[first!.kind](oneLine(first!.channel)) : w.many(p.items.length, organisation);
  const blocks = p.items.map((item, i) =>
    [
      `${i + 1}. ${w.heading[item.kind]}`,
      `   ${w.channel}: ${oneLine(item.channel)}`,
      `   ${item.kind === "contact" ? w.left : w.since}: ${timeText(item.at, p.timeZone, lang)}`,
      `   ${w.open}: ${item.link}`,
    ].join("\n"),
  );
  const text = [w.intro(p.items.length, organisation), blocks.join("\n\n"), w.nothingWritten, w.why(organisation)].join("\n\n");
  return { subject: oneLine(subject, 160), text };
}

/** The test e-mail of the setting. */
export function testMail(organisation: string, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const w = W[lang];
  return { subject: w.testSubject(oneLine(organisation)), text: w.testText(oneLine(organisation)) };
}

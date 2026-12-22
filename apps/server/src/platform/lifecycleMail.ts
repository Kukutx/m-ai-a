/**
 * E-mails about an organization's lifecycle (1.0.55), to its owners: a deletion scheduled or cancelled, a recovery
 * of access started, approved, cancelled, and its set-password link. Plain text, in the installation's language
 * (mailLanguage), like the console's other e-mails. Only names, times, the operator's name and what the operator
 * typed as the reason and the ticket: never a link to anything but this server's console.
 */
import { mailLanguage, type MailLanguage } from "../auth/mailTexts.js";

export type LifecycleMail =
  | { kind: "deletion-scheduled"; organisation: string; at: Date; reason: string }
  | { kind: "deletion-cancelled"; organisation: string }
  | { kind: "recovery-started"; organisation: string; by: string; email: string; newAddress: boolean; sendAfter: Date | null; reason: string; ticket: string; consoleUrl: string }
  | { kind: "recovery-approved"; organisation: string; by: string; email: string; sendAfter: Date }
  | { kind: "recovery-cancelled"; organisation: string; by: string; email: string }
  | { kind: "recovery-link"; organisation: string; url: string; hours: number; ticket: string };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

type Texts = { [K in LifecycleMail["kind"]]: (p: Extract<LifecycleMail, { kind: K }>) => [string, string] };

const T: Record<MailLanguage, Texts> = {
  en: {
    "deletion-scheduled": (p) => [
      `${p.organisation} will be deleted on ${when(p.at)}`,
      `Your provider scheduled the deletion of the organization ${p.organisation} for ${when(p.at)}. Then its assistants, knowledge, conversations, people and settings are deleted for good.\n\nReason given: ${p.reason}\n\nIf this is a mistake, contact your provider before that time: until then the deletion can be cancelled.`,
    ],
    "deletion-cancelled": (p) => [
      `The deletion of ${p.organisation} was cancelled`,
      `Your provider cancelled the scheduled deletion of the organization ${p.organisation}. Nothing was deleted.`,
    ],
    "recovery-started": (p) => [
      `Recovery of access started: ${p.organisation} console`,
      `${p.by}, of your provider, started a recovery of access to the ${p.organisation} console.\n\n` +
        `A link to set a password will be sent to ${p.email}${p.newAddress ? ", an address not yet in the organization, which a second person of the provider must approve first" : ""}` +
        `${p.sendAfter ? ` on ${when(p.sendAfter)}` : ""}.\n\nReason given: ${p.reason}\nTicket: ${p.ticket}\n\n` +
        `If your organization did not ask for this, an owner or admin can cancel it until then: sign in at ${p.consoleUrl}, Settings, "Recovery of access". Or tell your provider at once.`,
    ],
    "recovery-approved": (p) => [
      `Recovery of access approved: ${p.organisation} console`,
      `${p.by}, of your provider, approved the recovery of access to the ${p.organisation} console. The link to set a password goes to ${p.email} on ${when(p.sendAfter)}, unless an owner or admin cancels it before then.`,
    ],
    "recovery-cancelled": (p) => [
      `Recovery of access cancelled: ${p.organisation} console`,
      `${p.by} cancelled the recovery of access to the ${p.organisation} console. No link is sent to ${p.email}.`,
    ],
    "recovery-link": (p) => [
      `Set your password: ${p.organisation} console`,
      `Your provider restored your access to the ${p.organisation} console (ticket ${p.ticket}).\n\nSet your password here (the link works once, for ${p.hours} hours):\n${p.url}\n\nIf you did not expect this, ignore this message and tell your provider.`,
    ],
  },
  it: {
    "deletion-scheduled": (p) => [
      `${p.organisation} sarà eliminata il ${when(p.at)}`,
      `Il fornitore ha programmato l'eliminazione dell'organizzazione ${p.organisation} per il ${when(p.at)}. In quel momento assistenti, conoscenze, conversazioni, persone e impostazioni saranno eliminati definitivamente.\n\nMotivo indicato: ${p.reason}\n\nSe è un errore, contatta il fornitore prima di quel momento: fino ad allora l'eliminazione si può annullare.`,
    ],
    "deletion-cancelled": (p) => [
      `L'eliminazione di ${p.organisation} è stata annullata`,
      `Il fornitore ha annullato l'eliminazione programmata dell'organizzazione ${p.organisation}. Non è stato eliminato nulla.`,
    ],
    "recovery-started": (p) => [
      `Avviato un recupero dell'accesso: console di ${p.organisation}`,
      `${p.by}, del fornitore, ha avviato un recupero dell'accesso alla console di ${p.organisation}.\n\n` +
        `Un link per impostare la password sarà inviato a ${p.email}${p.newAddress ? ", un indirizzo non ancora presente nell'organizzazione, che prima deve essere approvato da una seconda persona del fornitore" : ""}` +
        `${p.sendAfter ? ` il ${when(p.sendAfter)}` : ""}.\n\nMotivo indicato: ${p.reason}\nRichiesta di assistenza: ${p.ticket}\n\n` +
        `Se la tua organizzazione non l'ha chiesto, un proprietario o un amministratore può annullarlo fino ad allora: accedi a ${p.consoleUrl}, Impostazioni, "Recupero dell'accesso". Oppure avvisa subito il fornitore.`,
    ],
    "recovery-approved": (p) => [
      `Recupero dell'accesso approvato: console di ${p.organisation}`,
      `${p.by}, del fornitore, ha approvato il recupero dell'accesso alla console di ${p.organisation}. Il link per impostare la password sarà inviato a ${p.email} il ${when(p.sendAfter)}, a meno che un proprietario o un amministratore lo annulli prima.`,
    ],
    "recovery-cancelled": (p) => [
      `Recupero dell'accesso annullato: console di ${p.organisation}`,
      `${p.by} ha annullato il recupero dell'accesso alla console di ${p.organisation}. Nessun link sarà inviato a ${p.email}.`,
    ],
    "recovery-link": (p) => [
      `Imposta la tua password: console di ${p.organisation}`,
      `Il fornitore ha ripristinato il tuo accesso alla console di ${p.organisation} (richiesta ${p.ticket}).\n\nImposta la password qui (il link funziona una volta, per ${p.hours} ore):\n${p.url}\n\nSe non te lo aspettavi, ignora questo messaggio e avvisa il fornitore.`,
    ],
  },
  zh: {
    "deletion-scheduled": (p) => [
      `${p.organisation} 将于 ${when(p.at)} 被删除`,
      `服务商已安排在 ${when(p.at)} 删除组织 ${p.organisation}。届时其助手、知识库、对话、人员和设置将被永久删除。\n\n给出的原因：${p.reason}\n\n如果这是误操作，请在此之前联系服务商：在那之前删除可以取消。`,
    ],
    "deletion-cancelled": (p) => [
      `${p.organisation} 的删除已取消`,
      `服务商已取消组织 ${p.organisation} 的计划删除。没有任何内容被删除。`,
    ],
    "recovery-started": (p) => [
      `已发起访问恢复：${p.organisation} 控制台`,
      `服务商的 ${p.by} 发起了对 ${p.organisation} 控制台的访问恢复。\n\n` +
        `设置密码的链接将发送到 ${p.email}${p.newAddress ? "（该地址尚不属于本组织，须先由服务商的另一位人员批准）" : ""}` +
        `${p.sendAfter ? `，时间为 ${when(p.sendAfter)}` : ""}。\n\n给出的原因：${p.reason}\n工单：${p.ticket}\n\n` +
        `如果你的组织没有提出此请求，所有者或管理员可在此之前取消：登录 ${p.consoleUrl}，进入“设置”中的“访问恢复”。或立即告知服务商。`,
    ],
    "recovery-approved": (p) => [
      `访问恢复已批准：${p.organisation} 控制台`,
      `服务商的 ${p.by} 已批准对 ${p.organisation} 控制台的访问恢复。设置密码的链接将于 ${when(p.sendAfter)} 发送到 ${p.email}，除非所有者或管理员在此之前取消。`,
    ],
    "recovery-cancelled": (p) => [
      `访问恢复已取消：${p.organisation} 控制台`,
      `${p.by} 取消了对 ${p.organisation} 控制台的访问恢复。不会向 ${p.email} 发送链接。`,
    ],
    "recovery-link": (p) => [
      `设置你的密码：${p.organisation} 控制台`,
      `服务商已恢复你对 ${p.organisation} 控制台的访问（工单 ${p.ticket}）。\n\n在此设置密码（链接仅可使用一次，有效期 ${p.hours} 小时）：\n${p.url}\n\n如果你没有预期收到此邮件，请忽略并告知服务商。`,
    ],
  },
};

/** Subject and text of one lifecycle e-mail. */
export function lifecycleMailText(m: LifecycleMail, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const [subject, text] = (T[lang][m.kind] as (p: LifecycleMail) => [string, string])(m);
  return { subject, text };
}

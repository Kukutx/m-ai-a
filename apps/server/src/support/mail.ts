/**
 * E-mails to a customer's owners about support access, plain text in English, Italian or Chinese (the installation's
 * language, as the console's other e-mails): a request waiting for them, an approval by their standing rule, an
 * extension asked for, and an operator entering their console. Sent after the change is saved; a failure is logged and
 * counted, never an error (lib/mail.ts trySend). Without mail set up nothing is sent: the console shows the same.
 */
import type { SupportScope } from "@m-ai-a/protocol";
import { mailLanguage, type MailLanguage } from "../auth/mailTexts.js";
import type { Services } from "../http/env.js";
import { trySend } from "../lib/mail.js";
import type { GrantRow } from "./grants.js";

export type SupportMailKind = "requested" | "standing" | "extension" | "started";

const when = (d: Date | null) => (d ? `${d.toISOString().slice(0, 16).replace("T", " ")} UTC` : "?");
/** The operator's words without any address in them: the e-mail comes from the server, and carries no link but the console's. */
const plain = (text: string) => text.replace(/[a-z][a-z0-9+.-]{0,31}:\/\/\S+/gi, "[…]").replace(/\s+/g, " ").trim().slice(0, 500);

const SCOPES: Record<MailLanguage, Record<SupportScope, string>> = {
  en: { configuration: "configuration and figures, read only", conversations: "configuration, figures and conversations, read only", write: "configuration, with changes to assistants, knowledge, playbooks and quality tests" },
  it: { configuration: "configurazione e dati, sola lettura", conversations: "configurazione, dati e conversazioni, sola lettura", write: "configurazione, con modifiche ad assistenti, conoscenza, playbook e test di qualità" },
  zh: { configuration: "配置与数据，只读", conversations: "配置、数据与对话，只读", write: "配置，并可修改助手、知识库、操作手册与质量测试" },
};

interface Facts {
  organisation: string;
  provider: string;
  operator: string;
  scope: string;
  hours: number;
  reason: string;
  ticket: string;
  until: string;
  url: string;
}

const T: Record<MailLanguage, Record<SupportMailKind, (f: Facts) => [string, string]>> = {
  en: {
    requested: (f) => [
      `Support access requested: ${f.organisation} console`,
      `${f.operator} (${f.provider}) asks to enter the ${f.organisation} console.\n\nAccess: ${f.scope}\nFor: ${f.hours} hours\nReason: ${f.reason}\nTicket: ${f.ticket}\n\nAn owner approves or denies it in Settings, «What the provider can see and when»:\n${f.url}\n\nThe request ends by itself on ${f.until} if nobody answers.`,
    ],
    standing: (f) => [
      `Support access opened by your standing rule: ${f.organisation} console`,
      `${f.operator} (${f.provider}) has support access to the ${f.organisation} console, approved by the standing rule your organization chose.\n\nAccess: ${f.scope}\nUntil: ${f.until}\nReason: ${f.reason}\nTicket: ${f.ticket}\n\nAn owner or an admin can revoke it at once in Settings:\n${f.url}`,
    ],
    extension: (f) => [
      `More time asked for support access: ${f.organisation} console`,
      `${f.operator} (${f.provider}) asks for ${f.hours} more hours of support access to the ${f.organisation} console.\n\nReason: ${f.reason}\nThe access ends now on: ${f.until}\n\nAn owner approves or denies it in Settings:\n${f.url}`,
    ],
    started: (f) => [
      `${f.operator} entered the ${f.organisation} console`,
      `${f.operator} (${f.provider}) entered the ${f.organisation} console with support access.\n\nAccess: ${f.scope}\nUntil: ${f.until}\n\nEverything they open or change is in the audit log. An owner or an admin can revoke the access at once in Settings:\n${f.url}`,
    ],
  },
  it: {
    requested: (f) => [
      `Richiesta di accesso di assistenza: console di ${f.organisation}`,
      `${f.operator} (${f.provider}) chiede di entrare nella console di ${f.organisation}.\n\nAccesso: ${f.scope}\nPer: ${f.hours} ore\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn proprietario la approva o la rifiuta in Impostazioni, «Cosa vede il fornitore e quando»:\n${f.url}\n\nSe nessuno risponde, la richiesta scade da sola il ${f.until}.`,
    ],
    standing: (f) => [
      `Accesso di assistenza aperto dalla regola permanente: console di ${f.organisation}`,
      `${f.operator} (${f.provider}) ha un accesso di assistenza alla console di ${f.organisation}, approvato dalla regola permanente scelta dalla vostra organizzazione.\n\nAccesso: ${f.scope}\nFino al: ${f.until}\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn proprietario o un amministratore può revocarlo subito in Impostazioni:\n${f.url}`,
    ],
    extension: (f) => [
      `Richiesta di più tempo per l'accesso di assistenza: console di ${f.organisation}`,
      `${f.operator} (${f.provider}) chiede altre ${f.hours} ore di accesso di assistenza alla console di ${f.organisation}.\n\nMotivo: ${f.reason}\nOra l'accesso termina il: ${f.until}\n\nUn proprietario la approva o la rifiuta in Impostazioni:\n${f.url}`,
    ],
    started: (f) => [
      `${f.operator} è entrato nella console di ${f.organisation}`,
      `${f.operator} (${f.provider}) è entrato nella console di ${f.organisation} con un accesso di assistenza.\n\nAccesso: ${f.scope}\nFino al: ${f.until}\n\nTutto ciò che apre o modifica è nel registro attività. Un proprietario o un amministratore può revocare l'accesso subito in Impostazioni:\n${f.url}`,
    ],
  },
  zh: {
    requested: (f) => [
      `支持访问申请：${f.organisation} 控制台`,
      `${f.operator}（${f.provider}）申请进入 ${f.organisation} 控制台。\n\n访问范围：${f.scope}\n时长：${f.hours} 小时\n原因：${f.reason}\n工单：${f.ticket}\n\n所有者可在“设置”中的“服务商能看到什么、何时可见”批准或拒绝：\n${f.url}\n\n如无人答复，申请将于 ${f.until} 自动失效。`,
    ],
    standing: (f) => [
      `长期规则已开启支持访问：${f.organisation} 控制台`,
      `${f.operator}（${f.provider}）已获得 ${f.organisation} 控制台的支持访问，由贵组织选择的长期规则批准。\n\n访问范围：${f.scope}\n截止：${f.until}\n原因：${f.reason}\n工单：${f.ticket}\n\n所有者或管理员可在“设置”中立即撤销：\n${f.url}`,
    ],
    extension: (f) => [
      `申请延长支持访问：${f.organisation} 控制台`,
      `${f.operator}（${f.provider}）申请将 ${f.organisation} 控制台的支持访问再延长 ${f.hours} 小时。\n\n原因：${f.reason}\n目前访问截止：${f.until}\n\n所有者可在“设置”中批准或拒绝：\n${f.url}`,
    ],
    started: (f) => [
      `${f.operator} 已进入 ${f.organisation} 控制台`,
      `${f.operator}（${f.provider}）已通过支持访问进入 ${f.organisation} 控制台。\n\n访问范围：${f.scope}\n截止：${f.until}\n\n其打开或修改的一切都记录在审计日志中。所有者或管理员可在“设置”中立即撤销访问：\n${f.url}`,
    ],
  },
};

/** The subject and text of one e-mail (exported for the tests). */
export function supportMailText(kind: SupportMailKind, g: GrantRow, provider: string | null, consoleUrl: string, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const none = lang === "it" ? "nessuno" : lang === "zh" ? "无" : "none";
  const facts: Facts = {
    organisation: g.tenant_name ?? g.tenant_id,
    provider: provider ?? (lang === "it" ? "il fornitore" : lang === "zh" ? "服务商" : "the provider"),
    operator: plain(g.operator_name),
    scope: SCOPES[lang][g.scope],
    hours: kind === "extension" ? (g.extension_hours ?? 0) : g.hours,
    reason: plain(kind === "extension" ? (g.extension_reason ?? "") : g.reason),
    ticket: g.ticket ? plain(g.ticket) : none,
    until: when(kind === "requested" ? g.request_expires_at : g.expires_at),
    url: consoleUrl,
  };
  const [subject, text] = T[lang][kind](facts);
  return { subject, text };
}

/** Sends one e-mail to every enabled owner of the grant's organization; resolves when all were tried. */
export async function mailOwners(s: Services, kind: SupportMailKind, g: GrantRow, provider: string | null): Promise<void> {
  if (!s.mailer.configured) return;
  const owners = await s.sql<{ email: string }[]>`
    SELECT email FROM console_users WHERE tenant_id = ${g.tenant_id} AND role = 'owner' AND NOT disabled ORDER BY email`;
  const url = `${s.cfg.PUBLIC_BASE_URL.replace(/\/+$/, "")}/admin/#/settings`;
  const { subject, text } = supportMailText(kind, g, provider, url);
  await Promise.all(owners.map((o) => trySend(s.mailer, s.log, `support-${kind}`, { to: o.email, subject, text })));
}

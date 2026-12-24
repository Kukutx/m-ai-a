/**
 * E-mails to a customer's owners about support access, plain text, in the organization's language (organizationLanguage:
 * the language most of its sites speak, else the installation's), in every language the server has texts for: a
 * request waiting for them, an approval by their standing rule, an extension asked for, an operator entering their
 * console, and the provider making them managed or stopping it. Sent after the change is saved; a failure is logged
 * and counted, never an error (lib/mail.ts trySend). Without mail set up nothing is sent: the console shows the same.
 */
import { baseLanguage, type SupportManagement, type SupportScope } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { Services } from "../http/env.js";
import { defaultLanguage, isLanguage, LANGUAGES, type Language } from "../i18n/messages.js";
import { organizationForPeople } from "../lib/firstRunOrganization.js";
import { trySend } from "../lib/mail.js";
import type { GrantRow } from "./grants.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export type SupportMailKind = "requested" | "standing" | "extension" | "started";
/** The provider made the organization managed, or set it back to its state only. */
export type ManagementMailKind = "managed" | "unmanaged";
type Kind = SupportMailKind | ManagementMailKind;

const when = (d: Date | string | null) => (d ? `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC` : "?");
/** The operator's words without any address in them: the e-mail comes from the server, and carries no link but the console's. */
const plain = (text: string) => text.replace(/[a-z][a-z0-9+.-]{0,31}:\/\/\S+/gi, "[…]").replace(/\s+/g, " ").trim().slice(0, 500);
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

interface Facts {
  organisation: string;
  provider: string;
  /** Where the owners act: the console page, named as the console shows it. */
  page: string;
  url: string;
  operator: string;
  scope: string;
  hours: number;
  reason: string;
  ticket: string;
  until: string;
  /** Who set the management mode, and when; how many accesses in progress ended with it. */
  by: string;
  at: string;
  ended: number;
}

type Text = (f: Facts) => [string, string];

interface Words {
  scope: Record<SupportScope, string>;
  none: string;
  provider: string;
  /** The console has texts in English, Italian and Chinese: the other languages name the page as it shows in English. */
  page: string;
  /** The management set again while an owner's pause holds: said first, as entries stay stopped. */
  paused: (at: string) => string;
  mail: Record<Kind, Text>;
}

const PAGE_EN = "Settings, «What the provider can see and when»";

const W: Record<Language, Words> = {
  en: {
    scope: { configuration: "configuration and figures, read only", conversations: "configuration, figures and conversations, read only", write: "configuration, with changes to assistants, knowledge, playbooks and quality tests" },
    none: "none",
    provider: "the provider",
    page: PAGE_EN,
    paused: (at) => `For now, entries without asking stay stopped: an entry was revoked on ${at}, and they start again only once an owner allows them.`,
    mail: {
      requested: (f) => [
        `Support access requested: ${f.organisation} console`,
        `${f.operator} (${f.provider}) asks to enter the ${f.organisation} console.\n\nAccess: ${f.scope}\nFor: ${f.hours} hours\nReason: ${f.reason}\nTicket: ${f.ticket}\n\nAn owner approves or denies it in ${f.page}:\n${f.url}\n\nThe request ends by itself on ${f.until} if nobody answers.`,
      ],
      standing: (f) => [
        `Support access opened by your standing rule: ${f.organisation} console`,
        `${f.operator} (${f.provider}) has support access to the ${f.organisation} console, approved by the standing rule your organization chose.\n\nAccess: ${f.scope}\nUntil: ${f.until}\nReason: ${f.reason}\nTicket: ${f.ticket}\n\nAn owner or an admin can revoke it at once in ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `More time asked for support access: ${f.organisation} console`,
        `${f.operator} (${f.provider}) asks for ${f.hours} more hours of support access to the ${f.organisation} console.\n\nReason: ${f.reason}\nThe access ends now on: ${f.until}\n\nAn owner approves or denies it in ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} entered the ${f.organisation} console`,
        `${f.operator} (${f.provider}) entered the ${f.organisation} console with support access.\n\nAccess: ${f.scope}\nUntil: ${f.until}\n\nEverything they open or change is in the audit log. An owner or an admin can revoke the access at once in ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} now manages the ${f.organisation} console`,
        `${f.by} (${f.provider}) set the ${f.organisation} organization as managed by the provider on ${f.at}.\n\nFrom now on the provider's operators enter your console without asking each time, to read the configuration and figures and to change assistants, knowledge, playbooks and quality tests. Conversations and quality-test cases still need an owner's approval. You get an e-mail each time an operator enters, and everything they open or change is in the audit log.\n\nIn ${f.page}, an owner or an admin can revoke an entry: no new entry is then made without asking until an owner allows it again. Turning support access off stops every entry.\n${f.url}\n\nIf your organization did not agree to this, tell the provider and turn support access off.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} no longer manages the ${f.organisation} console`,
        `${f.by} (${f.provider}) set the ${f.organisation} organization back to «status only» on ${f.at}.\n\nThe provider's operators no longer enter your console without asking: they see only its state and figures, and any access asks an owner first. Access in progress ended now: ${f.ended}.\n\nThe history stays in ${f.page}:\n${f.url}`,
      ],
    },
  },
  it: {
    scope: { configuration: "configurazione e dati, sola lettura", conversations: "configurazione, dati e conversazioni, sola lettura", write: "configurazione, con modifiche ad assistenti, conoscenza, playbook e test di qualità" },
    none: "nessuno",
    provider: "il fornitore",
    page: "Impostazioni, «Cosa vede il fornitore e quando»",
    paused: (at) => `Per ora gli ingressi senza chiedere restano fermi: un ingresso è stato revocato il ${at}, e riprendono solo quando un proprietario li consente di nuovo.`,
    mail: {
      requested: (f) => [
        `Richiesta di accesso di assistenza: console di ${f.organisation}`,
        `${f.operator} (${f.provider}) chiede di entrare nella console di ${f.organisation}.\n\nAccesso: ${f.scope}\nPer: ${f.hours} ore\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn proprietario la approva o la rifiuta in ${f.page}:\n${f.url}\n\nSe nessuno risponde, la richiesta scade da sola il ${f.until}.`,
      ],
      standing: (f) => [
        `Accesso di assistenza aperto dalla regola permanente: console di ${f.organisation}`,
        `${f.operator} (${f.provider}) ha un accesso di assistenza alla console di ${f.organisation}, approvato dalla regola permanente scelta dalla vostra organizzazione.\n\nAccesso: ${f.scope}\nFino al: ${f.until}\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn proprietario o un amministratore può revocarlo subito in ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Richiesta di più tempo per l'accesso di assistenza: console di ${f.organisation}`,
        `${f.operator} (${f.provider}) chiede altre ${f.hours} ore di accesso di assistenza alla console di ${f.organisation}.\n\nMotivo: ${f.reason}\nOra l'accesso termina il: ${f.until}\n\nUn proprietario la approva o la rifiuta in ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} è entrato nella console di ${f.organisation}`,
        `${f.operator} (${f.provider}) è entrato nella console di ${f.organisation} con un accesso di assistenza.\n\nAccesso: ${f.scope}\nFino al: ${f.until}\n\nTutto ciò che apre o modifica è nel registro attività. Un proprietario o un amministratore può revocare l'accesso subito in ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} gestisce ora la console di ${f.organisation}`,
        `${f.by} (${f.provider}) ha impostato l'organizzazione ${f.organisation} come gestita dal fornitore il ${f.at}.\n\nDa ora gli operatori del fornitore entrano nella vostra console senza chiedere ogni volta, per leggere la configurazione e i dati e per modificare assistenti, conoscenza, playbook e test di qualità. Le conversazioni e i casi dei test di qualità richiedono sempre l'approvazione di un proprietario. Ricevete un'e-mail a ogni ingresso, e tutto ciò che aprono o modificano è nel registro attività.\n\nIn ${f.page} un proprietario o un amministratore può revocare un ingresso: da quel momento nessun nuovo ingresso avviene senza chiedere, finché un proprietario non lo consente di nuovo. Disattivando l'accesso di assistenza si fermano tutti gli ingressi.\n${f.url}\n\nSe la vostra organizzazione non lo ha concordato, avvisate il fornitore e disattivate l'accesso di assistenza.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} non gestisce più la console di ${f.organisation}`,
        `${f.by} (${f.provider}) ha riportato l'organizzazione ${f.organisation} a «Solo stato» il ${f.at}.\n\nGli operatori del fornitore non entrano più nella vostra console senza chiedere: vedono solo lo stato e i dati, e ogni accesso chiede prima a un proprietario. Accessi in corso terminati ora: ${f.ended}.\n\nLo storico resta in ${f.page}:\n${f.url}`,
      ],
    },
  },
  zh: {
    scope: { configuration: "配置与数据，只读", conversations: "配置、数据与对话，只读", write: "配置，并可修改助手、知识库、操作手册与质量测试" },
    none: "无",
    provider: "服务商",
    page: "“设置”中的“服务商能看到什么、何时能看到”",
    paused: (at) => `目前无需申请的进入仍处于停止状态：${at} 有一次进入被撤销，只有在所有者重新允许后才会恢复。`,
    mail: {
      requested: (f) => [
        `支持访问申请：${f.organisation} 控制台`,
        `${f.operator}（${f.provider}）申请进入 ${f.organisation} 控制台。\n\n访问范围：${f.scope}\n时长：${f.hours} 小时\n原因：${f.reason}\n工单：${f.ticket}\n\n所有者可在${f.page}批准或拒绝：\n${f.url}\n\n如无人答复，申请将于 ${f.until} 自动失效。`,
      ],
      standing: (f) => [
        `长期规则已开启支持访问：${f.organisation} 控制台`,
        `${f.operator}（${f.provider}）已获得 ${f.organisation} 控制台的支持访问，由贵组织选择的长期规则批准。\n\n访问范围：${f.scope}\n截止：${f.until}\n原因：${f.reason}\n工单：${f.ticket}\n\n所有者或管理员可在${f.page}立即撤销：\n${f.url}`,
      ],
      extension: (f) => [
        `申请延长支持访问：${f.organisation} 控制台`,
        `${f.operator}（${f.provider}）申请将 ${f.organisation} 控制台的支持访问再延长 ${f.hours} 小时。\n\n原因：${f.reason}\n目前访问截止：${f.until}\n\n所有者可在${f.page}批准或拒绝：\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} 已进入 ${f.organisation} 控制台`,
        `${f.operator}（${f.provider}）已通过支持访问进入 ${f.organisation} 控制台。\n\n访问范围：${f.scope}\n截止：${f.until}\n\n其打开或修改的一切都记录在审计日志中。所有者或管理员可在${f.page}立即撤销访问：\n${f.url}`,
      ],
      managed: (f) => [
        `${f.provider} 现已托管 ${f.organisation} 控制台`,
        `${f.by}（${f.provider}）于 ${f.at} 将 ${f.organisation} 设为由服务商托管。\n\n自此，服务商的操作员无需每次申请即可进入贵组织的控制台，查看配置与数据，并修改助手、知识库、操作手册与质量测试。对话和质量测试用例仍需所有者批准。每次有操作员进入，您都会收到邮件，其打开或修改的一切都记录在审计日志中。\n\n所有者或管理员可在${f.page}撤销某次进入：此后在所有者重新允许之前，不会再有无需申请的进入。关闭支持访问将停止所有进入。\n${f.url}\n\n如果贵组织并未同意此事，请告知服务商并关闭支持访问。`,
      ],
      unmanaged: (f) => [
        `${f.provider} 已不再托管 ${f.organisation} 控制台`,
        `${f.by}（${f.provider}）于 ${f.at} 将 ${f.organisation} 改回“仅状态”。\n\n服务商的操作员不再能无需申请进入贵组织的控制台：他们只能看到状态与数据，任何访问都须先经所有者批准。刚刚结束的进行中访问：${f.ended}。\n\n历史记录仍保留在${f.page}：\n${f.url}`,
      ],
    },
  },
  es: {
    scope: { configuration: "configuración y datos, solo lectura", conversations: "configuración, datos y conversaciones, solo lectura", write: "configuración, con cambios en asistentes, conocimiento, playbooks y pruebas de calidad" },
    none: "ninguno",
    provider: "el proveedor",
    page: PAGE_EN,
    paused: (at) => `Por ahora, las entradas sin pedir permiso siguen detenidas: se revocó una entrada el ${at}, y solo se reanudan cuando un propietario las permita de nuevo.`,
    mail: {
      requested: (f) => [
        `Solicitud de acceso de soporte: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) pide entrar en la consola de ${f.organisation}.\n\nAcceso: ${f.scope}\nDurante: ${f.hours} horas\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn propietario la aprueba o la rechaza en ${f.page}:\n${f.url}\n\nSi nadie responde, la solicitud caduca sola el ${f.until}.`,
      ],
      standing: (f) => [
        `Acceso de soporte abierto por su regla permanente: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) tiene acceso de soporte a la consola de ${f.organisation}, aprobado por la regla permanente que eligió su organización.\n\nAcceso: ${f.scope}\nHasta: ${f.until}\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUn propietario o un administrador puede revocarlo de inmediato en ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Más tiempo solicitado para el acceso de soporte: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) pide ${f.hours} horas más de acceso de soporte a la consola de ${f.organisation}.\n\nMotivo: ${f.reason}\nAhora el acceso termina el: ${f.until}\n\nUn propietario lo aprueba o lo rechaza en ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} entró en la consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) entró en la consola de ${f.organisation} con acceso de soporte.\n\nAcceso: ${f.scope}\nHasta: ${f.until}\n\nTodo lo que abre o cambia queda en el registro de auditoría. Un propietario o un administrador puede revocar el acceso de inmediato en ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} gestiona ahora la consola de ${f.organisation}`,
        `${f.by} (${f.provider}) marcó la organización ${f.organisation} como gestionada por el proveedor el ${f.at}.\n\nDesde ahora, los operadores del proveedor entran en su consola sin pedir permiso cada vez, para leer la configuración y los datos y para cambiar asistentes, conocimiento, playbooks y pruebas de calidad. Las conversaciones y los casos de las pruebas de calidad siguen necesitando la aprobación de un propietario. Recibirá un correo cada vez que entre un operador, y todo lo que abre o cambia queda en el registro de auditoría.\n\nEn ${f.page}, un propietario o un administrador puede revocar una entrada: desde entonces no habrá entradas sin pedir permiso hasta que un propietario las permita de nuevo. Al desactivar el acceso de soporte se detienen todas las entradas.\n${f.url}\n\nSi su organización no lo acordó, avise al proveedor y desactive el acceso de soporte.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} ya no gestiona la consola de ${f.organisation}`,
        `${f.by} (${f.provider}) devolvió la organización ${f.organisation} a «solo estado» el ${f.at}.\n\nLos operadores del proveedor ya no entran en su consola sin pedir permiso: solo ven su estado y sus datos, y cualquier acceso pregunta antes a un propietario. Accesos en curso terminados ahora: ${f.ended}.\n\nEl historial sigue en ${f.page}:\n${f.url}`,
      ],
    },
  },
  fr: {
    scope: { configuration: "configuration et données, lecture seule", conversations: "configuration, données et conversations, lecture seule", write: "configuration, avec modifications des assistants, des connaissances, des playbooks et des tests de qualité" },
    none: "aucun",
    provider: "le fournisseur",
    page: PAGE_EN,
    paused: (at) => `Pour l'instant, les entrées sans demande restent arrêtées : une entrée a été révoquée le ${at}, et elles ne reprennent que lorsqu'un propriétaire les autorise de nouveau.`,
    mail: {
      requested: (f) => [
        `Demande d'accès d'assistance : console de ${f.organisation}`,
        `${f.operator} (${f.provider}) demande à entrer dans la console de ${f.organisation}.\n\nAccès : ${f.scope}\nDurée : ${f.hours} heures\nMotif : ${f.reason}\nTicket : ${f.ticket}\n\nUn propriétaire l'approuve ou la refuse dans ${f.page} :\n${f.url}\n\nSans réponse, la demande expire d'elle-même le ${f.until}.`,
      ],
      standing: (f) => [
        `Accès d'assistance ouvert par votre règle permanente : console de ${f.organisation}`,
        `${f.operator} (${f.provider}) a un accès d'assistance à la console de ${f.organisation}, approuvé par la règle permanente choisie par votre organisation.\n\nAccès : ${f.scope}\nJusqu'au : ${f.until}\nMotif : ${f.reason}\nTicket : ${f.ticket}\n\nUn propriétaire ou un administrateur peut le révoquer immédiatement dans ${f.page} :\n${f.url}`,
      ],
      extension: (f) => [
        `Plus de temps demandé pour l'accès d'assistance : console de ${f.organisation}`,
        `${f.operator} (${f.provider}) demande ${f.hours} heures de plus d'accès d'assistance à la console de ${f.organisation}.\n\nMotif : ${f.reason}\nL'accès se termine actuellement le : ${f.until}\n\nUn propriétaire l'approuve ou la refuse dans ${f.page} :\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} est entré dans la console de ${f.organisation}`,
        `${f.operator} (${f.provider}) est entré dans la console de ${f.organisation} avec un accès d'assistance.\n\nAccès : ${f.scope}\nJusqu'au : ${f.until}\n\nTout ce qu'il ouvre ou modifie figure dans le journal d'audit. Un propriétaire ou un administrateur peut révoquer l'accès immédiatement dans ${f.page} :\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} gère désormais la console de ${f.organisation}`,
        `${f.by} (${f.provider}) a indiqué le ${f.at} que l'organisation ${f.organisation} est gérée par le fournisseur.\n\nDésormais, les opérateurs du fournisseur entrent dans votre console sans demander à chaque fois, pour lire la configuration et les données et pour modifier les assistants, les connaissances, les playbooks et les tests de qualité. Les conversations et les cas des tests de qualité demandent toujours l'accord d'un propriétaire. Vous recevez un e-mail à chaque entrée d'un opérateur, et tout ce qu'il ouvre ou modifie figure dans le journal d'audit.\n\nDans ${f.page}, un propriétaire ou un administrateur peut révoquer une entrée : aucune nouvelle entrée sans demande n'a lieu ensuite tant qu'un propriétaire ne l'autorise pas de nouveau. Désactiver l'accès d'assistance arrête toutes les entrées.\n${f.url}\n\nSi votre organisation n'en a pas convenu, prévenez le fournisseur et désactivez l'accès d'assistance.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} ne gère plus la console de ${f.organisation}`,
        `${f.by} (${f.provider}) a remis l'organisation ${f.organisation} en « état seulement » le ${f.at}.\n\nLes opérateurs du fournisseur n'entrent plus dans votre console sans demander : ils ne voient que son état et ses données, et tout accès est d'abord demandé à un propriétaire. Accès en cours terminés maintenant : ${f.ended}.\n\nL'historique reste dans ${f.page} :\n${f.url}`,
      ],
    },
  },
  de: {
    scope: { configuration: "Konfiguration und Kennzahlen, nur lesen", conversations: "Konfiguration, Kennzahlen und Gespräche, nur lesen", write: "Konfiguration, mit Änderungen an Assistenten, Wissen, Playbooks und Qualitätstests" },
    none: "keines",
    provider: "der Anbieter",
    page: PAGE_EN,
    paused: (at) => `Zugriffe ohne Anfrage bleiben vorerst gestoppt: Am ${at} wurde ein Zugriff widerrufen, und sie sind erst wieder möglich, wenn ein Inhaber sie erneut erlaubt.`,
    mail: {
      requested: (f) => [
        `Anfrage für Supportzugriff: Konsole von ${f.organisation}`,
        `${f.operator} (${f.provider}) bittet darum, die Konsole von ${f.organisation} zu betreten.\n\nZugriff: ${f.scope}\nDauer: ${f.hours} Stunden\nGrund: ${f.reason}\nTicket: ${f.ticket}\n\nEin Inhaber genehmigt oder lehnt sie ab unter ${f.page}:\n${f.url}\n\nAntwortet niemand, verfällt die Anfrage am ${f.until} von selbst.`,
      ],
      standing: (f) => [
        `Supportzugriff durch Ihre Dauerregel geöffnet: Konsole von ${f.organisation}`,
        `${f.operator} (${f.provider}) hat Supportzugriff auf die Konsole von ${f.organisation}, genehmigt durch die Dauerregel, die Ihre Organisation gewählt hat.\n\nZugriff: ${f.scope}\nBis: ${f.until}\nGrund: ${f.reason}\nTicket: ${f.ticket}\n\nEin Inhaber oder Administrator kann ihn sofort widerrufen unter ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Mehr Zeit für den Supportzugriff angefragt: Konsole von ${f.organisation}`,
        `${f.operator} (${f.provider}) bittet um ${f.hours} weitere Stunden Supportzugriff auf die Konsole von ${f.organisation}.\n\nGrund: ${f.reason}\nDer Zugriff endet derzeit am: ${f.until}\n\nEin Inhaber genehmigt oder lehnt sie ab unter ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} hat die Konsole von ${f.organisation} betreten`,
        `${f.operator} (${f.provider}) hat die Konsole von ${f.organisation} mit Supportzugriff betreten.\n\nZugriff: ${f.scope}\nBis: ${f.until}\n\nAlles, was geöffnet oder geändert wird, steht im Audit-Protokoll. Ein Inhaber oder Administrator kann den Zugriff sofort widerrufen unter ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} verwaltet jetzt die Konsole von ${f.organisation}`,
        `${f.by} (${f.provider}) hat die Organisation ${f.organisation} am ${f.at} als vom Anbieter verwaltet eingestellt.\n\nAb jetzt betreten die Mitarbeitenden des Anbieters Ihre Konsole, ohne jedes Mal zu fragen, um Konfiguration und Kennzahlen zu lesen und Assistenten, Wissen, Playbooks und Qualitätstests zu ändern. Gespräche und die Fälle der Qualitätstests brauchen weiterhin die Zustimmung eines Inhabers. Bei jedem Zugriff erhalten Sie eine E-Mail, und alles, was geöffnet oder geändert wird, steht im Audit-Protokoll.\n\nUnter ${f.page} kann ein Inhaber oder Administrator einen Zugriff widerrufen: Danach gibt es keinen Zugriff ohne Anfrage mehr, bis ein Inhaber ihn wieder erlaubt. Wird der Supportzugriff ausgeschaltet, enden alle Zugriffe.\n${f.url}\n\nFalls Ihre Organisation dem nicht zugestimmt hat, informieren Sie den Anbieter und schalten Sie den Supportzugriff aus.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} verwaltet die Konsole von ${f.organisation} nicht mehr`,
        `${f.by} (${f.provider}) hat die Organisation ${f.organisation} am ${f.at} auf „nur Status“ zurückgesetzt.\n\nDie Mitarbeitenden des Anbieters betreten Ihre Konsole nicht mehr ohne Anfrage: Sie sehen nur ihren Status und ihre Kennzahlen, und jeder Zugriff fragt zuerst einen Inhaber. Jetzt beendete laufende Zugriffe: ${f.ended}.\n\nDer Verlauf bleibt unter ${f.page}:\n${f.url}`,
      ],
    },
  },
  ja: {
    scope: { configuration: "設定とデータ（閲覧のみ）", conversations: "設定、データ、会話（閲覧のみ）", write: "設定（アシスタント、ナレッジ、プレイブック、品質テストの変更を含む）" },
    none: "なし",
    provider: "サービス提供者",
    page: PAGE_EN,
    paused: (at) => `現在、申請なしの入室は停止したままです。${at} に入室が取り消されたためで、オーナーが再び許可するまで再開されません。`,
    mail: {
      requested: (f) => [
        `サポートアクセスの申請: ${f.organisation} コンソール`,
        `${f.operator}（${f.provider}）が ${f.organisation} コンソールへの入室を申請しています。\n\nアクセス: ${f.scope}\n期間: ${f.hours} 時間\n理由: ${f.reason}\nチケット: ${f.ticket}\n\nオーナーが ${f.page} で承認または拒否します:\n${f.url}\n\n誰も応答しない場合、申請は ${f.until} に自動的に失効します。`,
      ],
      standing: (f) => [
        `常設ルールによりサポートアクセスが開かれました: ${f.organisation} コンソール`,
        `${f.operator}（${f.provider}）は、貴組織が選んだ常設ルールにより承認され、${f.organisation} コンソールへのサポートアクセスを持っています。\n\nアクセス: ${f.scope}\n期限: ${f.until}\n理由: ${f.reason}\nチケット: ${f.ticket}\n\nオーナーまたは管理者は ${f.page} ですぐに取り消せます:\n${f.url}`,
      ],
      extension: (f) => [
        `サポートアクセスの延長申請: ${f.organisation} コンソール`,
        `${f.operator}（${f.provider}）が ${f.organisation} コンソールへのサポートアクセスをさらに ${f.hours} 時間延長するよう申請しています。\n\n理由: ${f.reason}\n現在のアクセス終了: ${f.until}\n\nオーナーが ${f.page} で承認または拒否します:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} が ${f.organisation} コンソールに入りました`,
        `${f.operator}（${f.provider}）がサポートアクセスで ${f.organisation} コンソールに入りました。\n\nアクセス: ${f.scope}\n期限: ${f.until}\n\n開いたものや変更したものはすべて監査ログに記録されます。オーナーまたは管理者は ${f.page} ですぐにアクセスを取り消せます:\n${f.url}`,
      ],
      managed: (f) => [
        `${f.provider} が ${f.organisation} コンソールの管理を開始しました`,
        `${f.by}（${f.provider}）が ${f.at} に ${f.organisation} を提供者による管理に設定しました。\n\n今後、提供者のオペレーターは毎回申請することなくコンソールに入り、設定とデータを閲覧し、アシスタント、ナレッジ、プレイブック、品質テストを変更します。会話と品質テストのケースには引き続きオーナーの承認が必要です。オペレーターが入るたびにメールが届き、開いたものや変更したものはすべて監査ログに記録されます。\n\n${f.page} で、オーナーまたは管理者は入室を取り消せます。取り消した後は、オーナーが再び許可するまで申請なしの入室は行われません。サポートアクセスをオフにすると、すべての入室が止まります。\n${f.url}\n\n貴組織がこれに同意していない場合は、提供者に連絡し、サポートアクセスをオフにしてください。`,
      ],
      unmanaged: (f) => [
        `${f.provider} は ${f.organisation} コンソールの管理を終了しました`,
        `${f.by}（${f.provider}）が ${f.at} に ${f.organisation} を「状態のみ」に戻しました。\n\n提供者のオペレーターは、申請なしにコンソールに入ることはなくなりました。状態とデータのみを閲覧し、アクセスには事前にオーナーの承認が必要です。今終了した進行中のアクセス: ${f.ended}。\n\n履歴は引き続き ${f.page} にあります:\n${f.url}`,
      ],
    },
  },
  pt: {
    scope: { configuration: "configuração e dados, só leitura", conversations: "configuração, dados e conversas, só leitura", write: "configuração, com alterações a assistentes, conhecimento, playbooks e testes de qualidade" },
    none: "nenhum",
    provider: "o fornecedor",
    page: PAGE_EN,
    paused: (at) => `Por agora, as entradas sem pedido continuam paradas: uma entrada foi revogada a ${at}, e só recomeçam quando um proprietário as permitir de novo.`,
    mail: {
      requested: (f) => [
        `Pedido de acesso de suporte: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) pede para entrar na consola de ${f.organisation}.\n\nAcesso: ${f.scope}\nDurante: ${f.hours} horas\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUm proprietário aprova-o ou recusa-o em ${f.page}:\n${f.url}\n\nSe ninguém responder, o pedido expira sozinho a ${f.until}.`,
      ],
      standing: (f) => [
        `Acesso de suporte aberto pela sua regra permanente: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) tem acesso de suporte à consola de ${f.organisation}, aprovado pela regra permanente escolhida pela sua organização.\n\nAcesso: ${f.scope}\nAté: ${f.until}\nMotivo: ${f.reason}\nTicket: ${f.ticket}\n\nUm proprietário ou um administrador pode revogá-lo de imediato em ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Pedido de mais tempo para o acesso de suporte: consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) pede mais ${f.hours} horas de acesso de suporte à consola de ${f.organisation}.\n\nMotivo: ${f.reason}\nO acesso termina agora a: ${f.until}\n\nUm proprietário aprova-o ou recusa-o em ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} entrou na consola de ${f.organisation}`,
        `${f.operator} (${f.provider}) entrou na consola de ${f.organisation} com acesso de suporte.\n\nAcesso: ${f.scope}\nAté: ${f.until}\n\nTudo o que abre ou altera fica no registo de auditoria. Um proprietário ou um administrador pode revogar o acesso de imediato em ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} gere agora a consola de ${f.organisation}`,
        `${f.by} (${f.provider}) definiu a organização ${f.organisation} como gerida pelo fornecedor a ${f.at}.\n\nA partir de agora, os operadores do fornecedor entram na sua consola sem pedir de cada vez, para ler a configuração e os dados e para alterar assistentes, conhecimento, playbooks e testes de qualidade. As conversas e os casos dos testes de qualidade continuam a precisar da aprovação de um proprietário. Recebe um e-mail sempre que um operador entra, e tudo o que abre ou altera fica no registo de auditoria.\n\nEm ${f.page}, um proprietário ou um administrador pode revogar uma entrada: a partir daí, não há entradas sem pedido até um proprietário as permitir de novo. Desativar o acesso de suporte para todas as entradas.\n${f.url}\n\nSe a sua organização não concordou com isto, avise o fornecedor e desative o acesso de suporte.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} já não gere a consola de ${f.organisation}`,
        `${f.by} (${f.provider}) repôs a organização ${f.organisation} em «só estado» a ${f.at}.\n\nOs operadores do fornecedor já não entram na sua consola sem pedir: veem apenas o estado e os dados, e qualquer acesso pergunta primeiro a um proprietário. Acessos em curso terminados agora: ${f.ended}.\n\nO histórico continua em ${f.page}:\n${f.url}`,
      ],
    },
  },
  sl: {
    scope: { configuration: "nastavitve in podatki, samo branje", conversations: "nastavitve, podatki in pogovori, samo branje", write: "nastavitve, s spremembami pomočnikov, znanja, priročnikov in preizkusov kakovosti" },
    none: "brez",
    provider: "ponudnik",
    page: PAGE_EN,
    paused: (at) => `Vstopi brez vprašanja zaenkrat ostajajo ustavljeni: ${at} je bil vstop preklican, in se nadaljujejo šele, ko jih lastnik spet dovoli.`,
    mail: {
      requested: (f) => [
        `Zahteva za dostop podpore: konzola ${f.organisation}`,
        `${f.operator} (${f.provider}) prosi za vstop v konzolo ${f.organisation}.\n\nDostop: ${f.scope}\nTrajanje: ${f.hours} ur\nRazlog: ${f.reason}\nZahtevek: ${f.ticket}\n\nLastnik jo odobri ali zavrne v ${f.page}:\n${f.url}\n\nČe nihče ne odgovori, zahteva sama poteče ${f.until}.`,
      ],
      standing: (f) => [
        `Dostop podpore, odprt s stalnim pravilom: konzola ${f.organisation}`,
        `${f.operator} (${f.provider}) ima dostop podpore do konzole ${f.organisation}, odobren s stalnim pravilom, ki ga je izbrala vaša organizacija.\n\nDostop: ${f.scope}\nDo: ${f.until}\nRazlog: ${f.reason}\nZahtevek: ${f.ticket}\n\nLastnik ali skrbnik ga lahko takoj prekliče v ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Zahteva za več časa dostopa podpore: konzola ${f.organisation}`,
        `${f.operator} (${f.provider}) prosi za ${f.hours} ur več dostopa podpore do konzole ${f.organisation}.\n\nRazlog: ${f.reason}\nDostop se zdaj konča: ${f.until}\n\nLastnik jo odobri ali zavrne v ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} je vstopil v konzolo ${f.organisation}`,
        `${f.operator} (${f.provider}) je z dostopom podpore vstopil v konzolo ${f.organisation}.\n\nDostop: ${f.scope}\nDo: ${f.until}\n\nVse, kar odpre ali spremeni, je v revizijskem dnevniku. Lastnik ali skrbnik lahko dostop takoj prekliče v ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} zdaj upravlja konzolo ${f.organisation}`,
        `${f.by} (${f.provider}) je ${f.at} nastavil, da organizacijo ${f.organisation} upravlja ponudnik.\n\nOd zdaj operaterji ponudnika vstopajo v vašo konzolo, ne da bi vsakič vprašali, da berejo nastavitve in podatke ter spreminjajo pomočnike, znanje, priročnike in preizkuse kakovosti. Za pogovore in primere preizkusov kakovosti je še vedno potrebna odobritev lastnika. Ob vsakem vstopu operaterja prejmete e-pošto, vse, kar odpre ali spremeni, pa je v revizijskem dnevniku.\n\nV ${f.page} lahko lastnik ali skrbnik prekliče vstop: potem ni novih vstopov brez vprašanja, dokler jih lastnik spet ne dovoli. Izklop dostopa podpore ustavi vse vstope.\n${f.url}\n\nČe se vaša organizacija s tem ni strinjala, obvestite ponudnika in izklopite dostop podpore.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} ne upravlja več konzole ${f.organisation}`,
        `${f.by} (${f.provider}) je ${f.at} organizacijo ${f.organisation} vrnil na »samo stanje«.\n\nOperaterji ponudnika ne vstopajo več v vašo konzolo brez vprašanja: vidijo le njeno stanje in podatke, vsak dostop pa najprej vpraša lastnika. Dostopi v teku, ki so se zdaj končali: ${f.ended}.\n\nZgodovina ostane v ${f.page}:\n${f.url}`,
      ],
    },
  },
  ro: {
    scope: { configuration: "configurație și date, doar citire", conversations: "configurație, date și conversații, doar citire", write: "configurație, cu modificări ale asistenților, cunoștințelor, playbook-urilor și testelor de calitate" },
    none: "niciunul",
    provider: "furnizorul",
    page: PAGE_EN,
    paused: (at) => `Deocamdată, intrările fără cerere rămân oprite: o intrare a fost revocată la ${at}, iar ele reîncep doar când un proprietar le permite din nou.`,
    mail: {
      requested: (f) => [
        `Cerere de acces de asistență: consola ${f.organisation}`,
        `${f.operator} (${f.provider}) cere să intre în consola ${f.organisation}.\n\nAcces: ${f.scope}\nDurată: ${f.hours} ore\nMotiv: ${f.reason}\nTichet: ${f.ticket}\n\nUn proprietar o aprobă sau o respinge în ${f.page}:\n${f.url}\n\nDacă nu răspunde nimeni, cererea expiră singură la ${f.until}.`,
      ],
      standing: (f) => [
        `Acces de asistență deschis de regula permanentă: consola ${f.organisation}`,
        `${f.operator} (${f.provider}) are acces de asistență la consola ${f.organisation}, aprobat de regula permanentă aleasă de organizația dumneavoastră.\n\nAcces: ${f.scope}\nPână la: ${f.until}\nMotiv: ${f.reason}\nTichet: ${f.ticket}\n\nUn proprietar sau un administrator îl poate revoca imediat în ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Cerere de mai mult timp pentru accesul de asistență: consola ${f.organisation}`,
        `${f.operator} (${f.provider}) cere încă ${f.hours} ore de acces de asistență la consola ${f.organisation}.\n\nMotiv: ${f.reason}\nAccesul se încheie acum la: ${f.until}\n\nUn proprietar o aprobă sau o respinge în ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} a intrat în consola ${f.organisation}`,
        `${f.operator} (${f.provider}) a intrat în consola ${f.organisation} cu acces de asistență.\n\nAcces: ${f.scope}\nPână la: ${f.until}\n\nTot ce deschide sau modifică apare în jurnalul de audit. Un proprietar sau un administrator poate revoca accesul imediat în ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} administrează acum consola ${f.organisation}`,
        `${f.by} (${f.provider}) a setat organizația ${f.organisation} ca administrată de furnizor la ${f.at}.\n\nDe acum, operatorii furnizorului intră în consola dumneavoastră fără să ceară de fiecare dată, pentru a citi configurația și datele și pentru a modifica asistenți, cunoștințe, playbook-uri și teste de calitate. Conversațiile și cazurile testelor de calitate au nevoie în continuare de aprobarea unui proprietar. Primiți un e-mail la fiecare intrare a unui operator, iar tot ce deschide sau modifică apare în jurnalul de audit.\n\nÎn ${f.page}, un proprietar sau un administrator poate revoca o intrare: după aceea nu mai au loc intrări fără cerere până când un proprietar le permite din nou. Dezactivarea accesului de asistență oprește toate intrările.\n${f.url}\n\nDacă organizația dumneavoastră nu a convenit acest lucru, anunțați furnizorul și dezactivați accesul de asistență.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} nu mai administrează consola ${f.organisation}`,
        `${f.by} (${f.provider}) a readus organizația ${f.organisation} la „doar stare” la ${f.at}.\n\nOperatorii furnizorului nu mai intră în consola dumneavoastră fără să ceară: văd doar starea și datele, iar orice acces întreabă mai întâi un proprietar. Accese în curs încheiate acum: ${f.ended}.\n\nIstoricul rămâne în ${f.page}:\n${f.url}`,
      ],
    },
  },
  sq: {
    scope: { configuration: "konfigurimi dhe të dhënat, vetëm lexim", conversations: "konfigurimi, të dhënat dhe bisedat, vetëm lexim", write: "konfigurimi, me ndryshime në asistentë, njohuri, udhëzues dhe teste cilësie" },
    none: "asnjë",
    provider: "ofruesi",
    page: PAGE_EN,
    paused: (at) => `Për momentin, hyrjet pa pyetur mbeten të ndaluara: një hyrje u revokua më ${at}, dhe rifillojnë vetëm kur një pronar t'i lejojë përsëri.`,
    mail: {
      requested: (f) => [
        `Kërkesë për qasje mbështetjeje: konsola e ${f.organisation}`,
        `${f.operator} (${f.provider}) kërkon të hyjë në konsolën e ${f.organisation}.\n\nQasja: ${f.scope}\nKohëzgjatja: ${f.hours} orë\nArsyeja: ${f.reason}\nBileta: ${f.ticket}\n\nNjë pronar e miraton ose e refuzon te ${f.page}:\n${f.url}\n\nNëse askush nuk përgjigjet, kërkesa skadon vetë më ${f.until}.`,
      ],
      standing: (f) => [
        `Qasje mbështetjeje e hapur nga rregulli i përhershëm: konsola e ${f.organisation}`,
        `${f.operator} (${f.provider}) ka qasje mbështetjeje në konsolën e ${f.organisation}, të miratuar nga rregulli i përhershëm që zgjodhi organizata juaj.\n\nQasja: ${f.scope}\nDeri më: ${f.until}\nArsyeja: ${f.reason}\nBileta: ${f.ticket}\n\nNjë pronar ose administrator mund ta revokojë menjëherë te ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Kërkesë për më shumë kohë qasjeje mbështetjeje: konsola e ${f.organisation}`,
        `${f.operator} (${f.provider}) kërkon edhe ${f.hours} orë qasje mbështetjeje në konsolën e ${f.organisation}.\n\nArsyeja: ${f.reason}\nQasja tani përfundon më: ${f.until}\n\nNjë pronar e miraton ose e refuzon te ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} hyri në konsolën e ${f.organisation}`,
        `${f.operator} (${f.provider}) hyri në konsolën e ${f.organisation} me qasje mbështetjeje.\n\nQasja: ${f.scope}\nDeri më: ${f.until}\n\nGjithçka që hap ose ndryshon është në regjistrin e auditimit. Një pronar ose administrator mund ta revokojë qasjen menjëherë te ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} tani administron konsolën e ${f.organisation}`,
        `${f.by} (${f.provider}) caktoi më ${f.at} që organizata ${f.organisation} të administrohet nga ofruesi.\n\nTani e tutje, operatorët e ofruesit hyjnë në konsolën tuaj pa pyetur çdo herë, për të lexuar konfigurimin dhe të dhënat dhe për të ndryshuar asistentët, njohuritë, udhëzuesit dhe testet e cilësisë. Bisedat dhe rastet e testeve të cilësisë kërkojnë ende miratimin e një pronari. Merrni një email sa herë që hyn një operator, dhe gjithçka që hap ose ndryshon është në regjistrin e auditimit.\n\nTe ${f.page}, një pronar ose administrator mund të revokojë një hyrje: pas kësaj nuk ka hyrje pa pyetur derisa një pronar t'i lejojë përsëri. Çaktivizimi i qasjes së mbështetjes ndal të gjitha hyrjet.\n${f.url}\n\nNëse organizata juaj nuk e ka pranuar këtë, njoftoni ofruesin dhe çaktivizoni qasjen e mbështetjes.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} nuk e administron më konsolën e ${f.organisation}`,
        `${f.by} (${f.provider}) e ktheu organizatën ${f.organisation} në «vetëm gjendja» më ${f.at}.\n\nOperatorët e ofruesit nuk hyjnë më në konsolën tuaj pa pyetur: shohin vetëm gjendjen dhe të dhënat, dhe çdo qasje pyet më parë një pronar. Qasje në vazhdim të përfunduara tani: ${f.ended}.\n\nHistoria mbetet te ${f.page}:\n${f.url}`,
      ],
    },
  },
  ar: {
    scope: { configuration: "الإعدادات والأرقام، للقراءة فقط", conversations: "الإعدادات والأرقام والمحادثات، للقراءة فقط", write: "الإعدادات، مع تعديل المساعدين والمعرفة وأدلة الإجراءات واختبارات الجودة" },
    none: "لا يوجد",
    provider: "مزوّد الخدمة",
    page: PAGE_EN,
    paused: (at) => `تبقى حالات الدخول دون طلب متوقفة في الوقت الحالي: أُلغي دخول في ${at}، ولا تُستأنف إلا عندما يسمح بها أحد المالكين من جديد.`,
    mail: {
      requested: (f) => [
        `طلب وصول دعم: وحدة تحكم ${f.organisation}`,
        `يطلب ${f.operator} (${f.provider}) الدخول إلى وحدة تحكم ${f.organisation}.\n\nالوصول: ${f.scope}\nالمدة: ${f.hours} ساعة\nالسبب: ${f.reason}\nالتذكرة: ${f.ticket}\n\nيوافق عليه أحد المالكين أو يرفضه في ${f.page}:\n${f.url}\n\nإذا لم يرد أحد، ينتهي الطلب تلقائيًا في ${f.until}.`,
      ],
      standing: (f) => [
        `وصول دعم فتحته قاعدتكم الدائمة: وحدة تحكم ${f.organisation}`,
        `لدى ${f.operator} (${f.provider}) وصول دعم إلى وحدة تحكم ${f.organisation}، وافقت عليه القاعدة الدائمة التي اختارتها مؤسستكم.\n\nالوصول: ${f.scope}\nحتى: ${f.until}\nالسبب: ${f.reason}\nالتذكرة: ${f.ticket}\n\nيمكن لأحد المالكين أو المسؤولين إلغاؤه فورًا في ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `طلب وقت إضافي لوصول الدعم: وحدة تحكم ${f.organisation}`,
        `يطلب ${f.operator} (${f.provider}) ${f.hours} ساعة إضافية من وصول الدعم إلى وحدة تحكم ${f.organisation}.\n\nالسبب: ${f.reason}\nينتهي الوصول حاليًا في: ${f.until}\n\nيوافق عليه أحد المالكين أو يرفضه في ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `دخل ${f.operator} إلى وحدة تحكم ${f.organisation}`,
        `دخل ${f.operator} (${f.provider}) إلى وحدة تحكم ${f.organisation} بوصول دعم.\n\nالوصول: ${f.scope}\nحتى: ${f.until}\n\nكل ما يفتحه أو يغيّره مسجَّل في سجل التدقيق. يمكن لأحد المالكين أو المسؤولين إلغاء الوصول فورًا في ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `يدير ${f.provider} الآن وحدة تحكم ${f.organisation}`,
        `عيّن ${f.by} (${f.provider}) في ${f.at} مؤسسة ${f.organisation} على أنها يديرها مزوّد الخدمة.\n\nمن الآن، يدخل مشغلو مزوّد الخدمة إلى وحدة التحكم لديكم دون طلب في كل مرة، لقراءة الإعدادات والأرقام وتعديل المساعدين والمعرفة وأدلة الإجراءات واختبارات الجودة. تظل المحادثات وحالات اختبارات الجودة بحاجة إلى موافقة أحد المالكين. تصلكم رسالة بريد إلكتروني في كل مرة يدخل فيها مشغل، وكل ما يفتحه أو يغيّره مسجَّل في سجل التدقيق.\n\nفي ${f.page}، يمكن لأحد المالكين أو المسؤولين إلغاء دخول: بعد ذلك لا يحدث أي دخول دون طلب حتى يسمح به أحد المالكين من جديد. إيقاف وصول الدعم يوقف كل الدخول.\n${f.url}\n\nإذا لم توافق مؤسستكم على ذلك، فأبلغوا مزوّد الخدمة وأوقفوا وصول الدعم.`,
      ],
      unmanaged: (f) => [
        `لم يعد ${f.provider} يدير وحدة تحكم ${f.organisation}`,
        `أعاد ${f.by} (${f.provider}) في ${f.at} مؤسسة ${f.organisation} إلى «الحالة فقط».\n\nلم يعد مشغلو مزوّد الخدمة يدخلون إلى وحدة التحكم لديكم دون طلب: يرون الحالة والأرقام فقط، وأي وصول يُطلب أولًا من أحد المالكين. حالات الوصول الجارية التي انتهت الآن: ${f.ended}.\n\nيبقى السجل في ${f.page}:\n${f.url}`,
      ],
    },
  },
  uk: {
    scope: { configuration: "налаштування та показники, лише читання", conversations: "налаштування, показники та розмови, лише читання", write: "налаштування, зі змінами помічників, знань, сценаріїв і тестів якості" },
    none: "немає",
    provider: "постачальник",
    page: PAGE_EN,
    paused: (at) => `Наразі входи без запиту залишаються зупиненими: ${at} вхід було відкликано, і вони відновляться лише тоді, коли власник знову їх дозволить.`,
    mail: {
      requested: (f) => [
        `Запит на доступ підтримки: консоль ${f.organisation}`,
        `${f.operator} (${f.provider}) просить увійти до консолі ${f.organisation}.\n\nДоступ: ${f.scope}\nТривалість: ${f.hours} год\nПричина: ${f.reason}\nЗаявка: ${f.ticket}\n\nВласник схвалює або відхиляє його в ${f.page}:\n${f.url}\n\nЯкщо ніхто не відповість, запит сам завершиться ${f.until}.`,
      ],
      standing: (f) => [
        `Доступ підтримки відкрито вашим постійним правилом: консоль ${f.organisation}`,
        `${f.operator} (${f.provider}) має доступ підтримки до консолі ${f.organisation}, схвалений постійним правилом, яке обрала ваша організація.\n\nДоступ: ${f.scope}\nДо: ${f.until}\nПричина: ${f.reason}\nЗаявка: ${f.ticket}\n\nВласник або адміністратор може негайно відкликати його в ${f.page}:\n${f.url}`,
      ],
      extension: (f) => [
        `Запит на додатковий час доступу підтримки: консоль ${f.organisation}`,
        `${f.operator} (${f.provider}) просить ще ${f.hours} год доступу підтримки до консолі ${f.organisation}.\n\nПричина: ${f.reason}\nЗараз доступ завершується: ${f.until}\n\nВласник схвалює або відхиляє його в ${f.page}:\n${f.url}`,
      ],
      started: (f) => [
        `${f.operator} увійшов до консолі ${f.organisation}`,
        `${f.operator} (${f.provider}) увійшов до консолі ${f.organisation} з доступом підтримки.\n\nДоступ: ${f.scope}\nДо: ${f.until}\n\nУсе, що відкрито або змінено, записано в журналі аудиту. Власник або адміністратор може негайно відкликати доступ у ${f.page}:\n${f.url}`,
      ],
      managed: (f) => [
        `${capital(f.provider)} тепер керує консоллю ${f.organisation}`,
        `${f.by} (${f.provider}) ${f.at} встановив, що організацією ${f.organisation} керує постачальник.\n\nВідтепер оператори постачальника входять до вашої консолі, не питаючи щоразу, щоб читати налаштування й показники та змінювати помічників, знання, сценарії й тести якості. Для розмов і кейсів тестів якості й надалі потрібне схвалення власника. Щоразу, коли входить оператор, ви отримуєте лист, а все, що відкрито або змінено, записано в журналі аудиту.\n\nУ ${f.page} власник або адміністратор може відкликати вхід: після цього входів без запиту не буде, доки власник знову їх не дозволить. Вимкнення доступу підтримки зупиняє всі входи.\n${f.url}\n\nЯкщо ваша організація цього не погоджувала, повідомте постачальника й вимкніть доступ підтримки.`,
      ],
      unmanaged: (f) => [
        `${capital(f.provider)} більше не керує консоллю ${f.organisation}`,
        `${f.by} (${f.provider}) ${f.at} повернув організацію ${f.organisation} до режиму «лише стан».\n\nОператори постачальника більше не входять до вашої консолі без запиту: вони бачать лише стан і показники, а будь-який доступ спершу погоджує власник. Доступи, що тривали й завершилися зараз: ${f.ended}.\n\nІсторія залишається в ${f.page}:\n${f.url}`,
      ],
    },
  },
};

/**
 * The organization's language: the one most of its sites speak (their main language), when the server has texts for
 * it; otherwise the installation's (DEFAULT_LANGUAGE). Ties go to the order of LANGUAGES.
 */
export async function organizationLanguage(sql: Tx, tenantId: string): Promise<Language> {
  const rows = await sql<{ locale: string }[]>`SELECT default_locale AS locale FROM widgets WHERE tenant_id = ${tenantId} AND default_locale IS NOT NULL`;
  const counts = new Map<Language, number>();
  for (const r of rows) {
    const l = baseLanguage(r.locale);
    if (isLanguage(l)) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  let best: Language | null = null;
  for (const l of LANGUAGES) if ((counts.get(l) ?? 0) > (best ? counts.get(best)! : 0)) best = l;
  return best ?? defaultLanguage();
}

const consoleUrl = (s: Services) => `${s.cfg.PUBLIC_BASE_URL.replace(/\/+$/, "")}/admin/#/settings`;

function facts(lang: Language, provider: string | null, url: string, more: Partial<Facts> & { organisation: string }): Facts {
  const w = W[lang];
  return {
    provider: provider ?? w.provider,
    page: w.page,
    url,
    operator: "",
    scope: "",
    hours: 0,
    reason: "",
    ticket: w.none,
    until: "?",
    by: w.provider,
    at: "?",
    ended: 0,
    ...more,
  };
}

/** The subject and text of one e-mail about a grant (exported for the tests). */
export function supportMailText(kind: SupportMailKind, g: GrantRow, provider: string | null, url: string, lang: Language): { subject: string; text: string } {
  const w = W[lang];
  const f = facts(lang, provider, url, {
    organisation: g.tenant_name ?? g.tenant_id,
    operator: plain(g.operator_name),
    scope: w.scope[g.scope],
    hours: kind === "extension" ? (g.extension_hours ?? 0) : g.hours,
    reason: plain(kind === "extension" ? (g.extension_reason ?? "") : g.reason),
    ticket: g.ticket ? plain(g.ticket) : w.none,
    until: when(kind === "requested" ? g.request_expires_at : g.expires_at),
  });
  const [subject, text] = w.mail[kind](f);
  return { subject, text };
}

/** The subject and text of the e-mail about the management mode (exported for the tests). */
export function managementMailText(
  kind: ManagementMailKind,
  p: { organisation: string; setting: Pick<SupportManagement, "setBy" | "setAt"> & { paused?: SupportManagement["paused"] }; ended: number },
  provider: string | null,
  url: string,
  lang: Language,
): { subject: string; text: string } {
  const w = W[lang];
  const f = facts(lang, provider, url, {
    organisation: p.organisation,
    by: p.setting.setBy ? plain(p.setting.setBy) : capital(provider ?? w.provider),
    at: when(p.setting.setAt),
    ended: p.ended,
  });
  const [subject, text] = w.mail[kind](f);
  const paused = kind === "managed" && p.setting.paused ? `${w.paused(when(p.setting.paused.at))}\n\n` : "";
  return { subject, text: paused + text };
}

async function sendToOwners(s: Services, tenantId: string, tag: string, mail: (lang: Language) => { subject: string; text: string }): Promise<void> {
  if (!s.mailer.configured) return;
  const owners = await s.sql<{ email: string }[]>`
    SELECT email FROM console_users WHERE tenant_id = ${tenantId} AND role = 'owner' AND NOT disabled ORDER BY email`;
  if (!owners.length) return;
  const { subject, text } = mail(await organizationLanguage(s.sql, tenantId));
  await Promise.all(owners.map((o) => trySend(s.mailer, s.log, tag, { to: o.email, subject, text })));
}

/** Sends one e-mail about a grant to every enabled owner of its organization; resolves when all were tried. */
export async function mailOwners(s: Services, kind: SupportMailKind, g: GrantRow, provider: string | null): Promise<void> {
  const tenant_name = g.tenant_name === null ? null : await organizationForPeople(s.sql, { id: g.tenant_id, name: g.tenant_name });
  await sendToOwners(s, g.tenant_id, `support-${kind}`, (lang) => supportMailText(kind, { ...g, tenant_name }, provider, consoleUrl(s), lang));
}

/** Tells the owners that the provider made their organization managed, or set it back to its state only. */
export async function mailManagement(s: Services, tenantId: string, setting: SupportManagement, ended: number, provider: string | null): Promise<void> {
  const [t] = await s.sql<{ name: string }[]>`SELECT name FROM tenants WHERE id = ${tenantId}`;
  if (!t) return;
  const organisation = await organizationForPeople(s.sql, { id: tenantId, name: t.name });
  const kind: ManagementMailKind = setting.mode === "managed" ? "managed" : "unmanaged";
  await sendToOwners(s, tenantId, `support-${kind}`, (lang) => managementMailText(kind, { organisation, setting, ended }, provider, consoleUrl(s), lang));
}

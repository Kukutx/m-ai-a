/**
 * The e-mails of alerts and of the weekly summary, plain text in English, Italian and Chinese (the language of the
 * console's other e-mails, mailLanguage). They hold a short title with the figures, the times and a link to the
 * console: never what visitors wrote, nor a sync's or a model's own error text (those are read in the console).
 */
import { mailLanguage, type MailLanguage } from "../auth/mailTexts.js";
import { oneLine, timeText } from "../runs/handoffMailTexts.js";

export interface AlertForText {
  code: string;
  severity: "warning" | "critical";
  params: Record<string, unknown>;
  target: { type: string; id: string; name: string } | null;
  raised_at: Date;
  resolved_at: Date | null;
}

const n = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v : "?");
const name = (v: unknown, fallback = ""): string => oneLine(typeof v === "string" && v ? v : fallback, 60);

type Titles = Record<string, (p: Record<string, unknown>, a: AlertForText) => string>;

const EN: Titles = {
  model_fallbacks: (p) => `${n(p.percent)}% of answers needed a backup model (${n(p.count)} of ${n(p.total)})`,
  failed_answers: (p) => `${n(p.percent)}% of answers failed (${n(p.count)} of ${n(p.total)})`,
  slow_first_token: (p) => `Answers are slow to start: the slowest wait ${Math.round(Number(p.p95Ms) / 100) / 10} s for the first words`,
  budget_used_up: (p) => `"${name(p.widget)}" used up today's token budget`,
  budget_runs_out_today: (p) => `"${name(p.widget)}" runs out of today's token budget at this pace`,
  budget_average_high: (p) => `"${name(p.widget)}" uses on average ${n(p.percent)}% of its daily token budget`,
  budget_trend: (p) => `"${name(p.widget)}" will reach its daily token budget in about ${n(p.days)} days`,
  storage_high: (p) => `Attachment storage is ${n(p.percent)}% full`,
  source_sync_failed: (p, a) => `The knowledge source "${name(p.source, a.target?.name)}" could not be updated`,
  source_sync_partial: (p, a) => `The knowledge source "${name(p.source, a.target?.name)}" was read only in part`,
  source_list_refused: (p, a) => `The knowledge source "${name(p.source, a.target?.name)}" sent a much shorter list, not taken`,
  search_keyword_only: (p) => `Search by meaning failed ${n(p.failures)} times in the last hour: answers use key words only`,
  vector_index_invalid: () => "Search by meaning runs without its index",
  private_alias_missing: (p) => `Assistants on the alias "${name(p.alias)}" have no model that keeps the data in-house`,
  alias_missing: (p) => `No model serves the alias "${name(p.alias)}"`,
  private_outside_only: (p) => `No model on your network is left to answer the alias "${name(p.alias)}"`,
  private_outside_first: (p) => `A model outside your network answers the alias "${name(p.alias)}" first`,
  private_model_dropped: (p, a) => `The model "${name(p.deployment, a.target?.name)}" is not used for the alias "${name(p.alias)}"`,
  model_unreachable: (p, a) => `The model "${name(p.deployment, a.target?.name)}" cannot be called from this server`,
  model_order_ignored: (p) => `The saved order of the alias "${name(p.alias)}" is not used`,
  origin_public_suffix: (p) => `"${name(p.widget)}" allows an address that lets no site in`,
  secret_unreadable: (p) => `${n(p.count)} saved keys or secrets cannot be read`,
  jobs_stuck: (p) => `${n(p.count)} background jobs have waited ${n(p.oldestMinutes)} minutes and no worker takes them (source updates, webhooks, tests)`,
  mail_failing: (p) => `E-mail is not going out: ${n(p.dropped)} given up and ${n(p.retrying)} still being tried`,
  server_down: (p) => `The server did not answer for ${n(p.minutes)} minutes`,
  availability_low: (p) => `Availability this month is ${n(p.percent)}%, below the target of ${n(p.target)}%`,
};

const IT: Titles = {
  model_fallbacks: (p) => `Il ${n(p.percent)}% delle risposte ha richiesto un modello di riserva (${n(p.count)} su ${n(p.total)})`,
  failed_answers: (p) => `Il ${n(p.percent)}% delle risposte non è riuscito (${n(p.count)} su ${n(p.total)})`,
  slow_first_token: (p) => `Le risposte partono lente: le più lente attendono ${Math.round(Number(p.p95Ms) / 100) / 10} s per le prime parole`,
  budget_used_up: (p) => `«${name(p.widget)}» ha esaurito il budget di token di oggi`,
  budget_runs_out_today: (p) => `A questo ritmo «${name(p.widget)}» esaurisce oggi il budget di token`,
  budget_average_high: (p) => `«${name(p.widget)}» usa in media il ${n(p.percent)}% del budget giornaliero di token`,
  budget_trend: (p) => `«${name(p.widget)}» raggiungerà il budget giornaliero di token tra circa ${n(p.days)} giorni`,
  storage_high: (p) => `Lo spazio per gli allegati è pieno al ${n(p.percent)}%`,
  source_sync_failed: (p, a) => `La fonte di conoscenza «${name(p.source, a.target?.name)}» non si è potuta aggiornare`,
  source_sync_partial: (p, a) => `La fonte di conoscenza «${name(p.source, a.target?.name)}» è stata letta solo in parte`,
  source_list_refused: (p, a) => `La fonte di conoscenza «${name(p.source, a.target?.name)}» ha inviato un elenco molto più corto, non accettato`,
  search_keyword_only: (p) => `La ricerca per significato non è riuscita ${n(p.failures)} volte nell'ultima ora: le risposte usano solo le parole chiave`,
  vector_index_invalid: () => "La ricerca per significato funziona senza il suo indice",
  private_alias_missing: (p) => `Gli assistenti dell'alias «${name(p.alias)}» non hanno un modello che tenga i dati in casa`,
  alias_missing: (p) => `Nessun modello serve l'alias «${name(p.alias)}»`,
  private_outside_only: (p) => `Non resta un modello della vostra rete per l'alias «${name(p.alias)}»`,
  private_outside_first: (p) => `Un modello fuori dalla vostra rete risponde per primo all'alias «${name(p.alias)}»`,
  private_model_dropped: (p, a) => `Il modello «${name(p.deployment, a.target?.name)}» non si usa per l'alias «${name(p.alias)}»`,
  model_unreachable: (p, a) => `Il modello «${name(p.deployment, a.target?.name)}» non si può chiamare da questo server`,
  model_order_ignored: (p) => `L'ordine salvato dell'alias «${name(p.alias)}» non si usa`,
  origin_public_suffix: (p) => `«${name(p.widget)}» ammette un indirizzo che non lascia entrare nessun sito`,
  secret_unreadable: (p) => `${n(p.count)} chiavi o segreti salvati non si possono leggere`,
  jobs_stuck: (p) => `${n(p.count)} attività in background attendono da ${n(p.oldestMinutes)} minuti e nessun worker le prende (aggiornamento delle fonti, webhook, test)`,
  mail_failing: (p) => `Le e-mail non partono: ${n(p.dropped)} abbandonate e ${n(p.retrying)} ancora in prova`,
  server_down: (p) => `Il server non ha risposto per ${n(p.minutes)} minuti`,
  availability_low: (p) => `La disponibilità di questo mese è ${n(p.percent)}%, sotto l'obiettivo del ${n(p.target)}%`,
};

const ZH: Titles = {
  model_fallbacks: (p) => `${n(p.percent)}% 的回答需要备用模型（${n(p.total)} 个中的 ${n(p.count)} 个）`,
  failed_answers: (p) => `${n(p.percent)}% 的回答失败（${n(p.total)} 个中的 ${n(p.count)} 个）`,
  slow_first_token: (p) => `回答开始较慢：最慢的要等 ${Math.round(Number(p.p95Ms) / 100) / 10} 秒才出现第一句`,
  budget_used_up: (p) => `“${name(p.widget)}”已用完今天的令牌预算`,
  budget_runs_out_today: (p) => `按当前速度，“${name(p.widget)}”今天会用完令牌预算`,
  budget_average_high: (p) => `“${name(p.widget)}”平均使用每日令牌预算的 ${n(p.percent)}%`,
  budget_trend: (p) => `“${name(p.widget)}”大约 ${n(p.days)} 天后会达到每日令牌预算`,
  storage_high: (p) => `附件存储已用 ${n(p.percent)}%`,
  source_sync_failed: (p, a) => `知识来源“${name(p.source, a.target?.name)}”无法更新`,
  source_sync_partial: (p, a) => `知识来源“${name(p.source, a.target?.name)}”只读取了一部分`,
  source_list_refused: (p, a) => `知识来源“${name(p.source, a.target?.name)}”发来的列表短得多，未采用`,
  search_keyword_only: (p) => `过去一小时语义搜索失败 ${n(p.failures)} 次：回答只用关键词`,
  vector_index_invalid: () => "语义搜索在没有索引的情况下运行",
  private_alias_missing: (p) => `别名“${name(p.alias)}”的助手没有把数据留在内部的模型`,
  alias_missing: (p) => `没有模型服务别名“${name(p.alias)}”`,
  private_outside_only: (p) => `别名“${name(p.alias)}”已没有您网络内的模型可用`,
  private_outside_first: (p) => `别名“${name(p.alias)}”先由您网络外的模型回答`,
  private_model_dropped: (p, a) => `模型“${name(p.deployment, a.target?.name)}”未用于别名“${name(p.alias)}”`,
  model_unreachable: (p, a) => `本服务器无法调用模型“${name(p.deployment, a.target?.name)}”`,
  model_order_ignored: (p) => `别名“${name(p.alias)}”保存的顺序未被使用`,
  origin_public_suffix: (p) => `“${name(p.widget)}”允许的地址不会放行任何网站`,
  secret_unreadable: (p) => `${n(p.count)} 个已保存的密钥或机密无法读取`,
  jobs_stuck: (p) => `${n(p.count)} 个后台任务已等待 ${n(p.oldestMinutes)} 分钟，没有工作进程处理（来源更新、Webhook、测试）`,
  mail_failing: (p) => `邮件发不出去：已放弃 ${n(p.dropped)} 封，仍在重试 ${n(p.retrying)} 封`,
  server_down: (p) => `服务器有 ${n(p.minutes)} 分钟没有响应`,
  availability_low: (p) => `本月可用率为 ${n(p.percent)}%，低于目标 ${n(p.target)}%`,
};

const TITLES: Record<MailLanguage, Titles> = { en: EN, it: IT, zh: ZH };

/** The alert in one line, with its figures. An unknown code (from a newer version) says only that something needs attention. */
export function alertTitle(a: AlertForText, lang: MailLanguage = mailLanguage()): string {
  const t = TITLES[lang][a.code];
  if (t) return t(a.params ?? {}, a);
  return lang === "it" ? `Qualcosa richiede attenzione (${a.code})` : lang === "zh" ? `有事项需要处理（${a.code}）` : `Something needs attention (${a.code})`;
}

/** The codes that have words, for the test that every code the server raises has them. */
export const TITLED_CODES = Object.keys(EN);

type NoticeKind = "opened" | "reminder" | "resolved" | "past";

interface Words {
  subject: Record<NoticeKind, (org: string, title: string) => string>;
  since: string;
  until: string;
  open: string;
  installation: string;
  why: (org: string | null) => string;
  stop: string;
  stopInstallation: string;
  nothingVisitors: string;
}

const W: Record<MailLanguage, Words> = {
  en: {
    subject: {
      opened: (o, t) => `${o}: needs attention: ${t}`,
      reminder: (o, t) => `${o}: still needs attention: ${t}`,
      resolved: (o, t) => `${o}: resolved: ${t}`,
      past: (o, t) => `${o}: ${t}`,
    },
    since: "Since",
    until: "Until",
    open: "Open the console",
    installation: "The assistant's server",
    why: (o) => (o ? `You get this e-mail as an owner or admin of ${o} in the assistant's console.` : "You get this e-mail because this address is set in ALERTS_EMAIL on the assistant's server."),
    stop: "Reminders stop when someone marks the alert as seen, or when it is over. An owner or admin can turn alert e-mails off for the organization, and each person for themselves.",
    stopInstallation: "Reminders stop when the alert is marked seen (platform API) or is over.",
    nothingVisitors: "This e-mail holds no conversation and nothing visitors wrote.",
  },
  it: {
    subject: {
      opened: (o, t) => `${o}: da controllare: ${t}`,
      reminder: (o, t) => `${o}: ancora da controllare: ${t}`,
      resolved: (o, t) => `${o}: risolto: ${t}`,
      past: (o, t) => `${o}: ${t}`,
    },
    since: "Dalle",
    until: "Fino alle",
    open: "Apri la console",
    installation: "Il server dell'assistente",
    why: (o) => (o ? `Ricevi questa e-mail come proprietario o amministratore di ${o} nella console dell'assistente.` : "Ricevi questa e-mail perché questo indirizzo è in ALERTS_EMAIL sul server dell'assistente."),
    stop: "I promemoria si fermano quando qualcuno segna l'avviso come visto, o quando è finito. Un proprietario o un amministratore può spegnere le e-mail degli avvisi per l'organizzazione, e ciascuno per sé.",
    stopInstallation: "I promemoria si fermano quando l'avviso è segnato come visto (API della piattaforma) o è finito.",
    nothingVisitors: "Questa e-mail non contiene conversazioni né quello che hanno scritto i visitatori.",
  },
  zh: {
    subject: {
      opened: (o, t) => `${o}：需要处理：${t}`,
      reminder: (o, t) => `${o}：仍需处理：${t}`,
      resolved: (o, t) => `${o}：已解除：${t}`,
      past: (o, t) => `${o}：${t}`,
    },
    since: "开始于",
    until: "结束于",
    open: "打开控制台",
    installation: "助手服务器",
    why: (o) => (o ? `您以 ${o} 的所有者或管理员身份收到此邮件。` : "您收到此邮件是因为该地址设置在助手服务器的 ALERTS_EMAIL 中。"),
    stop: "有人将告警标为已读或告警结束后，提醒即停止。所有者或管理员可以为整个组织关闭告警邮件，每个人也可以为自己关闭。",
    stopInstallation: "告警被标为已读（平台 API）或结束后，提醒即停止。",
    nothingVisitors: "此邮件不含任何对话，也不含访客写的内容。",
  },
};

/** One alert notice: opened, a reminder, resolved, or an outage already over (past). */
export function alertMail(
  a: AlertForText,
  kind: NoticeKind,
  o: { organisation: string | null; link: string | null; timeZone?: string | null },
  lang: MailLanguage = mailLanguage(),
): { subject: string; text: string } {
  const w = W[lang];
  const org = oneLine(o.organisation ?? w.installation);
  const title = alertTitle(a, lang);
  const lines = [title, "", `${w.since}: ${timeText(a.raised_at, o.timeZone ?? null, lang)}`];
  if (a.resolved_at && (kind === "resolved" || kind === "past")) lines.push(`${w.until}: ${timeText(a.resolved_at, o.timeZone ?? null, lang)}`);
  if (o.link) lines.push("", `${w.open}: ${o.link}`);
  lines.push("", w.nothingVisitors, w.why(o.organisation));
  if (kind === "opened" || kind === "reminder") lines.push(o.organisation ? w.stop : w.stopInstallation);
  return { subject: oneLine(w.subject[kind](org, title), 200), text: lines.join("\n") };
}

export interface WeekFigures {
  from: Date;
  to: Date;
  conversations: number;
  questions: number;
  unanswered: number;
  resolved: number;
  engaged: number;
  handoffs: number;
  feedbackUp: number;
  feedbackDown: number;
  failedAnswers: number;
  failedSources: number;
  alertsOpened: number;
  alertsOpen: number;
  availablePercent: number | null;
}

const WEEK: Record<MailLanguage, { subject: (o: string) => string; rows: (f: WeekFigures) => string[]; period: string; open: string; why: (o: string) => string; stop: string }> = {
  en: {
    subject: (o) => `${o}: the assistant's week`,
    period: "Week",
    rows: (f) => [
      `Conversations: ${f.conversations}`,
      `Questions: ${f.questions}, of which without an answer: ${f.unanswered}`,
      `Resolved by the assistant: ${f.resolved} of ${f.engaged} conversations`,
      `Requests for a person: ${f.handoffs}`,
      `Ratings: ${f.feedbackUp} helpful, ${f.feedbackDown} not helpful`,
      `Answers that failed: ${f.failedAnswers}`,
      `Knowledge sources that could not be updated: ${f.failedSources}`,
      `Alerts: ${f.alertsOpened} opened this week, ${f.alertsOpen} open now`,
      `Availability: ${f.availablePercent === null ? "not measured" : `${f.availablePercent}%`}`,
    ],
    open: "Details in the console",
    why: (o) => `You get this summary as an owner or admin of ${o}, because the weekly summary is on for it. An owner or admin can turn it off, and each person for themselves.`,
  },
  it: {
    subject: (o) => `${o}: la settimana dell'assistente`,
    period: "Settimana",
    rows: (f) => [
      `Conversazioni: ${f.conversations}`,
      `Domande: ${f.questions}, di cui senza risposta: ${f.unanswered}`,
      `Risolte dall'assistente: ${f.resolved} conversazioni su ${f.engaged}`,
      `Richieste di un operatore: ${f.handoffs}`,
      `Valutazioni: ${f.feedbackUp} utili, ${f.feedbackDown} non utili`,
      `Risposte non riuscite: ${f.failedAnswers}`,
      `Fonti di conoscenza non aggiornate: ${f.failedSources}`,
      `Avvisi: ${f.alertsOpened} aperti questa settimana, ${f.alertsOpen} aperti ora`,
      `Disponibilità: ${f.availablePercent === null ? "non misurata" : `${f.availablePercent}%`}`,
    ],
    open: "Dettagli nella console",
    why: (o) => `Ricevi questo riepilogo come proprietario o amministratore di ${o}, perché il riepilogo settimanale è attivo. Un proprietario o un amministratore può spegnerlo, e ciascuno per sé.`,
  },
  zh: {
    subject: (o) => `${o}：助手本周概况`,
    period: "周期",
    rows: (f) => [
      `对话：${f.conversations}`,
      `问题：${f.questions}，其中未回答：${f.unanswered}`,
      `助手独立解决：${f.engaged} 个对话中的 ${f.resolved} 个`,
      `转人工请求：${f.handoffs}`,
      `评价：${f.feedbackUp} 个有帮助，${f.feedbackDown} 个没帮助`,
      `失败的回答：${f.failedAnswers}`,
      `无法更新的知识来源：${f.failedSources}`,
      `告警：本周新增 ${f.alertsOpened} 个，当前未解除 ${f.alertsOpen} 个`,
      `可用率：${f.availablePercent === null ? "未测量" : `${f.availablePercent}%`}`,
    ],
    open: "在控制台查看详情",
    why: (o) => `您以 ${o} 的所有者或管理员身份收到此概况，因为该组织开启了每周概况。所有者或管理员可以关闭它，每个人也可以为自己关闭。`,
  },
};

/** The weekly summary: figures only, never a question's or an answer's text. */
export function weeklyMail(f: WeekFigures, o: { organisation: string; link: string; timeZone: string | null }, lang: MailLanguage = mailLanguage()): { subject: string; text: string } {
  const w = WEEK[lang];
  const org = oneLine(o.organisation);
  const lines = [`${w.period}: ${timeText(f.from, o.timeZone, lang)} – ${timeText(f.to, o.timeZone, lang)}`, "", ...w.rows(f), "", `${w.open}: ${o.link}`, "", w.why(org)];
  return { subject: oneLine(w.subject(org), 200), text: lines.join("\n") };
}

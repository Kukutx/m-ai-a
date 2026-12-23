/**
 * The words of a question about the console, as people ask it and as the guide says it: one short list per language.
 * An entry is what must be in the question (every word of it, each the start of a word; in Chinese, each a piece of the
 * text) and the guide's words it stands for. Add one when a real question finds nothing (test/consoleHelpQuestions.test.ts).
 */
import type { GuideLanguage } from "./guide.js";

export type Synonym = readonly [asked: string, said: string];

export const SYNONYMS: Readonly<Record<string, readonly Synonym[]>> = {
  it: [
    ["avvis", "notifiche attiva"], ["squill", "suono avvisi"],
    ["chiud", "concludi risolta"], ["termin", "concludi risolta"], ["chius richiest", "risolte"], ["finit richiest", "risolte"],
    ["pass colleg", "trasferisci ufficio"], ["pass richiest", "trasferisci ufficio"], ["gira colleg", "trasferisci ufficio"], ["giro colleg", "trasferisci ufficio"], ["gira richiest", "trasferisci ufficio"], ["giro richiest", "trasferisci ufficio"], ["mand uffici", "trasferisci ufficio"], ["pass uffici", "trasferisci ufficio"], ["competenz", "trasferisci ufficio"], ["inoltr colleg", "trasferisci ufficio"],
    ["allontan", "disponibile assente"], ["uscir", "disponibile assente"], ["esco", "disponibile assente"], ["rispond cittadin", "rispondi richiesta"], ["rispond person", "rispondi richiesta"], ["rispond client", "rispondi richiesta"], ["paus person", "disponibile assente"], ["nome cittadin", "nome visibile persone"], ["nome vede", "nome visibile persone"], ["mio nome", "nome visibile persone"], ["nome sbagliat", "nome visibile persone"], ["firm", "nome visibile"],
    ["pront rispost", "rapide"], ["predefinit rispost", "rapide"], ["modell rispost", "rapide"], ["fras pront", "risposte rapide"], ["fras scritt", "risposte rapide"], ["messagg arrivat", "rispondi richiesta"], ["messagg nuov", "rispondi richiesta"],
    ["intelligenza artificiale scriv", "bozza"], ["ia scriv", "bozza"], ["suggeri risposta", "bozza"],
    ["cittadin", "visitatore persona"], ["client", "visitatore persona"],
    ["aggiung colleg", "invitare persona utenti"], ["nuov colleg", "invitare persona utenti"], ["aggiung utent", "invitare persona"], ["aggiung operator", "invitare persona ruolo"], ["crea utent", "invitare persona"], ["creo utent", "invitare persona"],
    ["entra", "accedere accesso"], ["login", "accedere accesso"], ["loggar", "accedere accesso"], ["togli access", "disattiva rimuovi persone"], ["tolgo access", "disattiva rimuovi persone"], ["andat colleg", "disattiva rimuovi persone"], ["pension", "disattiva rimuovi persone"], ["non lavora", "disattiva rimuovi persone"], ["dimess", "disattiva rimuovi persone"],
    ["dimenticat password", "password dimenticata reset"], ["permess", "ruoli"], ["diventa", "ruolo persona"], ["differenz assistent", "insieme principali"], ["differenz widget", "insieme principali"], ["utent", "persona persone"], ["grand", "larghezza altezza dimensione"], ["piccol", "larghezza altezza dimensione"], ["log", "conversazioni registro"], ["dialog", "conversazione"],
    ["statistic", "analisi valori"], ["report", "analisi esporta"], ["numeri", "analisi valori"], ["quant domande", "analisi domande frequenti"], ["quant person", "analisi conversazioni"], ["grafici", "analisi"], ["grafico", "analisi"],
    ["spend", "costo stimato consumi"], ["spes", "costo stimato consumi"], ["prezz", "costo"],
    ["sbagliat", "sbagliate correggere"], ["corregg", "correggi verificata"], ["excel", "csv esportare"], ["scaric conversazion", "esportare"],
    ["pdf", "file caricare"], ["word", "file caricare"], ["document caric", "file"],
    ["non aggiornat", "aggiorna superate"], ["cambiat sito", "aggiorna fonte"],
    ["ferie", "giorni particolari festività orario"], ["siamo chius", "giorni particolari festività orario"], ["chiusur", "giorni particolari festività orario"], ["nessun rispond", "aspetta ufficio e-mail"], ["nuov uffici", "creare ufficio"], ["aggiung uffici", "creare ufficio"], ["festiv", "giorni particolari"], ["vacanz", "giorni particolari festività orario"],
    ["sospes", "sospendere spegnere"], ["spegn chat", "sospendere sospendi"], ["paus chat", "sospendere sospendi"], ["spengo chat", "sospendere sospendi"], ["disattiv chat", "sospendere sospendi"], ["ferm chat", "sospendere sospendi"], ["spegn assistent", "sospendere sospendi"],
    ["non vede chat", "compare"], ["non appare", "compare"], ["appar chat sito", "codice incorpora inserire"], ["mostr chat sito", "codice incorpora inserire"], ["arrabbiat", "tono buone pratiche"], ["scortes", "tono buone pratiche"], ["dare lei", "tono cortesia"], ["dare tu", "tono cortesia"], ["mand messagg", "rispondi"], ["invi messagg", "rispondi"], ["sparit", "compare"], ["mett chat sito", "codice incorpora inserire"], ["mett widget sito", "codice incorpora inserire"], ["install", "codice incorpora inserire"],
    ["scritta", "messaggio testo"], ["messagg inizial", "messaggio benvenuto"], ["prim messagg", "messaggio benvenuto"], ["salut", "messaggio benvenuto"], ["tinta", "colore principale"], ["blu", "colore principale"], ["ross", "colore principale"], ["verd", "colore principale"],
    ["chatgpt", "modello chiave openai"], ["openai", "modello chiave"], ["claude", "modello chiave anthropic"], ["gemini", "modello chiave"], ["bot", "assistente"], ["robot", "assistente"], ["chatbot", "assistente chat"],
    ["prov assistent", "test domande serie"], ["verific assistent", "test domande serie"],
    ["dove cominci", "primi passi installazione"], ["dove iniz", "primi passi installazione"], ["ingles", "lingua"], ["italian", "lingua"], ["cines", "lingua"], ["traduzion", "lingue testi"],
    ["version prima", "annullare cronologia ripristina"], ["torna indietro", "annullare cronologia ripristina"], ["tornar prima", "annullare cronologia ripristina"], ["ho sbagliato", "annullare cronologia ripristina"], ["ripristin", "annullare cronologia"],
    ["rispond messagg", "rispondi richiesta"], ["rispond chat", "rispondi richiesta"], ["rispond conversazion", "rispondi richiesta"], ["scriv cittadin", "rispondi richiesta"], ["contatt cittadin", "rispondi richiesta"],
    ["assegn richiest", "trasferisci ufficio"], ["smist", "trasferisci ufficio"], ["inoltr", "trasferisci ufficio"], ["spost richiest", "trasferisci ufficio"], ["mand colleg", "trasferisci ufficio"],
    ["finit", "concludi risolta"], ["complet richiest", "concludi risolta"], ["archivi richiest", "concludi risolta"],
    ["sonor", "suono avvisi"], ["suoneria", "suono avvisi"],
    ["pranzo", "disponibile assente"], ["vado via", "disponibile assente"], ["non disponibil", "disponibile assente"],
    ["veloc rispost", "rapide"],
    ["natal", "giorni particolari festività orario"], ["pasqu", "giorni particolari festività orario"], ["ferragost", "giorni particolari festività orario"], ["capodann", "giorni particolari festività orario"],
    ["cerc conversazion", "trovare leggere"], ["vecchi conversazion", "trovare leggere"],
    ["quant conversazion", "analisi valori"], ["quant chat", "analisi valori"], ["quant usa", "analisi valori"], ["quant cittadin", "analisi valori"], ["quant utent", "analisi valori"], ["quant richiest", "analisi valori"],
    ["formal", "tono cortesia"], ["informal", "tono cortesia"], ["gentil", "tono cortesia"],
    ["vecchi informazion", "aggiorna superate"], ["vecchi rispost", "aggiorna superate"], ["vecchi pagin", "aggiorna superate"], ["vecchi dati", "aggiorna superate"], ["cambiat informazion", "aggiorna superate"], ["scadut informazion", "aggiorna superate"],
    ["elimin pagin", "togliere fonte risposte"], ["cancell pagin", "togliere fonte risposte"], ["elimin font", "togliere fonte risposte"], ["cancell font", "togliere fonte risposte"],
    ["sinistr", "posizione dimensione"], ["destr", "posizione dimensione"], ["spost chat", "posizione dimensione"],
    ["non vede nient", "compare sito"], ["non vede nulla", "compare sito"], ["non vede sito", "compare sito"], ["codice non funzion", "compare sito"],
    ["promuov", "ruolo persona"], ["nomin amministrat", "ruolo persona"],
    ["elimin utent", "disattiva rimuovi persone"], ["cancell utent", "disattiva rimuovi persone"], ["elimin colleg", "disattiva rimuovi persone"], ["cancell colleg", "disattiva rimuovi persone"], ["togli colleg", "disattiva rimuovi persone"], ["licenziat", "disattiva rimuovi persone"],
    ["password altr", "collega accedere"], ["password colleg", "collega accedere"], ["password utent", "collega accedere"], ["password operator", "collega accedere"],
    ["corregg scritto", "messaggio inviato"], ["sbagliat scriver", "correggere messaggio inviato"], ["annull messagg", "messaggio inviato"], ["ritir messagg", "messaggio inviato"], ["cancell messagg", "messaggio inviato"],
    ["voglio piu rispond", "togliere fonte risposte"], ["deve piu rispond", "togliere fonte risposte"],
    ["stemm", "logo"],
    ["quant temp restan", "conservano conversazioni"], ["quant temp conserv", "conservano conversazioni"], ["quant temp rimang", "conservano conversazioni"], ["quant temp tenet", "conservano conversazioni"],
    ["cancell dati", "cancellare dati visitatore"], ["elimin dati", "cancellare dati visitatore"], ["oblio", "cancellare dati visitatore"], ["gdpr", "cancellare dati visitatore"],
    ["nascond pagin", "togliere fonte risposte"], ["esclud pagin", "togliere fonte risposte"],
    ["addestr", "aggiungere fonte sito"], ["insegn", "aggiungere fonte sito"], ["istru", "aggiungere fonte sito"], ["far leggere", "aggiungere fonte sito"], ["imparar", "aggiungere fonte sito"],
    ["occupat", "disponibile assente"], ["malat", "disponibile assente"], ["fuori uffici", "disponibile assente"], ["paus pranz", "disponibile assente"],
    ["template", "rapide"], ["precompilat", "rapide"], ["standard rispost", "rapide"], ["incoll rispost", "rapide"],
    ["firm", "nome visibile persone"], ["cognom", "nome visibile persone"],
    ["agosto", "giorni particolari festività orario"], ["sciopero", "giorni particolari festività orario"], ["estiv", "giorni particolari festività orario"], ["chius sabato", "giorni particolari festività orario"], ["chius domenica", "giorni particolari festività orario"], ["chius weekend", "giorni particolari festività orario"], ["fine settimana", "giorni particolari festività orario"],
    ["sportell", "ufficio gruppi"], ["dipartiment", "ufficio gruppi"],
    ["chat vecchi", "trovare leggere"], ["chat passat", "trovare leggere"], ["conversazion passat", "trovare leggere"], ["conversazion vecchi", "trovare leggere"], ["storic conversazion", "trovare leggere"], ["storic chat", "trovare leggere"],
    ["non ver", "risposta sbagliata correggere"], ["invent", "risposta sbagliata correggere"], ["fals", "risposta sbagliata correggere"], ["bugi", "risposta sbagliata correggere"], ["inesatt", "risposta sbagliata correggere"], ["scorrett", "risposta sbagliata correggere"], ["rispond mal", "risposta sbagliata correggere"],
    ["stamp conversazion", "esportare"], ["salv conversazion", "esportare"], ["backup conversazion", "esportare"], ["copia conversazion", "esportare"],
    ["andament", "analisi valori"], ["utilizzat", "analisi valori"],
    ["pagar ia", "costo stimato consumi"], ["pagar assistent", "costo stimato consumi"], ["paghiam", "costo stimato consumi"], ["budget", "costo stimato consumi"], ["costa ia", "costo stimato consumi"], ["cost intelligenza", "costo stimato consumi"],
    ["nuov assistent", "creare assistente"], ["altr assistent", "creare assistente"], ["second assistent", "creare assistente"],
    ["fras inizial", "messaggio benvenuto"], ["fras benvenuto", "messaggio benvenuto"],
    ["domand inizial", "domande suggerite"], ["domand pront", "domande suggerite"],
    ["mistral", "modello chiave"], ["llama", "modello chiave"], ["api key", "modello chiave"], ["chiave api", "modello chiave"],
    ["collaud", "test domande serie"], ["qualità rispost", "test domande serie"], ["simul", "test domande serie"],
    ["docx", "file caricare"], ["regolament", "file caricare"], ["manuale", "file caricare"],
    ["grafica chat", "colore principale aspetto"], ["stile chat", "colore principale aspetto"], ["aspetto grafico", "colore principale aspetto"],
    ["nome console", "aspetto console logo"], ["grafica console", "aspetto console logo"], ["personalizz console", "aspetto console logo"],
    ["wordpress", "codice incorpora inserire"], ["joomla", "codice incorpora inserire"], ["webmaster", "codice incorpora inserire"],
    ["scompar", "compare sito"], ["sparit chat", "compare sito"],
    ["manutenzion", "sospendere sospendi"], ["blocc chat", "sospendere sospendi"], ["nascond chat", "sospendere sospendi"],
    ["nuov dipendent", "invitare persona utenti"], ["aggiung dipendent", "invitare persona utenti"], ["nuov arrivat", "invitare persona utenti"], ["assunt", "invitare persona utenti"], ["registr colleg", "invitare persona utenti"], ["iscriv colleg", "invitare persona utenti"], ["nuov account", "invitare persona utenti"], ["aggiung collaborat", "invitare persona utenti"],
    ["blocc utent", "disattiva rimuovi persone"], ["blocc colleg", "disattiva rimuovi persone"], ["revoc", "disattiva rimuovi persone"], ["dimission", "disattiva rimuovi persone"], ["blocc account", "disattiva rimuovi persone"],
    ["bloccat colleg", "collega accedere accesso"], ["non entra colleg", "collega accedere accesso"],
    ["dare permess", "cambiare ruolo persona"], ["permess amministrat", "cambiare ruolo persona"], ["dare ruolo", "cambiare ruolo persona"], ["renda amministrat", "cambiare ruolo persona"],
    ["richiest cancellazion", "cancellare dati visitatore"],
    ["dark", "tema"], ["modalità notte", "tema"],
    ["repart", "ufficio gruppi"], ["settor", "ufficio gruppi"], ["scuro", "tema"],
  ],
  en: [
    ["alert", "notifications"], ["coworker", "invite person"], ["colleague add", "invite person"], ["add user", "invite person"], ["add someone", "invite person"], ["teammate", "invite person"],
    ["stat", "insights figures"], ["report", "insights export"], ["analytics", "insights"], ["number", "insights figures"],
    ["close request", "finish resolved"], ["close conversation", "finish resolved"], ["bot", "assistant"], ["chatbot", "assistant chat"], ["turn off chat", "pause"], ["disable chat", "pause"], ["stop chat", "pause"],
    ["color", "colour accent"], ["colour", "color accent"], ["blue", "color accent"], ["red", "color accent"], ["green", "color accent"], ["bigger", "width height size"], ["smaller", "width height size"], ["pending", "waiting"], ["user", "person"], ["login", "sign in"], ["log in", "sign in"], ["forgot password", "password reset"],
    ["excel", "csv export"], ["download conversation", "export"], ["pdf", "file upload"], ["spend", "estimated cost usage"], ["price", "estimated cost usage"], ["holiday", "special days hours"], ["where start", "first steps installation"], ["where begin", "first steps installation"],
    ["install chat", "code embed add"], ["put site", "code embed add"], ["chatgpt", "model key openai"], ["openai", "model key"], ["canned", "quick replies"], ["angry", "tone good practice"], ["mad", "tone good practice"], ["rude", "tone good practice"], ["send", "reply"], ["outdated", "update"], ["current", "update outdated"], ["department", "offices groups"],
    ["hand over", "transfer office"], ["hand someone", "transfer office"], ["forward request", "transfer office"], ["assign request", "transfer office"],
    ["many people", "insights figures"], ["many conversation", "insights figures"], ["many question", "insights figures"], ["many chat", "insights figures"],
    ["how long kept", "conversations kept"], ["how long keep", "conversations kept"], ["retention", "conversations kept"],
    ["delete data", "erase person data"], ["erase data", "erase person data"], ["gdpr", "erase person data"],
    ["remove colleague", "disable remove person"], ["remove user", "disable remove person"], ["delete user", "disable remove person"], ["delete colleague", "disable remove person"],
    ["lunch", "away available"], ["break", "away available"],
    ["sound", "notifications alert"], ["notified", "notifications alert"],
    ["promote", "role person"], ["make admin", "role person"],
    ["formal", "tone"], ["polite", "tone"],
    ["christmas", "special days hours"], ["easter", "special days hours"],
    ["nothing appear", "chat appear"], ["nothing show", "chat appear"],
    ["unsend", "correct message sent"], ["take back", "correct message sent"], ["typo", "correct message sent"], ["delete message", "correct message sent"],
    ["test assistant", "check set questions"], ["test bot", "check set questions"], ["try assistant", "check set questions"], ["try bot", "check set questions"],
    ["train", "add source website"], ["teach", "add source website"], ["learn", "add source website"],
    ["invent", "wrong answer correct"], ["made up", "wrong answer correct"], ["false", "wrong answer correct"], ["hallucinat", "wrong answer correct"], ["not true", "wrong answer correct"], ["incorrect", "wrong answer correct"],
    ["we pay", "estimated cost usage"], ["pay ai", "estimated cost usage"], ["budget", "estimated cost usage"],
    ["template", "quick replies"], ["saved repl", "quick replies"],
    ["bank holiday", "special days hours"], ["closed saturday", "special days hours"], ["closed sunday", "special days hours"], ["vacation", "special days hours"],
    ["old conversation", "find read conversation"], ["old chat", "find read conversation"], ["past conversation", "find read conversation"], ["past chat", "find read conversation"],
    ["print conversation", "export"], ["save conversation", "export"], ["backup conversation", "export"],
    ["new assistant", "create assistant"], ["another assistant", "create assistant"], ["second assistant", "create assistant"],
    ["claude", "model key"], ["gemini", "model key"], ["mistral", "model key"], ["api key", "model key"],
    ["wordpress", "code embed add"], ["webmaster", "code embed add"],
    ["maintenance", "pause"], ["hide chat", "pause"],
    ["new employee", "invite person"], ["new hire", "invite person"], ["new account", "invite person"], ["register colleague", "invite person"],
    ["revoke", "disable remove person"], ["resigned", "disable remove person"], ["block user", "disable remove person"],
    ["give permission", "change person role"], ["admin permission", "change person role"], ["give admin", "change person role"],
    ["surname", "name people see"], ["last name", "name people see"], ["signature", "name people see"],
    ["disappear", "chat appear"],
    ["dark mode", "theme"],
    ["docx", "file upload"], ["word file", "file upload"], ["word document", "file upload"],
    ["revert", "undo history restore"],
    ["previous version", "undo history restore"], ["go back", "undo history restore"], ["first message", "welcome message"], ["greeting", "welcome message"], ["pass request", "transfer office"], ["retired", "disable remove person"], ["left company", "disable remove person"],
  ],
  // Read in the English guide: what the console's own Chinese labels (its catalog, see dictionary.ts) do not say already.
  zh: [
    ["回复", "reply"], ["回答", "answer"], ["发送", "reply"], ["发消息", "reply"], ["请求", "request"], ["同事", "invite person"], ["员工", "invite person"], ["添加", "add"], ["新增", "add"], ["邀请", "invite"], ["颜色", "accent color look"],
    ["通知", "notifications"], ["提醒", "notifications"], ["上传", "upload"], ["文件", "file"], ["网站", "website"], ["网页", "website page"], ["统计", "insights figures"], ["报表", "insights export"], ["导出", "export"], ["下载", "export"],
    ["密码", "password"], ["登录", "sign in"], ["忘记", "reset"], ["关闭 聊天", "pause"], ["暂停", "pause"], ["标志", "logo"], ["图标", "logo icon"], ["语言", "language"], ["费用", "estimated cost usage"], ["多少钱", "estimated cost usage"],
    ["错误", "wrong"], ["答错", "wrong answers"], ["修改", "change edit"], ["更改", "change edit"], ["删除", "delete"], ["区别", "difference"], ["角色", "roles"], ["权限", "roles"], ["节假日", "special days hours"], ["假期", "special days hours"],
    ["训练", "add source"], ["学习", "add source"], ["编造", "wrong answers correct"], ["不对", "wrong answers correct"], ["付费", "estimated cost usage"], ["账单", "estimated cost usage"], ["新员工", "invite person"], ["离职", "disable remove person"], ["午休", "away available"], ["模板", "quick replies"], ["以前的 对话", "find read conversation"], ["历史 对话", "find read conversation"], ["深色", "theme"],
    ["部门", "offices groups"], ["转给", "transfer"], ["转交", "transfer"], ["结束", "finish resolved"], ["快捷", "quick replies"], ["草稿", "draft"], ["测试", "test"], ["开始", "first steps"], ["安装", "code embed add"], ["慢", "slow answers"], ["不显示", "appear"], ["模型", "model"], ["恢复", "undo history restore"], ["版本", "version"],
  ],
};

/**
 * Names the console changed (1.0.59), the one before and the one now: the only place that knows both. A question, an
 * answer or a note may say either, and the guide have either.
 */
export const RENAMED: Readonly<Record<GuideLanguage, readonly Synonym[]>> = {
  it: [["Canali", "Messaggistica"], ["Soddisfazione", "Valutazioni positive"], ["Risposte basate sulle fonti", "Domande senza risposta"]],
  en: [["Channels", "Messaging"], ["Satisfaction", "Helpful ratings"], ["Answered from knowledge", "Questions without an answer"]],
};
/** What else a name is or was called. */
export const otherNames = (language: GuideLanguage, name: string): string[] => RENAMED[language].flatMap(([before, now]) => (name === before ? [now] : name === now ? [before] : []));

/**
 * Words that say nothing of what a question is about, beside the stop words of every language (knowledge/stopwords.ts):
 * speaking of the page open, asking to be helped, doing as such.
 */
export const COMMON: ReadonlySet<string> = new Set(
  (
    "cos pagina qui qua funziona funzionano funzionare serve servono servire significa vuol vedo vedere vede trovo trovare usare uso usa metto mettere bene " +
    "riesco riesce riuscire capisco capire spiega spiegami spiegare aiuto aiutami aiutare schermata prima ora adesso qualcuno nessuno cose cosa parte modo troppo troppa sempre far aiuta differenza mostra mostrare ad ed ogni vado va vai andare andato andata messo fatto farlo farla " +
    "page here work works working mean means see show use using screen thing things way explain someone something put too always difference " +
    // How a wish or a doubt is put («vorrei che fosse…»).
    "vorremmo volevo volevamo vorrebbe fosse fossero fossi sia siano sarebbe sarebbero sarei saremmo avrei avrebbe avremmo avessi avesse avevo aveva avuto abbia potremmo potrebbero dovrebbe dovremmo fanno piacere scusa possibile being wants needs possible able getting got doing still already anymore"
  ).split(" "),
);

/** What is done to a thing: alone («can I change something here?») they do not say which. */
export const ACTS: Readonly<Record<GuideLanguage, readonly string[]>> = { it: ["cambiare", "modificare"], en: ["change", "edit"] };

/** When it was or will be: beside two other words of a question it adds nothing («chi ha modificato l'assistente ieri?»). */
export const WHEN: ReadonlySet<string> = new Set("ieri oggi domani stamattina stasera weekend sabato domenica mattina pomeriggio sera notte yesterday today tomorrow tonight saturday sunday morning afternoon evening night".split(" "));

/** A clock time or someone's telephone number is asked: of an office or a bus, never of the console, whose guide has none. */
export const WHAT_TIME = /(?:^|[^\p{L}])(?:che\s+or[ae]|che\s+numero\s+ha|qual\s+è\s+il\s+(?:numero|telefono)\s+de[il]\p{L}*|what\s+time|what(?:'s|’s|\s+is)\s+the\s+(?:phone\s+)?number\s+(?:of|for))(?=[^\p{L}]|$)|几点|电话是多少/iu;

/** Who changed something is asked, whatever it was: the audit log says it, not the part that explains how to change it. */
export const WHO_DID =
  /(?:^|[^\p{L}])(?:chi\s+(?:(?:è\s+che\s+)?(?:l['’]\s*|l[oaie]\s+)?(?:ha|hanno)|è\s+stato\s+a)\s+(?:cancell|elimin|modific|cambi|tolt|rimoss|aggiunt|creat|disattiv|pubblic|sospes|fatto\s+(?:l[ae]\s+|un['’a]?\s*|quest\p{L}+\s+)?modific)|who\s+(?:has\s+)?(?:chang|delet|remov|add|creat|edit|modifi|publish|paus|disabl)\p{L}*ed(?![\p{L}]))|谁(?:把[^，。？?]{1,12})?(?:删|改|修改|更改|添加|新增|创建|停用|发布)[^，。？?]{0,2}了/iu;

/** A question about the help itself («cosa puoi fare?»). */
export const ABOUT_HELP: readonly RegExp[] = [
  /\bcosa\s+(?:sai|puoi)\s+(?:fare|dirmi|rispondere)\b/iu, /\bchi\s+sei\b/iu, /\bcome\s+(?:ti\s+uso|posso\s+usarti|funzioni)\b/iu, /\bcosa\s+(?:posso|si\s+può)\s+chiederti\b/iu, /\ba\s+cosa\s+servi\b/iu, /\bcome\s+(?:puoi|mi\s+puoi)\s+aiutar/iu,
  /\bwhat\s+(?:can|do)\s+you\s+(?:do|know|answer)\b/iu, /\bwho\s+are\s+you\b/iu, /\bhow\s+can\s+you\s+help\b/iu, /\bwhat\s+can\s+i\s+ask\b/iu,
  /你(?:能|可以|会)(?:做|干|回答|帮我做)(?:什么|啥)/u, /你会什么/u, /你是谁/u, /能问你?什么/u,
];

/** Words that point at what is on the screen («questa richiesta», "this one"): the question is about the page open. */
export const POINTS_HERE = /(?:^|[^\p{L}])(?:quest[aoei]?|qui|qua|this|these|here)(?=[^\p{L}]|$)|这|此处/iu;

/** A question about something that does not work. */
export const PROBLEM = /(?:^|[^\p{L}])(?:non|errore|errori|perché|not|error|why|won't|can't|doesn't|don't|dont|cannot|isn't|wrong|sbagliat[oaei])(?=[^\p{L}]|$)|不|没|错|为什么/iu;

/** A question about what something is or is for, not how to do it. */
export const WHAT_IS = /(?:^|[^\p{L}])(?:(?:che\s+)?cos(?:'|’|a\s+)è|cosa\s+(?:serv(?:e|ono)|indica(?:no)?)|(?:vuol|vogliono)\s+dire|significa(?:no)?|differenz[ae]|what(?:'s|’s|\s+is|\s+are)|meaning|means?|difference)(?=[^\p{L}]|$)|是什么|什么是|意思|区别/iu;

/** How a question that goes on from the one before begins («e per il telefono?», "and on the phone?"). */
export const GOES_ON = /^\s*(?:(?:e|ed|ma|poi|oppure|invece|and|but|or|then|what\s+about|how\s+about)(?=[\s,])|那|还有|如果)/iu;

/** The help's own part of the guide: what it can do. */
export const HELP_PART: Readonly<Record<GuideLanguage, string>> = { it: "it/per-iniziare#che-cosa-può-fare-laiuto", en: "en/getting-started#what-help-can-do" };

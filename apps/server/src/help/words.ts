/**
 * How a question about the console is worded, beside what it is about (asked.ts, with the ways people ask for each thing):
 * that it points at the page open, goes on from the one before, asks what a thing is or who did something.
 */
import type { GuideLanguage } from "./guide.js";
import { plain } from "./plain.js";

/**
 * Names the console changed (1.0.59), the one before and the one now: the only place that knows both. A question, an
 * answer or a note may say either, and the guide have either.
 */
export const RENAMED: Readonly<Record<GuideLanguage, readonly (readonly [before: string, now: string])[]>> = {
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

/** A clock time or someone's telephone number is asked: of an office or a bus, never of the console, whose guide has none. */
export const WHAT_TIME = /(?:^|[^\p{L}])(?:che\s+or[ae]|che\s+numero\s+ha|qual\s+è\s+il\s+(?:numero|telefono)\s+de[il]\p{L}*|what\s+time|what(?:'s|’s|\s+is)\s+the\s+(?:phone\s+)?number\s+(?:of|for))(?=[^\p{L}]|$)|几点|电话是多少/iu;

/** The console's own things: a question that names one is not surely about something else, whatever it says beside it. */
export const OWN_THINGS =
  /(?:^|[^\p{L}])(?:console|pagin[ae]|sit[oi]|chat\p{L}*|widget|bot|assistent\p{L}*|font[ei]|rispost\p{L}*|rispond\p{L}*|domand\p{L}*|conversazion\p{L}*|collega|collegh\p{L}*|utent\p{L}*|operator\p{L}*|messagg\p{L}*|richiest[ae]|account|report|numeri|statistic\p{L}*|gestional[ei]|protocoll[oi]|pages?|(?:web)?sites?|assistants?|sources?|answers?|repl(?:y|ies)|questions?|conversations?|colleagues?|users?|messages?|requests?|accounts?|reports?|statistics|figures)(?=[^\p{L}]|$)|网站|网页|页面|助手|聊天|对话|回答|请求|账号|账户|后台|控制台|来源|回复|同事|来源|控制台|消息/iu;

/** Who changed something is asked, whatever it was: the audit log says it, not the part that explains how to change it. */
export const WHO_DID =
  /(?:^|[^\p{L}])(?:chi\s+(?:(?:è\s+che\s+)?(?:l['’]\s*|l[oaie]\s+)?(?:ha|hanno)|è\s+stato\s+a)\s+(?:cancell|elimin|modific|cambi|tolt|rimoss|aggiunt|creat|disattiv|pubblic|sospes|fatto\s+(?:l[ae]\s+|un['’a]?\s*|quest\p{L}+\s+)?modific)|who\s+(?:has\s+)?(?:chang|delet|remov|add|creat|edit|modifi|publish|paus|disabl)\p{L}*ed(?![\p{L}]))|谁(?:把[^，。？?]{1,12})?(?:删|改|修改|更改|添加|新增|创建|停用|发布)[^，。？?]{0,2}了/iu;

/** The same told as a story: something was changed, and at the end who it was («hanno tolto una fonte, chi è stato?»). */
export const BY_WHOM =
  /(?:^|[^\p{L}])(?:(?:cancell|elimin|modific|cambia|tolt|rimoss|aggiunt|creat|disattiv|pubblic|sospe)[^.?!]*\s(?:(?:sapere|capire|vedere|scoprire)\s+(?:da\s+)?chi|chi\s+è\s+stato|chi\s+l['’]?\s?h?a\s+fatto)\s*[.?!]*\s*$|(?:chang|delet|remov|add|creat|edit|modifi|publish|paus|disabl)\p{L}*ed[^.?!]*\s(?:(?:know|see|find\s+out|tell(?:\s+me)?)\s+(?:by\s+)?who(?:m)?(?:\s+(?:it\s+was|did\s+it))?|who\s+(?:did\s+it|was\s+it|it\s+was)|by\s+whom)\s*[.?!]*\s*$)/iu;

/** Who may do or see a thing in the console is asked; who may use the chat is not. */
export const WHO_MAY =
  /(?:^|[^\p{L}])(?:chi\s+(?:altr[oi]\s+)?(?:(?:può|puo|possono)\s+(?!aiut|us[ao]|scriver|parlar|chatt|dir|aver)\p{L}|(?:vede|vedono|legge|leggono)(?!\p{L})|ha\s+(?:il\s+)?(?:permesso|diritto|accesso)(?!\p{L}))|who\s+(?:else\s+)?(?:(?:can|may|is\s+allowed\s+to|is\s+able\s+to)\s+(?!help|use|talk|write|chat|tell)\p{L}|(?:sees|reads)(?!\p{L})|has\s+(?:access|permission)(?!\p{L})))|(?:谁|哪些人|(?:哪个|哪些|什么)角色)(?:能够?|可以|有权限?)(?!帮|用|告诉)/iu;

/**
 * Words that make another question of one asked in nearly the same words («to block access out of hours» is not to take it
 * away): what then speaks for the thing people ask for with the others, 0 to 1.
 */
export const ANOTHER_THING: readonly (readonly [keys: string, words: RegExp, left: number])[] = [
  ["leaver", /fuori\s+orario|di\s+notte|(?:nel|in|il)\s+(?:weekend|fine\s+settimana)|in\s+cert[ie]\s+(?:orari|ore|giorni)|(?:out\s+of|outside|after)\s+(?:\p{L}+\s+)?hours|at\s+night|weekends?|下班|夜间|周末/iu, 0],
  ["slow", /^(?!.*(?:assistent|assistant|rispost|answer|repl|chat|bot|助手|回答|聊天)).*(?:(?:^|[^\p{L}])(?:pc|computer|portatile|stampante|internet|rete|wi-?fi|laptop|printer|network)(?!\p{L})|电脑|打印机|网络)/iu, 0],
  ["cost", /(?:^|[^\p{L}])(?:tetto|limit[ei]|massimo|soglia|budget|limits?|cap)(?!\p{L})|上限|限额|预算/iu, 0.75],
  ["chat-logo look", /(?:^|[^\p{L}])videos?(?!\p{L})|视频/iu, 0],
  ["embed", /facebook|instagram|whatsapp|telegram|messenger/iu, 0],
  ["file", /(?:^|[^\p{L}])(?:scadenz[ae]|scad[eo]\p{L}*|scansi\p{L}*|scannerizz\p{L}*|expir\p{L}*|expiry|scan(?:s|ned)?)(?!\p{L})|过期|到期|扫描/iu, 0.5],
  ["figures", /(?:^|[^\p{L}])(?:anni\s+hanno|età|how\s+old|ages?)(?!\p{L})|年龄|多大/iu, 0],
  ["rename name", /(?:titolo|oggetto|nome)\s+(?:de|a)ll[ae]\s+(?:richiest|conversazion)|(?:request|conversation)['’]?s?\s+(?:title|name)|(?:title|name)\s+of\s+(?:the|a)\s+(?:request|conversation)|(?:请求|对话)的?(?:标题|名称)/iu, 0],
  ["style language", /深色|暗色|夜间模式|黑暗模式/u, 0.5],
  ["leaver", /(?:da(?:ll['’]|l\s+)|from\s+(?:the|an)\s+)(?:uffici|grupp|office|group|team)/iu, 0.1],
  ["erase", /da(?:l|i|gli)\s+test|from\s+(?:the|a)\s+test/iu, 0],
];

/** «Ok, grazie mille»: said, not asked. */
const THANKS = new Set("grazie ok okay okey bene perfetto ottimo capito chiaro fatto thanks thank great perfect got done right 谢谢 谢谢你 谢谢您 多谢 感谢 好 好的 明白 明白了 知道了 收到".split(" "));
const WITH_THANKS = new Set("mille molte tante infinite va tutto ho e very much many you a lot so all it i and".split(" "));
/** Nothing is asked: the answer before is not given again. */
export function onlyThanks(question: string): boolean {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return !/[?？]/.test(question) && words.length < 8 && words.some((w) => THANKS.has(w)) && words.every((w) => THANKS.has(w) || WITH_THANKS.has(w));
}
export const ANOTHER: Readonly<Record<string, string>> = {
  it: "Per un'altra domanda, scrivi qui sotto.",
  en: "For another question, write below.",
  zh: "如有其他问题，请在下方输入。",
};

const HELLO = "ciao|salve|buon\\s?giorno|buona\\s?sera|buon\\s?pomeriggio|come (?:va|stai|sta)|hi(?: there)?|hello(?: there)?|hey|good (?:morning|afternoon|evening)|how are you|你好|您好|大家好|早上好|上午好|下午好|晚上好|在吗";
const ASIDE = "scusa(?:mi|te)?|scusi|per (?:favore|piacere|cortesia)|please|sorry|ok(?:ay)?|allora|ma|e|so|and|boh|mah|请问|那|嗯";
/** Said by somebody who does not know where to begin: greetings, «I do not understand», «what do I do now». */
const LOST = [
  HELLO, "boh|mah",
  "(?:io )?(?:non|nn) (?:ci )?(?:capisco|ho capito|sto capendo|riesco)(?: più)?(?: niente| nulla| bene)?",
  "(?:io )?non so (?:più )?(?:(?:che )?cosa|che|come|dove) (?:devo |dovrei |posso )?(?:fare|chiedere|scrivere|andare|cliccare|premere|guardare)(?: adesso| ora)?",
  "(?:che )?(?:cosa|che) (?:devo|dovrei|si deve|bisogna|dobbiamo) fare(?: adesso| ora| prima| dopo)?|(?:che )?cosa (?:faccio|facciamo|si fa)(?: adesso| ora| prima| dopo)?",
  "(?:adesso|ora|poi)(?: che)?(?: cosa)?(?: faccio| devo fare| si fa)?",
  "(?:mi )?sono (?:un po )?(?:pers[oa]|bloccat[oa]|confus[oa])|(?:mi )?(?:puoi |può |potete )?aiut(?:o|ami|i|are|armi|ate)|(?:ho bisogno|avrei bisogno) (?:di|d) (?:aiuto|una mano)|mi serve (?:aiuto|una mano)|ho (?:una domanda|un problema|un dubbio)",
  "(?:i )?(?:do not|don t|dont) (?:understand|get it|get this|know what to do|know what to ask)(?: anything)?|what (?:do|should|must|can) i do(?: now| next| first)?|(?:what|now what|what now|what next)",
  "i ?(?:m| am) (?:lost|stuck|confused)|(?:can you |could you )?help(?: me)?|i need (?:some )?help|i have (?:a question|a problem)|i have no idea",
  "我?(?:完全|都|还是|有点)?(?:看不懂|不懂|不明白|不会用?|不会弄|没看懂|搞不懂)了?|(?:我)?(?:现在|接下来|下一步)?(?:该|应该|要|需要)?(?:做什么|做些什么|干什么|干嘛|怎么办|怎么做)|(?:现在|接下来|下一步|然后)(?:呢|是什么)?|(?:请)?(?:帮帮?我|帮帮忙|帮个?忙|帮一下|救命)|(?:我)?(?:需要帮助|有个?问题|想问一下)",
].join("|");
/** The same as the first thing said; after an answer it goes on from it. */
const HOW_ALL = "come (?:funziona|si usa)(?: tutto| il tutto)?|how does (?:it|it all|everything) work|how do i use it|怎么用|怎么弄|怎么使用|怎么操作|如何使用|怎么开始用";
const ALL_LOST = new RegExp(`^(?:(?:${HELLO}|${ASIDE}) ?)*(?:${LOST})(?: ?(?:${ASIDE}|${HELLO}|grazie|thanks|啊|呀|吗|呢))*$`, "u");
const ALL_HOW = new RegExp(`^(?:(?:${HELLO}|${ASIDE}) ?)*(?:${HOW_ALL})(?: ?(?:${ASIDE}|grazie|thanks|啊|呀|呢))*$`, "u");
/** Nothing is asked yet: said by itself, or as the first thing (`first`). */
export function nothingAsked(question: string, first: boolean): boolean {
  const said = plain(question);
  return said.length < 80 && (!said || ALL_LOST.test(said) || (first && ALL_HOW.test(said)));
}

/** A question about the help itself («cosa puoi fare?»). */
export const ABOUT_HELP: readonly RegExp[] = [
  /\bcosa\s+(?:sai|puoi)\s+(?:fare|dirmi|rispondere)\b/iu, /\bchi\s+sei\b/iu, /\bcome\s+(?:ti\s+uso|posso\s+usarti|funzioni)\b/iu, /\bcosa\s+(?:posso|si\s+può)\s+chiederti\b/iu, /\ba\s+cosa\s+servi\b/iu, /\bcome\s+(?:puoi|mi\s+puoi)\s+aiutar/iu,
  /\bwhat\s+(?:can|do)\s+you\s+(?:do|know|answer)\b/iu, /\bwho\s+are\s+you\b/iu, /\bhow\s+can\s+you\s+help\b/iu, /\bwhat\s+can\s+i\s+ask\b/iu,
  /你(?:能|可以|会)(?:做|干|回答|帮我做)(?:什么|啥)/u, /你会什么/u, /你是谁/u, /能问你?什么/u,
];

/** Words that point at what is on the screen («questa richiesta», "this one"): the question is about the page open. */
export const POINTS_HERE = /(?:^|[^\p{L}])(?:quest[aoei]?|qui|qua|this|these|here)(?=[^\p{L}]|$)|这(?:里|儿|边|是|一?页|个?(?:页面|界面|地方|东西))|此[处页]|本页/iu;

/** It asks how, what or why: with no subject, of the page open («come si fa?»); «ciao, come va?» asks nothing. */
export const ASKS = /(?:^|[^\p{L}])(?:come(?!\s+(?:va|stai|sta|state)(?!\p{L}))|(?:che\s+)?cos(?:['’]|a)|perché|perche|dove|how(?!\s+(?:are\s+(?:you|things)|is\s+it\s+going)(?!\p{L}))|what|why|where|help|aiuto)(?=[^\p{L}]|$)/iu;

/** A question about what something is or is for, not how to do it. */
export const WHAT_IS = /(?:^|[^\p{L}])(?:(?:che\s+)?cos(?:'|’|a\s+)è|cosa\s+(?:serv(?:e|ono)|indica(?:no)?)|(?:vuol|vogliono)\s+dire|significa(?:no)?|differenz[ae]|what(?:'s|’s|\s+is|\s+are)|meaning|means?|difference)(?=[^\p{L}]|$)|是什么|什么是|意思|区别/iu;

/** How a question begins that asks where a thing is, or how it works («dove sono…?», "take me to…"). */
export const WHERE_IS =
  /^\s*(?:dove\s+(?:sono|trovo|troviamo|si\s+trova(?:no)?|sta(?:nno)?)|dov['’]è|(?:come\s+(?:si\s+)?)?apr(?:o|e|i|ire|imi)|portami|vai|come\s+funziona(?:no)?|where(?:['’]s|\s+(?:is|are|do\s+(?:i|we)\s+find|can\s+(?:i|we)\s+find))|(?:how\s+do\s+i\s+)?(?:open|go\s+to)|take\s+me\s+to)(?=[^\p{L}])|(?:在哪里?|怎么打开|怎么用)\s*[？?]?\s*$/iu;

/** How the way to do a thing is asked, before the thing itself. */
export const HOW_TO =
  /^\s*(?:come\s+(?:faccio|facciamo|si\s+fa|fare|posso|possiamo)\s+(?:(?:a|per)\s+)?|(?:vorrei|vorremmo|voglio|vogliamo|devo|dobbiamo)\s+|how\s+(?:do|can|could|should)\s+(?:i|we)\s+|how\s+to\s+|(?:i|we)\s+(?:want|need)\s+to\s+)/iu;

const TO_SEE = "ved\\p{L}*|vist[oaie]|sap\\p{L}*|cap(?:ire|isco)|control\\p{L}*|verific\\p{L}*|legg\\p{L}*|guard\\p{L}*|trov\\p{L}*|scopr\\p{L}*|see|know|check|find|look|read|tell|understand|view|funzion\\p{L}*|mai|va|stai|sta|è|sono|does|is|are|where|here|there|were";
const WAY = [
  "come\\s+(?:mai\\s+)?(?:(?:faccio|facciamo|si\\s+fa|fare|posso|possiamo|potrei|si\\s+può|devo)\\s+)?(?:(?:a|ad|per)\\s+)?(?:(?:si|li|lo|la|le|ci|mi)\\s+)?",
  "(?:vorrei|vorremmo|voglio|vogliamo|devo|dobbiamo|dovrei|posso|possiamo|potrei|si\\s+può|si\\s+possono|bisogna|dove|mi\\s+serve|bisogno\\s+di)\\s+(?:(?:si|li|lo|la|le|ci|mi)\\s+)?",
  "how\\s+(?:(?:do|can|could|should)\\s+(?:i|we)\\s+|to\\s+)|(?:i|we)\\s+(?:(?:want|need|have|would\\s+like)\\s+to|must|can|could)\\s+|can\\s+(?:i|we)\\s+|i['’]d\\s+like\\s+to\\s+|where\\s+(?:do|can)\\s+(?:i|we)\\s+",
].join("|");
/** How to do a thing is asked, not how it is now («vorrei cambiare i colori», not «vorrei vedere i colori»). */
const ASKS_HOW = new RegExp(
  `(?:^|[^\\p{L}])(?:${WAY})(?!(?:${TO_SEE})(?!\\p{L}))\\p{L}|^\\s*(?!(?:${TO_SEE})(?!\\p{L}))(?:\\p{L}{2,}(?:are|ere|ire|arre|orre|urre)(?:l[oaie]|ne|ci|gli)?|change|add|create|delete|remove|set|put|connect|upload|invite|edit|turn|disable|make|move|aggiungi|cambia|togli|crea|metti|elimina|cancella|imposta|modifica|disattiva)\\s|怎么(?!看|查|知道)|如何(?!看|查|知道)|怎样|(?:想|要|需要)(?!看|查|知道|问)`,
  "iu",
);
export const asksHow = (question: string): boolean => ASKS_HOW.test(question);

/** What is asked of a thing on the screen by its name, before the name or after it («what is … for», «a cosa serve …»). */
export const NAMED_THING =
  /^\s*(?:(?:dove|come)\s+(?:si\s+)?(?:sono|trov\p{L}+|sta(?:nno)?|ved\p{L}+|us\p{L}+|funziona(?:no)?|cambi\p{L}+|modific\p{L}+|impost\p{L}+|attiv\p{L}+|premo|clicco)|dov['’]\s?è|(?:a\s+)?(?:che\s+)?(?:cosa|che)\s+serv(?:e|ono)|(?:che\s+)?cos['’]\s?è|(?:che\s+)?(?:cosa|che)\s+(?:è|sono|fa(?:nno)?|indica(?:no)?|significa(?:no)?|vuol\s+dire|vogliono\s+dire)|where(?:['’]s|\s+(?:is|are|do\s+(?:i|we)\s+find|can\s+(?:i|we)\s+find))|what(?:['’]s|\s+(?:is|are|does|do))|how\s+(?:do|can)\s+(?:i|we)\s+(?:use|change|set|open|find)|how\s+does)(?=[^\p{L}])|(?:\s+(?:a\s+(?:che\s+)?cosa\s+serve|(?:che\s+)?cos['’]\s?è|(?:che\s+)?cosa\s+(?:significa|vuol\s+dire|fa)|for|mean|do|work))?(?:\s+(?:qui|in\s+questa\s+pagina|here|on\s+this\s+page))?\s*[?？.!]*\s*$/giu;

/** To do something with it is asked, not what it is or where. */
export const TO_DO = /^(?:come\s+(?!funziona)|how\s+(?!does))/iu;

/** What kind of thing it is, said beside its name («the History button»). */
export const THING =
  /^(?:il|lo|la|l['’]|i|gli|le|the)?\s*(?:pulsant[ei]|bottone|tasto|camp[oi]|voc[ei]|sched[ae]|sezion[ei]|finestra|casell[ae]|colonn[ae]|opzion[ei]|parte|riga|menu|menù|impostazione|funzione|scritta|button|field|tab|section|window|box|column|option|setting|entry)\s+(?:de(?:l|lla|llo|i|gli|lle)\s+|dell['’]\s*)?|\s+(?:button|field|tab|section|window|box|column|option|setting|entry|menu)\s*[?？.!]*\s*$/iu;

/** How a question that goes on from the one before begins («e per il telefono?», "and on the phone?"). */
export const GOES_ON = /^\s*(?:(?:e|ed|ma|poi|oppure|invece|and|but|or|then|what\s+about|how\s+about)(?=[\s,])|那|还有|如果)/iu;

/** The help's own part of the guide: what it can do. */
export const HELP_PART: Readonly<Record<GuideLanguage, string>> = { it: "it/per-iniziare#che-cosa-può-fare-laiuto", en: "en/getting-started#what-help-can-do" };

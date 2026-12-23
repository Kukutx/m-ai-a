/**
 * The questions the console's help offers before anything is asked: a few for the page open, in the console's languages,
 * each with the part of the guide that answers it (given first when the question is asked, whatever the search finds).
 * One list for both consoles (GET /v1/admin/help/starters); test/consoleHelpStarters.test.ts holds it against the guide.
 */
import type { Permission } from "@m-ai-a/protocol";
import type { GuideLanguage } from "./guide.js";
import { helpPage, refs, type Asker } from "./pages.js";

export interface Starter {
  page: string;
  /** Offered only to who can do it. */
  need: Permission | null;
  text: Record<string, string>;
  part: Record<GuideLanguage, string>;
}

type Row = [page: string, need: Permission | null, it: string, en: string, zh: string, partIt: string, partEn: string];

const REPLY: Permission = "conversations:reply";
const SET: Permission = "config:write";
const WRITE: Permission = "knowledge:write";

const ROWS: readonly Row[] = [
  ["overview", SET, "Da dove comincio?", "Where do I start?", "我该从哪里开始？", "I#primi-passi-dopo-linstallazione", "i#first-steps-after-installation"],
  ["overview", null, "Che cosa mostrano questi numeri?", "What do these numbers show?", "这些数字是什么意思？", "A#panoramica", "a#overview"],
  ["overview", null, "Qual è la differenza tra assistente e widget?", "What is the difference between an assistant and a widget?", "助手和聊天组件有什么区别？", "I#le-cose-principali-e-come-stanno-insieme", "i#the-main-things-and-how-they-fit-together"],
  ["inbox", REPLY, "Come rispondo a una richiesta?", "How do I answer a request?", "怎么回复一条请求？", "O#4-rispondi", "o#4-reply"],
  ["inbox", REPLY, "Come ricevo un avviso quando arriva una richiesta?", "How do I get an alert when a request arrives?", "有新请求时怎么收到通知？", "O#prima-di-cominciare", "o#before-you-start"],
  ["inbox", REPLY, "Come passo una richiesta a un altro ufficio?", "How do I pass a request to another office?", "怎么把请求转给另一个部门？", "O#uffici-a-chi-va-la-richiesta-e-come-passarla", "o#groups-where-a-request-goes-and-how-to-pass-it-on"],
  ["inbox", null, "Perché non posso rispondere?", "Why can't I reply?", "为什么我不能回复？", "O#domande-frequenti", "o#common-questions"],
  ["replies", REPLY, "Come aggiungo una risposta rapida?", "How do I add a quick reply?", "怎么添加快捷回复？", "O#risposte-rapide", "o#quick-replies"],
  ["hours", SET, "Come indico un giorno di chiusura?", "How do I set a day we are closed?", "怎么设置休息日？", "A#orari-degli-operatori", "a#operator-hours"],
  ["hours", SET, "Come ricevo un'e-mail quando qualcuno aspetta?", "How do I get an e-mail when someone is waiting?", "有人等待时怎么收到邮件？", "A#e-mail-allufficio", "a#e-mail-to-the-office"],
  ["teams", SET, "Come creo un ufficio?", "How do I create an office?", "怎么创建部门？", "A#uffici-e-gruppi", "a#offices-and-groups"],
  ["teams", REPLY, "Come passo una richiesta a un altro ufficio?", "How do I pass a request to another office?", "怎么把请求转给另一个部门？", "O#uffici-a-chi-va-la-richiesta-e-come-passarla", "o#groups-where-a-request-goes-and-how-to-pass-it-on"],
  ["conversations", null, "Come leggo una conversazione?", "How do I read a conversation?", "怎么查看一段对话？", "A#leggere-una-conversazione", "a#read-a-conversation"],
  ["conversations", WRITE, "Come correggo una risposta sbagliata?", "How do I correct a wrong answer?", "怎么纠正错误的回答？", "A#correggere-una-risposta", "a#correct-an-answer"],
  ["conversations", "conversations:export", "Come scarico le conversazioni?", "How do I download the conversations?", "怎么下载对话？", "A#esportare", "a#export"],
  ["insights", null, "Che cosa mostrano questi numeri?", "What do these numbers show?", "这些数字是什么意思？", "A#analisi", "a#insights"],
  ["insights", WRITE, "Come correggo una risposta sbagliata?", "How do I correct a wrong answer?", "怎么纠正错误的回答？", "T#risposte-sbagliate-o-superate", "t#wrong-or-outdated-answers"],
  ["assistants", SET, "Come creo un assistente?", "How do I create an assistant?", "怎么创建助手？", "A#creare-un-assistente", "a#create-an-assistant"],
  ["assistants", SET, "Come provo una modifica prima di salvarla?", "How do I try a change before saving it?", "保存前怎么试用修改？", "A#provare-una-modifica-prima-di-salvarla", "a#try-a-change-before-saving"],
  ["assistants", null, "Qual è la differenza tra assistente e widget?", "What is the difference between an assistant and a widget?", "助手和聊天组件有什么区别？", "I#le-cose-principali-e-come-stanno-insieme", "i#the-main-things-and-how-they-fit-together"],
  ["models", SET, "Come collego un modello?", "How do I connect a model?", "怎么连接模型？", "A#collegare-un-modello-con-una-chiave-api", "a#connect-a-model-with-an-api-key"],
  ["models", null, "Che cosa succede se un modello non risponde?", "What happens when a model does not answer?", "模型不响应时会怎样？", "A#il-subentro-automatico", "a#automatic-fallback"],
  ["knowledge", WRITE, "Come aggiungo un sito web?", "How do I add a website?", "怎么添加网站？", "A#aggiungere-un-sito-web", "a#add-a-website"],
  ["knowledge", WRITE, "Come carico un file?", "How do I upload a file?", "怎么上传文件？", "A#caricare-file", "a#upload-files"],
  ["knowledge", null, "Perché l'assistente dà ancora informazioni vecchie?", "Why does the assistant still give old information?", "为什么助手仍在使用旧信息？", "T#una-fonte-non-si-aggiorna-o-mancano-delle-pagine", "t#a-source-is-not-updating-or-misses-pages"],
  ["evals", SET, "Come provo se l'assistente risponde bene?", "How do I test whether the assistant answers well?", "怎么测试助手回答得好不好？", "A#creare-una-serie-di-test-e-aggiungere-le-domande", "a#create-a-test-set-and-add-questions"],
  ["evals", null, "Come leggo i risultati?", "How do I read the results?", "怎么看测试结果？", "A#eseguire-e-leggere-i-risultati", "a#run-and-read-the-results"],
  ["widgets", SET, "Come cambio i colori della chat?", "How do I change the chat's colors?", "怎么修改聊天窗口的颜色？", "A#aspetto-e-schermata-iniziale", "a#look-and-start-screen"],
  ["widgets", SET, "Come metto la chat sul sito?", "How do I put the chat on the website?", "怎么把聊天放到网站上？", "A#ottenere-il-codice-e-provare", "a#get-the-code-try-it"],
  ["widgets", null, "Perché la chat non si vede sul sito?", "Why does the chat not show on the website?", "为什么网站上看不到聊天？", "T#la-chat-non-compare", "t#the-chat-does-not-appear"],
  ["channels", SET, "Come collego WhatsApp o Telegram?", "How do I connect WhatsApp or Telegram?", "怎么连接 WhatsApp 或 Telegram？", "A#creare-un-canale", "a#create-a-channel"],
  ["channels", SET, "Come provo un canale prima di accenderlo?", "How do I try a channel before switching it on?", "启用渠道前怎么试用？", "A#provare-con-il-simulatore", "a#try-it-with-the-simulator"],
  ["team", null, "Come aggiungo un collega?", "How do I add a colleague?", "怎么添加同事？", "A#invitare-una-persona", "a#invite-someone"],
  ["team", null, "Che cosa può fare ogni ruolo?", "What can each role do?", "每个角色能做什么？", "I#ruoli", "i#roles"],
  ["team", null, "Un collega non riesce ad accedere: che cosa faccio?", "A colleague cannot sign in: what do I do?", "同事无法登录怎么办？", "A#se-qualcuno-non-riesce-ad-accedere", "a#if-someone-cannot-sign-in"],
  ["audit", null, "Come vedo chi ha fatto una modifica?", "How do I see who made a change?", "怎么查看是谁做的修改？", "A#registro-delle-attività", "a#audit-log"],
  ["settings", null, "Come cambio il logo della console?", "How do I change the console's logo?", "怎么更换控制台的标志？", "A#aspetto-della-console", "a#console-look"],
  ["settings", null, "Per quanto tempo si conservano le conversazioni?", "How long are conversations kept?", "对话会保存多久？", "A#dati-e-utilizzo", "a#data-and-usage"],
  ["settings", null, "Come cancello i dati di una persona?", "How do I erase a person's data?", "怎么删除某个人的数据？", "A#cancellare-i-dati-di-un-visitatore", "a#erase-a-visitors-data"],
  ["account", null, "Come cambio la password?", "How do I change my password?", "怎么修改密码？", "A#password", "a#passwords"],
  ["account", REPLY, "Come ricevo un avviso quando arriva una richiesta?", "How do I get an alert when a request arrives?", "有新请求时怎么收到通知？", "O#prima-di-cominciare", "o#before-you-start"],
  // On every page, when there is room: what the page is for (its own part), and what the help can do.
  ["*", null, "A che cosa serve questa pagina?", "What is this page for?", "这个页面有什么用？", "", ""],
  ["*", null, "Che cosa posso chiederti?", "What can I ask you?", "我可以问你什么？", "I#che-cosa-può-fare-laiuto", "i#what-help-can-do"],
];

export const STARTERS: readonly Starter[] = ROWS.map(([page, need, it, en, zh, partIt, partEn]) => ({
  page, need, text: { it, en, zh }, part: { it: refs(partIt)[0] ?? "", en: refs(partEn)[0] ?? "" },
}));

/** How many are offered. */
const OFFERED = 3;

/** The questions to offer on a page to this person, in the console's language (English when the list has not it). */
export function startersFor(page: string | null | undefined, lang: string, who: Asker): string[] {
  const language = lang.toLowerCase().split(/[-_]/)[0]!;
  const known = helpPage(page);
  const list = STARTERS.filter((s) => (s.page === "*" ? s.part.it || known : s.page === known?.id) && (!s.need || who.can(s.need)));
  return list.slice(0, OFFERED).map((s) => s.text[language] ?? s.text.en!);
}

const plain = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The part (`<language>/<file>#<anchor>`) that answers one of the questions offered on this page; null for any other question. */
export function starterPart(question: string, page: string | null | undefined, language: GuideLanguage): string | null {
  const asked = plain(question);
  const s = STARTERS.find((x) => (x.page === page || x.page === "*") && Object.values(x.text).some((t) => plain(t) === asked));
  if (!s) return null;
  const part = s.part[language] || helpPage(page)?.guide[language][0];
  return part ? `${language}/${part}` : null;
}

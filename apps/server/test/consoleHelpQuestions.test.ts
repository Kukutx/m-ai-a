/**
 * Everyday questions about the console, as people type them, with the page open, their role and the parts of the shipped
 * guide that answer them: the search must find them without a model. Three lists: ours, those a language model made up
 * page by page, and one kept aside, labelled before the search was written and first measured when it was finished: then
 * 19 of 34 first and 21 within three (5 and 8 of 33 for the search before 1.0.59). Its misses were read only after that.
 * A question that finds nothing useful: add it here with its part, then what it lacks to src/help/words.ts or the guide.
 */
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Role } from "@m-ai-a/protocol";
import { loadGuide, resolveGuideDir, searchGuide } from "../src/help/guide.js";
import type { Asker } from "../src/help/pages.js";

type Row = readonly [question: string, page: string, role: Role, parts: string, lang?: "en" | "zh"];

/** The guides, short: a part is `O#4-rispondi`. Any of a question's parts answers it. */
const GUIDES: Record<string, string> = {
  O: "it/guida-operatori",
  A: "it/guida-amministratori",
  P: "it/per-iniziare",
  T: "it/problemi-e-soluzioni",
  D: "it/privacy-e-dati",
  W: "it/integrazione-sito",
  o: "en/operator-guide",
  a: "en/admin-guide",
  g: "en/getting-started",
  t: "en/troubleshooting",
  w: "en/website-integration",
  d: "en/privacy-and-data",
};

/** What a colleague asks on the page in front of them. */
const OURS: readonly Row[] = [
  ["Come rispondo a questa richiesta?", "inbox", "agent", "O#4-rispondi"],
  ["come si risponde", "inbox", "agent", "O#4-rispondi"],
  ["come chiudo questa conversazione", "inbox", "agent", "O#5-concludi"],
  ["non ricevo le notifiche", "inbox", "agent", "T#non-mi-arrivano-le-notifiche"],
  ["Non mi arrivano le notifiche", "inbox", "agent", "T#non-mi-arrivano-le-notifiche"],
  ["le notifiche si fermano quando chiudo Chrome", "account", "agent", "T#non-mi-arrivano-le-notifiche"],
  ["voglio essere avvisato quando qualcuno scrive", "inbox", "agent", "O#prima-di-cominciare"],
  ["non vedo il pulsante per rispondere", "inbox", "editor", "O#domande-frequenti T#richieste-alloperatore"],
  ["come passo la richiesta a un collega", "inbox", "agent", "O#uffici-a-chi-va-la-richiesta-e-come-passarla"],
  ["risposte già pronte", "inbox", "agent", "O#risposte-rapide"],
  ["che nome vede il cittadino", "inbox", "agent", "O#2-controlla-il-tuo-nome"],
  ["mi devo allontanare, come mi metto assente", "inbox", "agent", "O#prima-di-cominciare"],
  ["l'intelligenza artificiale può scrivere la risposta per me?", "inbox", "agent", "O#la-bozza-con-lia"],
  ["dove sono finite le richieste chiuse", "inbox", "agent", "O#la-pagina-richieste-alloperatore O#5-concludi"],
  ["cosa puoi fare?", "inbox", "agent", "P#che-cosa-può-fare-laiuto A#aiuto-e-novità"],
  ["a cosa serve questa pagina?", "inbox", "agent", "O#la-pagina-richieste-alloperatore O#come-funziona-in-un-minuto"],
  ["a cosa serve questa pagina", "knowledge", "admin", "A#base-di-conoscenza"],
  ["come funziona?", "assistants", "admin", "A#assistenti A#creare-un-assistente"],
  ["Come cambio il colore del widget?", "widgets", "admin", "A#aspetto-e-schermata-iniziale"],
  ["Come cambio il colore?", "widgets", "admin", "A#aspetto-e-schermata-iniziale"],
  ["Come cambio il colore?", "settings", "admin", "A#aspetto-della-console"],
  ["Come metto la chat sul sito?", "widgets", "admin", "A#ottenere-il-codice-e-provare W#1-inserire-il-codice"],
  ["la chat non si vede sul sito", "widgets", "admin", "T#la-chat-non-compare"],
  ["come spengo la chat per qualche giorno", "widgets", "admin", "A#sospendere-la-chat"],
  ["cambiare la scritta di benvenuto", "widgets", "admin", "A#aspetto-e-schermata-iniziale A#creare-un-assistente"],
  ["Come faccio a cambiare il logo?", "settings", "admin", "A#aspetto-della-console"],
  ["Come aggiungo un collega?", "overview", "admin", "A#invitare-una-persona"],
  ["un collega non riesce a entrare", "team", "admin", "A#se-qualcuno-non-riesce-ad-accedere"],
  ["un collega se ne è andato, come tolgo l'accesso", "team", "admin", "A#gestire-le-persone"],
  ["che differenza c'è tra i ruoli", "team", "admin", "P#ruoli"],
  ["ho dimenticato la password", "account", "agent", "A#password A#se-qualcuno-non-riesce-ad-accedere"],
  ["come cambio la mia password", "account", "agent", "A#password A#il-mio-account"],
  ["dove vedo le statistiche?", "overview", "admin", "A#analisi"],
  ["quanto spendo al mese", "insights", "admin", "A#panoramica A#dati-e-utilizzo A#stato-e-previsioni A#analisi"],
  ["l'assistente risponde sbagliato, come lo correggo?", "conversations", "editor", "A#correggere-una-risposta A#risposte-verificate T#risposte-sbagliate-o-superate"],
  ["scaricare le conversazioni in excel", "conversations", "analyst", "A#esportare"],
  ["cancellare i dati di una persona che lo ha chiesto", "conversations", "admin", "A#cancellare-i-dati-di-un-visitatore D#richieste-degli-interessati"],
  ["Come aggiungo un sito web?", "knowledge", "editor", "A#aggiungere-un-sito-web"],
  ["carico un pdf", "knowledge", "editor", "A#caricare-file"],
  ["il sito è cambiato ma l'assistente dice ancora le cose vecchie", "knowledge", "editor", "T#una-fonte-non-si-aggiorna-o-mancano-delle-pagine T#risposte-sbagliate-o-superate"],
  ["orari", "inbox", "admin", "A#orari-degli-operatori"],
  ["siamo chiusi per ferie ad agosto dove lo scrivo", "hours", "admin", "A#orari-degli-operatori"],
  ["creare un ufficio", "teams", "admin", "A#uffici-e-gruppi"],
  ["Come collego WhatsApp?", "channels", "admin", "A#creare-un-canale"],
  ["che differenza c'è tra assistente e widget", "assistants", "admin", "P#le-cose-principali-e-come-stanno-insieme P#le-parti-del-sistema-in-parole-semplici"],
  ["come collego chatgpt", "models", "admin", "A#collegare-un-modello-con-una-chiave-api"],
  ["le risposte sono troppo lente", "models", "admin", "T#risposte-lente"],
  ["come faccio a provare se l'assistente risponde bene", "evals", "admin", "A#creare-una-serie-di-test-e-aggiungere-le-domande A#test-di-qualità"],
  ["da dove comincio", "overview", "admin", "P#primi-passi-dopo-linstallazione"],
  ["mettere la console in inglese", "overview", "agent", "P#accesso-alla-console"],
  ["chi ha modificato l'assistente ieri?", "audit", "admin", "A#registro-delle-attività A#annullare-una-modifica"],
  ["tornare alla versione di prima dell'assistente", "assistants", "admin", "A#annullare-una-modifica"],
  ["how do i reply to this", "inbox", "agent", "o#4-reply", "en"],
  ["i dont get any notifications", "inbox", "agent", "t#i-get-no-notifications", "en"],
  ["change the chat color", "widgets", "admin", "a#look-and-start-screen", "en"],
  ["add a coworker", "team", "admin", "a#invite-someone", "en"],
  ["what's the difference between assistant and widget", "assistants", "admin", "g#the-main-things-and-how-they-fit-together g#the-pieces-in-plain-words", "en"],
  ["what can you do?", "overview", "agent", "g#what-help-can-do a#help-and-whats-new", "en"],
  ["upload a file", "knowledge", "editor", "a#upload-files", "en"],
  ["where are the stats", "overview", "analyst", "a#insights", "en"],
  ["the bot gives wrong answers", "conversations", "editor", "t#wrong-or-outdated-answers a#correct-an-answer a#verified-answers", "en"],
  ["turn off the chat for a while", "widgets", "admin", "a#pause-the-chat", "en"],
  ["怎么回复这个请求？", "inbox", "agent", "o#4-reply", "zh"],
  ["怎么改聊天窗口的颜色", "widgets", "admin", "a#look-and-start-screen", "zh"],
  ["如何添加同事", "team", "admin", "a#invite-someone", "zh"],
  ["收不到通知", "inbox", "agent", "t#i-get-no-notifications", "zh"],
  ["怎么上传文件", "knowledge", "editor", "a#upload-files", "zh"],
];

/** Written by a small language model for each page, knowing nothing of the guide. */
const MADE_UP: readonly Row[] = [
  ["Come faccio a cercare tutte le richieste dello stesso tipo?", "inbox", "agent", "O#la-pagina-richieste-alloperatore"],
  ["Non trovo come attivare il widget di chat sul sito.", "widgets", "admin", "A#ottenere-il-codice-e-provare W#1-inserire-il-codice A#creare-un-widget T#la-chat-non-compare"],
  ["Come si fa a cambiare l'aspetto del box di chat?", "widgets", "admin", "A#aspetto-e-schermata-iniziale"],
  ["Chi mi dice se sta funzionando bene per tutti gli utenti?", "widgets", "admin", "A#verifica-prima-della-pubblicazione A#panoramica A#stato-e-previsioni"],
  ["Come si aggiunge una nuova voce alla base?", "knowledge", "editor", "A#risposte-verificate A#base-di-conoscenza A#aggiungere-un-sito-web A#caricare-file"],
  ["Perché mi dice che non può accedere a quel documento?", "knowledge", "editor", "T#una-fonte-non-si-aggiorna-o-mancano-delle-pagine A#controllare-che-cosa-è-stato-letto A#chi-può-leggerla"],
  ["Come devo fare per cercare un argomento specifico?", "knowledge", "editor", "A#base-di-conoscenza"],
  ["Come posso cambiare l'email o lo stato di un utente?", "team", "admin", "A#gestire-le-persone"],
  ["Serve il permesso amministratore per fare queste modifiche?", "team", "admin", "P#ruoli A#utenti-e-accesso A#prima-di-cominciare"],
  ["Dove si salvano i log delle conversazioni passate?", "team", "admin", "A#conversazioni A#leggere-una-conversazione"],
  ["Come faccio a cambiare l'avatar o il nome?", "assistants", "admin", "A#aspetto-e-schermata-iniziale A#creare-un-assistente"],
  ["Come si cambia la risposta di benvenuto?", "settings", "admin", "A#aspetto-e-schermata-iniziale A#creare-un-assistente"],
  ["Dove trovo il modo di cambiare le ore di apertura?", "settings", "admin", "A#orari-degli-operatori"],
  ["Dove si trova l'opzione per esportare i dati completi?", "insights", "analyst", "A#analisi A#esportare A#panoramica"],
  ["Chi mi spiega come confrontare questi due periodi qui?", "insights", "analyst", "A#analisi A#panoramica"],
  ["Come posso riprendere un dialogo lasciato ieri pomeriggio?", "conversations", "editor", "A#conversazioni A#leggere-una-conversazione O#la-pagina-richieste-alloperatore"],
  ["Per favore, mi spieghi come funziona la notifica.", "channels", "admin", "O#prima-di-cominciare A#richieste-alloperatore T#non-mi-arrivano-le-notifiche"],
  ["Come si carica il PDF qui?", "models", "admin", "A#caricare-file"],
  ["Mi dice che devo accedere ma non so come fare", "account", "agent", "P#accesso-alla-console A#se-qualcuno-non-riesce-ad-accedere A#il-mio-account T#console"],
  ["Come si carica il PDF qui?", "overview", "admin", "A#caricare-file"],
  ["Come si fa a creare un nuovo gruppo?", "teams", "admin", "A#uffici-e-gruppi"],
  ["Cosa significa questa sezione \"Permessi\"?", "teams", "admin", "P#ruoli A#uffici-e-gruppi"],
  ["Devo cambiare il nome del gruppo qui da qualche parte?", "teams", "admin", "A#uffici-e-gruppi"],
  ["Dove trovo la lista dei membri attivi ora?", "teams", "admin", "A#uffici-e-gruppi A#utenti-e-accesso"],
  ["Potrei cambiare il colore del testo, per favore?", "evals", "admin", "A#aspetto-e-schermata-iniziale A#aspetto-della-console"],
  ["Chi è che ha modificato questa pagina stamattina?", "audit", "admin", "A#registro-delle-attività A#annullare-una-modifica"],
  ["How do I transfer this conversation?", "inbox", "agent", "o#groups-where-a-request-goes-and-how-to-pass-it-on", "en"],
  ["What is the meaning of 'pending' status here?", "inbox", "agent", "o#the-inbox-screen o#how-it-works-in-one-minute", "en"],
  ["How do I change the color of this widget?", "widgets", "admin", "a#look-and-start-screen", "en"],
  ["What does 'API key' even mean here?", "widgets", "admin", "a#api-keys a#connect-a-model-with-an-api-key", "en"],
  ["I need to make this chat section bigger please.", "widgets", "admin", "a#look-and-start-screen", "en"],
  ["Is there a setting for daily usage limits?", "widgets", "admin", "a#data-and-usage a#features", "en"],
  ["This whole section keeps showing an error message.", "knowledge", "editor", "t#a-source-is-not-updating-or-misses-pages a#check-what-was-read", "en"],
  ["Are these stats supposed to update automatically?", "knowledge", "editor", "a#add-a-website a#knowledge t#a-source-is-not-updating-or-misses-pages", "en"],
  ["帮我把这个信息转发给相关部门吗？", "inbox", "agent", "o#groups-where-a-request-goes-and-how-to-pass-it-on", "zh"],
  ["怎么让系统给我找到今天的工单啊？", "inbox", "agent", "o#the-inbox-screen", "zh"],
  ["这个按钮是用来干什么的，我不太懂。", "inbox", "agent", "o#the-inbox-screen o#how-it-works-in-one-minute", "zh"],
  ["我想把聊天记录导出成PDF格式可以吗？", "inbox", "agent", "a#export", "zh"],
];

/** Written the same way, labelled before the search was written, looked at only once it was finished. */
const KEPT_ASIDE: readonly Row[] = [
  ["Come si apre la chat?", "inbox", "agent", "O#1-apri-una-richiesta O#3-prendi-in-carico"],
  ["Cosa devo fare ora?", "inbox", "agent", "O#come-funziona-in-un-minuto O#1-apri-una-richiesta O#la-pagina-richieste-alloperatore"],
  ["Come faccio a far apparire la chat sul sito?", "widgets", "admin", "A#ottenere-il-codice-e-provare W#1-inserire-il-codice T#la-chat-non-compare"],
  ["Dov'è che si mette il codice per farlo vedere?", "widgets", "admin", "A#ottenere-il-codice-e-provare W#1-inserire-il-codice"],
  ["Posso cambiare i colori di fondo?", "widgets", "admin", "A#aspetto-e-schermata-iniziale"],
  ["Cosa devo fare se non funziona niente?", "widgets", "admin", "T#la-chat-non-compare T#quando-rivolgersi-allassistenza-tecnica"],
  ["Se non è scritto nella base lo sa comunque?", "knowledge", "editor", "P#che-cosè A#creare-un-assistente A#base-di-conoscenza T#lassistente-dice-di-non-aver-trovato-nulla-o-di-non-sapere"],
  ["Perché mi dà errore, non va?", "knowledge", "editor", "T#una-fonte-non-si-aggiorna-o-mancano-delle-pagine A#controllare-che-cosa-è-stato-letto"],
  ["Cos'è se mi dimentico la password?", "team", "admin", "A#password A#se-qualcuno-non-riesce-ad-accedere"],
  ["Come faccio a entrare di nuovo qui?", "team", "admin", "P#accesso-alla-console A#se-qualcuno-non-riesce-ad-accedere"],
  ["Come lo faccio a far funzionare?", "assistants", "admin", "A#assistenti A#creare-un-assistente"],
  ["Dove posso cambiare le informazioni che dà?", "assistants", "admin", "A#creare-un-assistente A#base-di-conoscenza A#risposte-verificate A#correggere-una-risposta T#risposte-sbagliate-o-superate"],
  ["Lo rendo meno noioso, per favore?", "assistants", "admin", "A#creare-un-assistente A#assistenti"],
  ["Dove metto la password nuova?", "settings", "admin", "A#password A#il-mio-account"],
  ["Che vuol dire \"API key\"?", "settings", "admin", "A#chiavi-api"],
  ["Cosa faccio qui?", "insights", "viewer", "A#analisi"],
  ["Mi aiuta con i dati?", "insights", "viewer", "A#analisi"],
  ["Ma come si chiude la chat vecchia?", "conversations", "agent", "O#5-concludi"],
  ["Che vuol dire modello di ia?", "models", "admin", "A#modelli-di-ia P#le-parti-del-sistema-in-parole-semplici P#parole-da-conoscere"],
  ["Devo fare cosa per partire?", "models", "admin", "A#modelli-di-ia A#collegare-un-modello-con-una-chiave-api P#primi-passi-dopo-linstallazione"],
  ["Ma queste impostazioni a cosa servono?", "models", "admin", "A#modelli-di-ia"],
  ["Password non mi entra", "account", "agent", "A#password A#se-qualcuno-non-riesce-ad-accedere T#console"],
  ["Why is my reply not showing up", "inbox", "agent", "o#4-reply o#what-the-visitor-sees t#inbox-and-operators", "en"],
  ["Where do i put the right text to send", "inbox", "agent", "o#4-reply o#quick-replies", "en"],
  ["What should i say when they get mad", "inbox", "agent", "o#good-practice-and-tone", "en"],
  ["Can you tell me how it works?", "widgets", "admin", "a#widgets a#create-a-widget", "en"],
  ["how do i get more pages", "knowledge", "editor", "a#add-a-website a#sitemaps-llmstxt-and-large-sites t#a-source-is-not-updating-or-misses-pages", "en"],
  ["are these articles always current", "knowledge", "editor", "a#add-a-website a#knowledge t#a-source-is-not-updating-or-misses-pages t#wrong-or-outdated-answers", "en"],
  ["这是干什么的地方？", "inbox", "agent", "o#how-it-works-in-one-minute o#the-inbox-screen", "zh"],
  ["怎么发消息啊？", "inbox", "agent", "o#4-reply", "zh"],
  ["没看到‘发送’的按钮。", "inbox", "agent", "o#common-questions t#inbox-and-operators o#4-reply", "zh"],
  ["这个“知识库”啥意思啊？", "knowledge", "editor", "a#knowledge g#the-pieces-in-plain-words g#words-you-will-meet", "zh"],
  ["这里面能不能修改点什么？", "knowledge", "editor", "a#knowledge a#verified-answers a#add-a-website", "zh"],
  ["perché non compare più l'avviso quando arriva una richiesta?", "inbox", "agent", "T#non-mi-arrivano-le-notifiche"],
];

const guide = loadGuide(resolveGuideDir(undefined));
const ids = new Set([...guide.sections.it, ...guide.sections.en].map((s) => s.id));
const who = (role: Role): Asker => ({ can: (p) => ROLE_PERMISSIONS[role].includes(p) });
const partsOf = (row: Row) => row[3].split(" ").map((p) => p.replace(/^[^#]+/, (k) => GUIDES[k]!));
/** Where the search puts the first of a question's parts: 1 is best; 0 is not among those given. */
const place = (row: Row): number => {
  const [question, page, role, , lang = "it"] = row;
  const wanted = partsOf(row);
  return searchGuide(guide, question, lang, { page, limit: 5, who: who(role) }).findIndex((h) => wanted.includes(h.section.id)) + 1;
};
const count = (rows: readonly Row[], within: number) => rows.filter((r) => place(r) > 0 && place(r) <= within).length;

describe("everyday questions about the console", () => {
  it("name parts that the guide has", () => {
    for (const row of [...OURS, ...MADE_UP, ...KEPT_ASIDE]) for (const part of partsOf(row)) expect(ids, row[0]).toContain(part);
  });

  it("find the part that answers them among the first three, nearly always first", () => {
    const beyond = OURS.filter((r) => !(place(r) >= 1 && place(r) <= 3)).map((r) => `${r[0]} (${r[1]}): ${place(r)}`);
    expect(beyond).toEqual([]);
    expect(count(OURS, 1)).toBeGreaterThanOrEqual(57);
  });

  it("asked in words the guide does not use, still find it most of the time", () => {
    expect(count(MADE_UP, 1)).toBeGreaterThanOrEqual(25);
    expect(count(MADE_UP, 3)).toBeGreaterThanOrEqual(32);
    expect(count(KEPT_ASIDE, 1)).toBeGreaterThanOrEqual(23);
    expect(count(KEPT_ASIDE, 3)).toBeGreaterThanOrEqual(28);
  });
});

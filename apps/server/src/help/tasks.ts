/**
 * The guide's «How to» as the help knows it: each entry with the console page it is about and the permission it needs,
 * so who may not do it is told who does, and is not given its steps. test/consoleHelpPages.test.ts holds the list against
 * the guide (docs/guide/it/come-si-fa.md, docs/guide/en/how-to.md): an entry there needs a row here.
 */
import type { Permission } from "@m-ai-a/protocol";
import type { GuideLanguage } from "./guide.js";
import { refs } from "./refs.js";

/** The guides' files. */
export const HOW_TO: Readonly<Record<GuideLanguage, string>> = { it: "come-si-fa", en: "how-to" };

export interface Task {
  key: string;
  /** The console page it is done on, by its id. */
  page: string;
  /** Null: everyone signed in. */
  need: Permission | null;
  /** Of those who hold it, only an Owner does it, or its last step: the others are told so. */
  owner: boolean;
  /** The entry says by itself who may do or see it. */
  saysWho: boolean;
  /** The entry's anchor in each language. */
  anchor: Record<GuideLanguage, string>;
  /** The chapter that says more, as `<file>#<anchor>`. */
  chapter: Record<GuideLanguage, string>;
}

const REPLY: Permission = "conversations:reply";
const READ: Permission = "conversations:read";
const SET: Permission = "config:write";
const WRITE: Permission = "knowledge:write";
const FIGURES: Permission = "analytics:read";
const MANAGE: Permission = "security:manage";

const ROWS: readonly (readonly [key: string, page: string, need: Permission | null, it: string, en: string, chapterIt: string, chapterEn: string])[] = [
  // What the help itself offers to ask before anything is done (starters.ts).
  ["first-steps", "overview", null, "da-dove-cominciare", "where-to-start", "I#primi-passi-dopo-linstallazione", "i#first-steps-after-installation"],
  ["roles", "team", null, "che-cosa-può-fare-ogni-ruolo", "what-each-role-can-do", "I#ruoli", "i#roles"],
  ["overview-numbers", "overview", FIGURES, "che-cosa-mostrano-i-numeri-della-panoramica", "what-the-numbers-on-overview-show", "A#panoramica", "a#overview"],
  ["insights-numbers", "insights", FIGURES, "che-cosa-mostrano-i-numeri-di-analisi", "what-the-numbers-on-insights-show", "A#analisi", "a#insights"],
  ["test-results", "evals", "config:read", "leggere-i-risultati-di-un-test", "read-the-results-of-a-test", "A#eseguire-e-leggere-i-risultati", "a#run-and-read-the-results"],
  ["reply", "inbox", REPLY, "rispondere-a-una-richiesta", "reply-to-a-request", "O#4-rispondi", "o#4-reply"],
  ["pass", "inbox", REPLY, "passare-una-richiesta-a-un-altro-ufficio", "pass-a-request-to-another-office", "O#uffici-a-chi-va-la-richiesta-e-come-passarla", "o#groups-where-a-request-goes-and-how-to-pass-it-on"],
  ["finish", "inbox", REPLY, "concludere-una-richiesta", "finish-a-request", "O#5-concludi", "o#5-finish"],
  ["alert", "inbox", REPLY, "ricevere-un-avviso-quando-arriva-una-richiesta", "get-an-alert-when-a-request-arrives", "O#prima-di-cominciare", "o#before-you-start"],
  ["resend", "inbox", REPLY, "correggere-un-messaggio-che-hai-già-inviato", "correct-a-message-you-already-sent", "O#4-rispondi", "o#4-reply"],
  ["away", "inbox", REPLY, "segnalare-che-ti-allontani", "show-that-you-are-away", "O#prima-di-cominciare", "o#before-you-start"],
  ["quick", "replies", REPLY, "aggiungere-una-risposta-rapida", "add-a-quick-reply", "O#risposte-rapide", "o#quick-replies"],
  ["name", "account", REPLY, "cambiare-il-nome-che-vedono-le-persone", "change-the-name-people-see", "O#2-controlla-il-tuo-nome", "o#2-check-your-name"],
  ["hours", "hours", SET, "impostare-gli-orari-di-apertura-e-i-giorni-di-chiusura", "set-the-opening-hours-and-the-days-you-are-closed", "A#orari-degli-operatori", "a#operator-hours"],
  ["waiting", "hours", SET, "ricevere-une-mail-quando-qualcuno-aspetta", "get-an-e-mail-when-someone-is-waiting", "A#e-mail-allufficio", "a#e-mail-to-the-office"],
  ["office", "teams", SET, "creare-un-ufficio", "create-an-office", "A#uffici-e-gruppi", "a#offices-and-groups"],
  ["find", "conversations", READ, "trovare-e-leggere-una-conversazione", "find-and-read-a-conversation", "A#leggere-una-conversazione", "a#read-a-conversation"],
  ["correct", "conversations", WRITE, "correggere-una-risposta-sbagliata", "correct-a-wrong-answer", "A#correggere-una-risposta", "a#correct-an-answer"],
  ["export", "conversations", "conversations:export", "scaricare-le-conversazioni", "download-the-conversations", "A#esportare", "a#export"],
  ["figures", "insights", FIGURES, "vedere-quanto-si-usa-la-chat", "see-how-much-the-chat-is-used", "A#analisi", "a#insights"],
  ["cost", "overview", FIGURES, "vedere-quanto-si-spende", "see-how-much-is-spent", "A#panoramica", "a#overview"],
  ["create", "assistants", SET, "creare-un-assistente", "create-an-assistant", "A#creare-un-assistente", "a#create-an-assistant"],
  ["edit", "assistants", SET, "modificare-un-assistente", "edit-an-assistant", "A#creare-un-assistente", "a#create-an-assistant"],
  ["rename", "assistants", SET, "cambiare-il-nome-dellassistente", "change-the-assistants-name", "A#creare-un-assistente", "a#create-an-assistant"],
  ["welcome", "assistants", SET, "cambiare-il-messaggio-di-benvenuto-e-le-domande-suggerite", "change-the-welcome-message-and-the-suggested-questions", "A#creare-un-assistente", "a#create-an-assistant"],
  ["tone", "assistants", SET, "cambiare-il-tono-dellassistente", "change-the-assistants-tone", "A#creare-un-assistente", "a#create-an-assistant"],
  ["undo", "assistants", SET, "annullare-una-modifica-allassistente", "undo-a-change-to-the-assistant", "A#annullare-una-modifica", "a#undo-a-change"],
  ["delete", "assistants", MANAGE, "eliminare-un-assistente-o-un-widget", "delete-an-assistant-or-a-widget", "A#assistenti", "a#assistants"],
  ["model", "models", SET, "collegare-un-modello-di-ia-come-chatgpt-o-claude", "connect-an-ai-model-such-as-chatgpt-or-claude", "A#collegare-un-modello-con-una-chiave-api", "a#connect-a-model-with-an-api-key"],
  ["test", "evals", SET, "controllare-se-lassistente-risponde-bene", "check-whether-the-assistant-answers-well", "A#creare-una-serie-di-test-e-aggiungere-le-domande", "a#create-a-test-set-and-add-questions"],
  ["website", "knowledge", WRITE, "aggiungere-un-sito-alle-fonti", "add-a-website-to-the-sources", "A#aggiungere-un-sito-web", "a#add-a-website"],
  ["file", "knowledge", WRITE, "caricare-un-pdf-o-un-altro-file", "upload-a-pdf-or-another-file", "A#caricare-file", "a#upload-files"],
  ["update", "knowledge", WRITE, "aggiornare-informazioni-vecchie-o-cambiate", "update-old-or-changed-information", "T#una-fonte-non-si-aggiorna-o-mancano-delle-pagine", "t#a-source-is-not-updating-or-misses-pages"],
  ["remove", "knowledge", WRITE, "togliere-una-pagina-o-una-fonte-dalle-risposte", "remove-a-page-or-a-source-from-the-answers", "A#base-di-conoscenza", "a#knowledge"],
  ["widget", "widgets", SET, "creare-la-chat-per-un-sito-widget", "create-the-chat-for-a-website-widget", "A#creare-un-widget", "a#create-a-widget"],
  ["edit-chat", "widgets", SET, "modificare-la-chat-di-un-sito-widget", "edit-the-chat-of-a-website-widget", "A#widget", "a#widgets"],
  ["colors", "widgets", SET, "cambiare-i-colori-della-chat", "change-the-chats-colors", "A#aspetto-e-schermata-iniziale", "a#look-and-start-screen"],
  ["style", "widgets", SET, "cambiare-lo-stile-e-il-carattere-della-chat", "change-the-chats-style-and-font", "A#aspetto-e-schermata-iniziale", "a#look-and-start-screen"],
  ["chat-logo", "widgets", SET, "mettere-il-vostro-logo-nella-chat", "put-your-logo-in-the-chat", "A#aspetto-e-schermata-iniziale", "a#look-and-start-screen"],
  ["size", "widgets", SET, "cambiare-la-dimensione-e-la-posizione-della-chat", "change-the-size-and-position-of-the-chat", "A#aspetto-e-schermata-iniziale", "a#look-and-start-screen"],
  ["preview", "widgets", "config:read", "vedere-la-chat-prima-di-metterla-sul-sito", "see-the-chat-before-it-is-on-the-website", "A#ottenere-il-codice-e-provare", "a#get-the-code-try-it"],
  ["embed", "widgets", SET, "mettere-la-chat-sul-sito", "put-the-chat-on-the-website", "A#ottenere-il-codice-e-provare", "a#get-the-code-try-it"],
  ["missing", "widgets", SET, "controllare-perché-la-chat-non-si-vede-sul-sito", "find-out-why-the-chat-does-not-show-on-the-website", "T#la-chat-non-compare", "t#the-chat-does-not-appear"],
  ["pause", "widgets", SET, "spegnere-la-chat-per-un-periodo", "turn-the-chat-off-for-a-while", "A#sospendere-la-chat", "a#pause-the-chat"],
  ["channel", "channels", SET, "collegare-whatsapp-o-telegram", "connect-whatsapp-or-telegram", "A#creare-un-canale", "a#create-a-channel"],
  ["colleague", "team", MANAGE, "aggiungere-un-collega", "add-a-colleague", "A#invitare-una-persona", "a#invite-someone"],
  ["role", "team", MANAGE, "cambiare-il-ruolo-di-una-persona", "change-a-persons-role", "A#gestire-le-persone", "a#manage-people"],
  ["leaver", "team", MANAGE, "togliere-laccesso-a-chi-non-lavora-più-qui", "remove-the-access-of-someone-who-left", "A#gestire-le-persone", "a#manage-people"],
  ["signin", "team", MANAGE, "aiutare-un-collega-che-non-riesce-ad-accedere", "help-a-colleague-who-cannot-sign-in", "A#se-qualcuno-non-riesce-ad-accedere", "a#if-someone-cannot-sign-in"],
  ["who", "audit", MANAGE, "vedere-chi-ha-fatto-una-modifica", "see-who-made-a-change", "A#registro-delle-attività", "a#audit-log"],
  ["logo", "settings", MANAGE, "cambiare-il-logo-e-i-colori-della-console", "change-the-consoles-logo-and-colors", "A#aspetto-della-console", "a#console-look"],
  ["keep", "settings", MANAGE, "decidere-per-quanto-tempo-si-conservano-le-conversazioni", "decide-how-long-conversations-are-kept", "A#dati-e-utilizzo", "a#data-and-usage"],
  ["erase", "settings", MANAGE, "cancellare-i-dati-di-una-persona", "erase-a-persons-data", "A#cancellare-i-dati-di-un-visitatore", "a#erase-a-visitors-data"],
  ["password", "account", null, "cambiare-la-tua-password", "change-your-password", "A#password", "a#passwords"],
  ["language", "account", null, "cambiare-la-lingua-o-il-tema-della-console", "change-the-consoles-language-or-theme", "I#accesso-alla-console", "i#signing-in-to-the-console"],
];

/** Done, or finished, by an Owner alone. */
const OWNER_DOES: ReadonlySet<string> = new Set(["delete", "keep"]);

export const TASKS: readonly Task[] = ROWS.map(([key, page, need, it, en, chapterIt, chapterEn]) => ({
  key, page, need, owner: OWNER_DOES.has(key), saysWho: OWNER_DOES.has(key) || key === "quick", anchor: { it, en }, chapter: { it: refs(chapterIt)[0]!, en: refs(chapterEn)[0]! },
}));

const byId = new Map<string, Task>(TASKS.flatMap((t) => (["it", "en"] as const).map((l) => [`${l}/${HOW_TO[l]}#${t.anchor[l]}`, t] as const)));

/** The task a part of the guide says how to do; null for any other part. */
export const taskOf = (id: string): Task | null => byId.get(id) ?? null;
/** A task's part of the guide. */
export const partOfTask = (key: string, language: GuideLanguage): string => `${language}/${HOW_TO[language]}#${TASKS.find((t) => t.key === key)!.anchor[language]}`;

/**
 * A widget's readiness check in words (GET /v1/admin/widgets/{id}/readiness): what each check looks at, what was
 * found, and what to do. The server decides the items; this file words them by check id and reason, as the classic
 * console's lib/readiness.js. A check this console does not know yet shows its id.
 */
import { AssistantInput, type AdminDefaults, type ReadinessItem } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { languageName } from "../languages/installation";
import { calendarDay, dateTime, isOne, listOf, modelTypeName, pauseText, sentences } from "../words";

/** What is open before publishing, in the same words wherever it is said: the check and Getting started. */
export const LEFT_TO_PUBLISH = [msg("Before publishing, 1 item is left."), msg("Before publishing, {0} items are left.")] as const;

export type Words = Pick<I18n, "t" | "plural" | "lang">;

/** The model alias every assistant starts with (the protocol's default). */
const DEFAULT_ALIAS: string = AssistantInput.shape.modelAlias.parse(undefined);

/** What each check looks at, named so that it reads right beside "To do" and "Done" alike. */
export const CHECK_TITLES: Record<string, string> = {
  allowed_websites: msg("Allowed websites"),
  model: msg("AI model"),
  privacy_notice: msg("Privacy notice"),
  ai_disclosure: msg("Notice about AI"),
  sources: msg("Knowledge sync"),
  retention: msg("Retention period for conversations"),
  safeguards: msg("Safeguards of the template"),
  handoff: msg("Who receives requests for a person"),
  paused: msg("Chat status"),
  actions_confirm: msg("Actions that may change data"),
  actions_channel: msg("Actions on this channel"),
  model_expiry: msg("End dates of the AI models"),
  output_marking: msg("Marking of AI-generated answers"),
  official_sources: msg("Search of official websites"),
  quality_tests: msg("Quality tests"),
  assistant_languages: msg("The assistant's texts in other languages"),
  widget_languages: msg("The widget's texts in other languages"),
  answer_languages: msg("Languages the widget answers in"),
  suggestions_answered: msg("Answers to the suggested questions"),
  suggestions_feed: msg("Feed of suggested questions"),
  suggestions_quotes: msg("Suggested questions while answers are only quotes"),
  privacy_review: msg("Review by the data protection officer"),
  minors_safeguards: msg("Visitors who may be minors"),
  security_contact: msg("Security contact"),
  channel: msg("Channel connection"),
};

export const checkTitle = (t: I18n["t"], id: string): string => (CHECK_TITLES[id] ? t(CHECK_TITLES[id]) : id);

/** Pages where items are fixed, by the name the menu shows. */
export const FIX_PAGES: Record<string, string> = {
  widgets: msg("Widgets"),
  assistants: msg("Assistants"),
  actions: msg("Actions"),
  models: msg("AI models"),
  knowledge: msg("Knowledge"),
  settings: msg("Settings"),
  evals: msg("Quality tests"),
  team: msg("Team and sign-in"),
  channels: msg("Messaging"),
};

/** A channel's provider, and the fields a person enters, by name (the check lists missing fields by name). */
const PROVIDERS: Record<string, string> = { whatsapp: "WhatsApp", telegram: "Telegram", simulator: msg("Simulator") };
const CHANNEL_FIELDS: Record<string, string> = {
  phoneNumberId: msg("Phone number ID"),
  accessToken: msg("Access token"),
  appSecret: msg("App secret"),
  botToken: msg("Bot token"),
};

/** The setting whoever runs the server looks for, under «Technical details»: the sentence itself names none. */
const SERVER_SETTING: Record<string, string> = { "channel:not_https": "PUBLIC_BASE_URL", "security_contact:not_https": "PUBLIC_BASE_URL" };
export const technicalOf = (item: Pick<ReadinessItem, "id" | "reason">): string | undefined => SERVER_SETTING[`${item.id}:${item.reason}`];

export const SAFEGUARDS: Record<string, string> = {
  moderation: msg("refuse harmful requests"),
  promptInjection: msg("refuse attempts to override the instructions"),
  redactPii: msg("mask personal data"),
};

type P = Record<string, unknown>;
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : []);
const names = (v: unknown): string => strs(v).join(", ");

/** One finding about texts in other languages (assistant_languages, widget_languages), as the forms say it above Save. */
function languageLine(w: Words, d: AdminDefaults | null | undefined, line: P): string {
  const { t } = w;
  const name = languageName(str(line.language), d);
  switch (line.reason) {
    case "not_set":
      return t("Choose the language of the main texts: widgets need it to show the texts in their language.");
    case "auto":
      return t("Choose the Default UI language: with texts in other languages, “auto” cannot say which language the main texts are in.");
    case "version_in_main":
      return t("{0} is the language of the main texts, so its own texts are not used.", name);
    case "no_version_for_widget":
      return t("The assistant's texts are in {0} and it has none in {1}: this widget shows them in {0}.", languageName(str(line.main), d), languageName(str(line.widget), d));
    case "missing": {
      const n = strs(line.texts).length;
      return isOne(w.lang, n) ? t("{0}: {1} text is only in the main language.", name, n.toLocaleString(w.lang)) : t("{0}: {1} texts are only in the main language.", name, n.toLocaleString(w.lang));
    }
    case "no_interface":
      return t("{0}: the chat has no interface in this language, so these texts are kept but not shown.", name);
    default:
      return "";
  }
}

/** One finding about a widget's answer languages (answer_languages). */
function answerLine(w: Words, d: AdminDefaults | null | undefined, line: P): string {
  const { t } = w;
  const name = languageName(str(line.language), d);
  switch (line.reason) {
    case "no_texts":
      return t("{0}: answers come in this language, but the widget has no texts in it, so these visitors read the greeting and the suggested questions in {1}. Add texts in {0}.", name, languageName(str(line.main), d));
    case "no_interface":
      return t("{0}: answers come in this language, but the chat has no interface in it, so these visitors see its buttons and messages in another language.", name);
    case "note_off":
      return t("Answers in {0} do not say which language the official text is in when they cite pages in another language: turn on that note in the widget's answer languages.", listOf(w.lang, strs(line.languages).map((c) => languageName(c, d))));
    default:
      return "";
  }
}

/** Models that may write the answers, with how they mark them (open items list only unmarked or not stated). */
function markingList(w: Words, models: unknown): string {
  const { t, lang } = w;
  return listOf(
    lang,
    (Array.isArray(models) ? (models as P[]) : []).map((m) =>
      t("{0} ({1})", str(m.name), [m.marking ? t("not marked") : t("not stated"), m.connected ? null : t("server configuration")].filter(Boolean).join(t(", "))),
    ),
  );
}

/** One model near or past its end date. */
function modelLine(w: Words, m: P): string {
  const { t, lang } = w;
  const until = calendarDay(lang, str(m.availableUntil));
  if (m.availability === "expired") return t("{0} was available until {1}.", str(m.name), until);
  return isOne(lang, Number(m.daysLeft)) ? t("{0} is available until {1} (1 day left).", str(m.name), until) : t("{0} is available until {1} ({2} days left).", str(m.name), until, Number(m.daysLeft));
}

/** What the item found and, when open, what to do. */
export function describeItem(w: Words, d: AdminDefaults | null | undefined, item: Pick<ReadinessItem, "id" | "reason" | "state" | "params">): string {
  const { t, plural, lang } = w;
  const p = item.params as P;
  const say = (...parts: string[]) => sentences(lang, ...parts);
  const language = (code: unknown) => languageName(str(code), d);
  const languages = (codes: unknown) => listOf(lang, strs(codes).map(language));
  const notices = (versions: unknown) => (Array.isArray(versions) ? (versions as P[]) : []).map((v) => t("In {0} the chat shows: \"{1}\"", language(v.language), str(v.text)));
  const provider = (id: unknown) => (PROVIDERS[str(id)] ? t(PROVIDERS[str(id)]!) : str(id));
  const modelName = (name: unknown) => (name === null || name === undefined ? t("Quotes only") : str(name));
  const done = (main: unknown, others: unknown) =>
    strs(others).length ? t("The main texts are in {0}; texts in other languages: {1}.", language(main), languages(others)) : t("The main texts are in {0}.", language(main));

  if ((item.id === "assistant_languages" || item.id === "widget_languages") && Array.isArray(p.lines)) return say(...(p.lines as P[]).map((l) => languageLine(w, d, l)));
  if (item.id === "answer_languages" && Array.isArray(p.lines)) return say(...(p.lines as P[]).map((l) => answerLine(w, d, l)));
  switch (`${item.id}:${item.reason ?? (item.state === "ok" ? "ok" : "")}`) {
    case "allowed_websites:none":
      return t("No website is allowed, so the chat appears nowhere. Add the address of each site that shows it.");
    case "allowed_websites:any_site":
      return t("Any website may show the chat and use its token budget. List the addresses of your sites instead of *.");
    case "allowed_websites:ok":
      return t("Websites allowed: {0}.", str(p.count));
    case "model:quotes_only":
      // The type is named only when the assistant uses another one than the one every assistant starts with.
      return str(p.alias) && str(p.alias) !== DEFAULT_ALIAS
        ? t("No AI model answers for the type \"{0}\": visitors receive only quotes from the knowledge. Connect a model, or confirm that quotes only is intended.", modelTypeName(t, p.alias))
        : t("No AI model answers: visitors receive only quotes from the knowledge. Connect a model, or confirm that quotes only is intended.");
    case "model:ok":
      return t("A language model writes the answers.");
    case "privacy_notice:missing":
      // The widget editor's category, by its own label (the classic console's widget editor).
      return t("The chat links no privacy notice. Enter its address in the widget, under “{0}”.", t("Texts for visitors"));
    case "privacy_notice:ok":
      return t("Linked in the chat: {0}", str(p.url));
    case "privacy_notice:channel_missing":
      return t("The channel links no privacy notice. Enter its address in the channel's settings, under Answers.");
    case "privacy_notice:channel":
      return t("Linked in the notice that opens each conversation: {0}", str(p.url));
    case "ai_disclosure:builtin":
      return t("The chat shows the built-in notice, in each visitor's language.");
    case "ai_disclosure:says_ai":
      return t("The chat shows your notice, which says the answers come from AI.");
    case "ai_disclosure:custom_text":
      return say(t("Check that your own notice says the answers are generated by AI, then confirm. The chat shows: \"{0}\"", str(p.text)), ...notices(p.versions));
    case "ai_disclosure:version_text":
      return say(t("Check that your notices in other languages say the answers are generated by AI, then confirm."), ...notices(p.versions));
    // The notice is off (theme.aiNotice, 1.0.56).
    case "ai_disclosure:tag":
      return t("The chat does not show the AI notice: the “AI” tag beside the assistant's name tells visitors.");
    case "sources:none":
      return t("The assistant answers only from its knowledge, but has none. Add a knowledge source.");
    case "sources:failed":
      return t("Last sync failed: {0}. Open the source to see why and sync it again.", names(p.sources));
    case "sources:not_synced":
      return t("Not synced yet: {0}.", names(p.sources));
    // Synced, but not all of it: those read in part, then those with a much shorter list to accept.
    case "sources:partial":
    case "sources:list_refused": {
      const partial = strs(p.partial);
      const refused = strs(p.refused);
      return say(
        partial.length
          ? isOne(lang, partial.length)
            ? t("Source read only in part: {0}. Knowledge says why and what to do.", names(partial))
            : t("Sources read only in part: {0}. Knowledge says why and what to do.", names(partial))
          : "",
        refused.length
          ? isOne(lang, refused.length)
            ? t("A much shorter list waits to be accepted: {0}. Accept it in Knowledge only if the source really lists less now.", names(refused))
            : t("Much shorter lists wait to be accepted: {0}. Accept each in Knowledge only if its source really lists less now.", names(refused))
          : "",
      );
    }
    case "sources:none_needed":
      return t("No knowledge: the assistant answers without sources.");
    case "sources:ok":
      return t("Sources synced: {0}.", str(p.count));
    case "retention:forever":
      return t("Conversations are kept forever. Set after how many days they are deleted (Settings; owners only).");
    case "retention:ok":
      return t("Conversations are deleted {0} days after their last message.", str(p.days));
    case "safeguards:off":
      return t(
        "The template turns these on, but they are off for this assistant: {0}. Turn them on, or confirm that the difference is intended.",
        strs(p.missing)
          .map((k) => (SAFEGUARDS[k] ? t(SAFEGUARDS[k]) : k))
          .join(", "),
      );
    case "safeguards:ok":
      return t("On, as the template sets them.");
    case "handoff:nobody":
      return t("Handoff to a person is on, but nobody receives the requests: no contact page, nobody in the team who answers in the Inbox, no webhook that receives them.");
    case "handoff:contact_page":
      return t("Visitors are given the contact page.");
    case "handoff:operators":
      return t("Team members who answer in the Inbox: {0}.", str(p.count));
    case "handoff:webhook":
      return t("Requests are sent to your helpdesk by webhook.");
    case "paused:paused":
      return say(pauseText(w, { at: str(p.since), by: (p.by as string | null) ?? null, mode: str(p.mode) }), t("Questions are refused until it is resumed: open the widget to resume it."));
    case "actions_confirm:not_asking":
      return t("These actions may change data and run without asking the visitor first: {0}. Under Actions, turn on Ask the visitor before each call, or confirm this list if they only read.", listOf(lang, (Array.isArray(p.actions) ? (p.actions as P[]) : []).map((x) => t("{0} ({1})", str(x.title), str(x.method)))));
    case "actions_confirm:ok":
      return t("Every action that may change data asks the visitor first.");
    case "actions_channel:cannot_ask":
      return t("A channel cannot ask for a confirmation, so these actions are never performed here: {0}. Under Actions, turn off Ask the visitor before each call for those that may run without asking, or confirm this list if they are meant for the website.", listOf(lang, (Array.isArray(p.actions) ? (p.actions as P[]) : []).map((x) => t("{0} ({1})", str(x.title), str(x.method)))));
    case "actions_channel:ok":
      return t("No action of the assistant needs a confirmation, which a channel cannot show.");
    case "model_expiry:expiring":
    case "model_expiry:expired":
      return say(...(Array.isArray(p.models) ? (p.models as P[]) : []).map((m) => modelLine(w, m)), t("Connect the next model before that date, then run the quality tests."));
    case "model_expiry:ok":
      return t("No connected model is near its end date.");
    case "output_marking:none":
      return t(
        "Some models that may write the answers do not mark them as AI-generated: {0}. The AI Act (art. 50(2)) asks for a machine-readable mark on generated answers: use models, or a model server, that mark them.",
        markingList(w, p.models),
      );
    case "output_marking:not_stated":
      return t("It is not stated how these models mark their answers as AI-generated: {0}. State it with Edit under AI models; for the server's configuration, whoever runs the server states it there.", markingList(w, p.models));
    case "output_marking:ok":
      return t("Every model that may write the answers marks them as AI-generated.");
    case "official_sources:no_search_model":
      return t(
        "The assistant may search official websites, but no AI model of \"{0}\" has a web search (today only Anthropic's own API has one; AWS Bedrock and OpenAI-compatible servers do not), so its answers never check them. Connect a model that has one, or turn the official websites off for this assistant.",
        modelTypeName(t, p.alias),
      );
    case "official_sources:private":
      return t("The assistant keeps its data private (\"{0}\"), so it never searches official websites: the search words would reach a search engine. Turn the official websites off for this assistant.", modelTypeName(t, p.alias));
    case "official_sources:ok":
      return t("A model of the assistant searches the official websites when its knowledge does not answer.");
    case "quality_tests:no_suite":
      return t("This assistant has no quality test. Add the questions visitors ask, with the expected answers, and run them.");
    case "quality_tests:never_run":
      return t("The test \"{0}\" has never been run.", str(p.suite));
    case "quality_tests:running":
      return t("The test \"{0}\" is running.", str(p.suite));
    case "quality_tests:run_failed":
      return t("The last run of \"{0}\" did not finish. Run it again.", str(p.suite));
    case "quality_tests:below":
      return t("The last run of \"{0}\" passed {1} of {2} questions ({3}%); at least {4}% is needed.", str(p.suite), str(p.passed), str(p.total), str(p.percent), str(p.threshold));
    case "quality_tests:model_changed":
      // The same name: the same connection now calls another provider, address or model.
      return p.from === p.model
        ? t("The model {1} changed after the last run of \"{0}\": run it again.", str(p.suite), modelName(p.model))
        : t("The model that answers first is now {1}, not {2} as at the last run of \"{0}\": run it again.", str(p.suite), modelName(p.model), modelName(p.from));
    case "quality_tests:model_not_recorded":
      return t("The last run of \"{0}\" does not record which model answered it: run it again.", str(p.suite));
    case "quality_tests:alias_changed":
      return t("The assistant now answers with the model type \"{1}\", not \"{2}\" as at the last run of \"{0}\": run it again.", str(p.suite), modelTypeName(t, p.to), modelTypeName(t, p.from));
    case "quality_tests:ok":
      return t("The last runs passed.");
    case "assistant_languages:ok":
      return done(p.main, p.languages);
    case "widget_languages:ok":
      return done(p.language, p.languages);
    case "answer_languages:ok":
      return p.note ? t("Answers only in {0}; under them the language of the official text is named.", languages(p.languages)) : t("Answers only in {0}.", languages(p.languages));
    case "suggestions_answered:no_answer":
      return say(
        t("The sources do not answer these suggested questions: while an AI model answers they still show, while answers are only quotes they are hidden."),
        ...(Array.isArray(p.lines) ? (p.lines as P[]) : []).map((l) => t("{0}: {1}.", language(l.language), listOf(lang, strs(l.texts).map((x) => t("\"{0}\"", x))))),
        t("Rewrite them, or add their answers to the knowledge, for example as verified answers."),
      );
    case "suggestions_answered:not_checked":
      return plural(
        Number(p.count),
        "1 suggested question has not been checked against the sources yet: the check runs in the background after each change. Open this list again in a minute.",
        "{0} suggested questions have not been checked against the sources yet: the check runs in the background after each change. Open this list again in a minute.",
      );
    case "suggestions_answered:ok":
      return plural(Number(p.count), "The sources answer the suggested question.", "The sources answer all {0} suggested questions.");
    case "suggestions_feed:failing":
      return p.lastReadAt
        ? t("The feed \"{0}\" has not been read since {1}. Its last items show for {2} days after that, then they go. Open it under Knowledge to see why, then sync it again.", str(p.source), dateTime(lang, str(p.lastReadAt)), str(p.keepDays))
        : t("The feed \"{0}\" has never been read. Open it under Knowledge to see why, then sync it again.", str(p.source));
    case "suggestions_feed:expiring":
      return t("The items of the feed \"{0}\" stop showing on {1}: they show for {2} days after its last good read. Sync it under Knowledge, and have it read at least daily.", str(p.source), dateTime(lang, str(p.until)), str(p.keepDays));
    case "suggestions_feed:expired":
      return t("The items of the feed \"{0}\" stopped showing on {1}: they show for {2} days after its last good read. Sync it under Knowledge, and have it read at least daily.", str(p.source), dateTime(lang, str(p.until)), str(p.keepDays));
    case "suggestions_feed:ok":
      return p.lastReadAt ? t("The feed \"{0}\" was last read on {1}.", str(p.source), dateTime(lang, str(p.lastReadAt))) : t("The feed \"{0}\" has not been read yet.", str(p.source));
    case "suggestions_quotes:none_left":
      return t(
        "While answers are only quotes, no suggested question is left in {0}: the sources do not answer them with quotes, also when searching by words alone. Add their answers to the knowledge, for example as verified answers.",
        languages(p.languages),
      );
    case "suggestions_quotes:not_checked":
      return t(
        "While answers are only quotes, no suggested question shows yet in {0}: they have not been checked against the sources yet. The check runs in the background after each change: open this list again in a minute.",
        languages(p.languages),
      );
    case "suggestions_quotes:ok":
      return t("While answers are only quotes, each language keeps suggested questions the sources answer.");
    case "channel:not_connected":
      return t("The channel is not connected to a messaging service yet. Open Messaging and set it up.");
    case "channel:secrets_unreadable":
      return t("The channel's secrets cannot be read on this server (saved under another server key): enter them again under Messaging.");
    case "channel:missing_fields":
      return t("Fields of the channel still to fill in: {0}.", strs(p.fields).map((f) => (CHANNEL_FIELDS[f] ? t(CHANNEL_FIELDS[f]) : f)).join(", "));
    case "channel:not_https":
      return t("The provider can call only a public https:// address: ask whoever manages the server to give it one.");
    case "channel:off":
      return t("The channel is off: people who write are told it is paused. Switch it on under Messaging when it is ready.");
    case "channel:not_registered":
      return t(
        "{0} does not have this server's address for the channel as it is saved now, so messages may not arrive. Under Messaging, check the connection, then switch the channel off and on again.",
        provider(p.provider),
      );
    case "channel:ok":
      return t("Connected to {0} and on.", provider(p.provider));
    case "privacy_review:":
      return t("Note here who reviewed the privacy notice and how this chat processes visitors' data.");
    case "minors_safeguards:":
      return t("The audience may include minors. A person confirms that the safeguards are on and that the AI model's terms allow these users.");
    case "security_contact:not_set":
      return t("No security contact is set, so the server publishes no security.txt and the page /security names no one to write to. Set it in Settings, Vendor details; on a server shared by several organizations, the operator of the server sets it.");
    case "security_contact:not_https":
      return t("The server's public address is not https, so its security.txt cannot name its own address or the page /security with the policy. Whoever runs the server sets its https address.");
    case "security_contact:ok":
      return t("Published in security.txt and on the page /security.");
    default:
      return "";
  }
}

/**
 * The greeting a person sends by themselves on taking a request over (1.0.51), such as «Ciao, sono Marco. Come posso
 * aiutarti?»: sent as that person, in the visitor's language and the team's form of address (tu or Lei, see teamForm),
 * never as the assistant. One setting per organization (`tenants.takeover_greeting`): on by default with the built-in texts.
 */
import type { AddressForm, TakeoverGreeting } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { ConversationRow } from "../db/store.js";
import { LANGUAGE_FILES } from "../i18n/languages/index.js";
import type { LanguageAddress } from "../i18n/languages/types.js";
import { addressOf, defaultLanguage, languageOf, latestLanguage, messages } from "../i18n/messages.js";
import { conversationAnswerLanguages, listedLanguages, spokenLanguage } from "../runs/runLanguage.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The languages whose built-in text the console shows (the server's own). */
export const GREETING_LANGUAGES = ["it", "en", "zh", "de", "fr", "es", "pt", "ja", "ar", "ro", "sl", "sq", "uk"] as const;

/** The forms of address the organization's assistants are set to (1.0.51), each once. */
export async function assistantForms(tx: Tx, tenantId: string): Promise<AddressForm[]> {
  const rows = await tx<{ address: string | null }[]>`SELECT DISTINCT style->>'address' AS address FROM assistants WHERE tenant_id = ${tenantId}`;
  return [...new Set(rows.map((r) => addressOf({ style: { address: r.address as AddressForm } })))];
}

/**
 * The form of address of what the team says in `language` (1.0.51): the take-over greeting, the example quick replies
 * and the texts the console starts from. One for the whole organization, so a person never writes tu in one message
 * and Lei in the next: the assistants' own when they all use the same one in that language (`default`: each
 * language's usual one); formal when they do not, as a formal text reads fine in a conversation in tu and the
 * reverse does not.
 */
export function teamForm(forms: readonly AddressForm[], language: string): AddressForm {
  const own: LanguageAddress = LANGUAGE_FILES[languageOf(language) ?? defaultLanguage()].address;
  const used = new Set(forms.map((f) => (f !== "default" && own[f] ? f : (own.default ?? "default"))));
  return used.size > 1 ? "formal" : ([...used][0] ?? "default");
}

/**
 * The form of address the team uses in `language` (teamForm) as that language has it, for the AI draft's prompt: null
 * where the language has only one.
 */
export function teamAddress(forms: readonly AddressForm[], language: string): "formal" | "informal" | null {
  const own: LanguageAddress = LANGUAGE_FILES[languageOf(language) ?? defaultLanguage()].address;
  const form = teamForm(forms, language);
  const used = form === "default" ? own.default : form;
  return used === "formal" || used === "informal" ? used : null;
}

/** The stored setting as the API shows it; null or unreadable = on, with the built-in texts in the team's `forms`. */
export function readGreeting(raw: unknown, forms: readonly AddressForm[] = []): TakeoverGreeting {
  const v = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; texts?: unknown };
  const texts: Record<string, string> = {};
  if (v.texts && typeof v.texts === "object") for (const [k, t] of Object.entries(v.texts)) if (typeof t === "string" && t.trim()) texts[k] = t;
  return { enabled: v.enabled !== false, texts, defaults: Object.fromEntries(GREETING_LANGUAGES.map((l) => [l, messages(l, teamForm(forms, l)).takeoverGreeting])) };
}

/** The text with the person's name filled in; a name that ends in a full stop ("Carla B.") takes the text's own. */
export const fillGreeting = (text: string, operator: string): string =>
  text.replace(/\{operator\}(\.?)/g, (_, stop: string) => (operator.endsWith(".") ? operator : operator + stop)).trim();

/**
 * The greeting for this take-over by `operator` (the person's own name for visitors), in the language the visitor last
 * wrote in (else the widget's; within the widget's answer languages when it lists them, as the answers and the handoff
 * text) and the team's form of address (teamForm), the same as the example quick replies; null when the organization
 * turned it off.
 */
export async function greetingFor(tx: Tx, conv: ConversationRow, operator: string): Promise<string | null> {
  const [row] = await tx<{ greeting: unknown; default_locale: string | null; locale: string | null }[]>`
    SELECT t.takeover_greeting AS greeting, w.default_locale,
      (SELECT r.context->>'locale' FROM runs r WHERE r.conversation_id = ${conv.id} ORDER BY r.created_at DESC LIMIT 1) AS locale
    FROM tenants t LEFT JOIN widgets w ON w.id = ${conv.widget_id}
    WHERE t.id = ${conv.tenant_id}`;
  const setting = readGreeting(row?.greeting);
  if (!setting.enabled) return null;
  const visitor = await tx<{ content: string }[]>`
    SELECT content FROM messages WHERE conversation_id = ${conv.id} AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 3`;
  const newestFirst = visitor.map((m) => m.content);
  const policy = await conversationAnswerLanguages(tx, conv.tenant_id, conv.id);
  const language = listedLanguages(policy)
    ? spokenLanguage(policy, newestFirst, [row?.locale, null, row?.default_locale]).language
    : latestLanguage(newestFirst, row?.locale, row?.default_locale);
  const text = setting.texts[language] ?? messages(language, teamForm(await assistantForms(tx, conv.tenant_id), language)).takeoverGreeting;
  return fillGreeting(text, operator);
}

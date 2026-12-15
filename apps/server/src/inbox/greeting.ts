/**
 * The greeting a person sends by themselves on taking a request over (1.0.51), such as «Ciao, sono Marco. Come posso
 * aiutarti?»: sent as that person, in the visitor's language and the assistant's form of address (tu or Lei), never as
 * the assistant. One setting per organization (`tenants.takeover_greeting`): on by default with the built-in texts.
 */
import type { AddressForm, TakeoverGreeting } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { ConversationRow } from "../db/store.js";
import { addressOf, latestLanguage, messages } from "../i18n/messages.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The languages whose built-in text the console shows (the server's own). */
export const GREETING_LANGUAGES = ["it", "en", "zh", "de", "fr", "es", "pt", "ja"] as const;

/**
 * The form of address of the organization's assistants (1.0.51), for texts not tied to one of them (the greeting shown
 * in the console, the example quick replies): theirs when they all use one, else `default` (each language's usual one).
 */
export async function organizationAddress(tx: Tx, tenantId: string): Promise<AddressForm> {
  const forms = await tx<{ address: string | null }[]>`SELECT DISTINCT style->>'address' AS address FROM assistants WHERE tenant_id = ${tenantId}`;
  return forms.length === 1 ? addressOf({ style: { address: forms[0]!.address as AddressForm } }) : "default";
}

/** The stored setting as the API shows it; null or unreadable = on, with the built-in texts in `address`. */
export function readGreeting(raw: unknown, address: AddressForm = "default"): TakeoverGreeting {
  const v = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; texts?: unknown };
  const texts: Record<string, string> = {};
  if (v.texts && typeof v.texts === "object") for (const [k, t] of Object.entries(v.texts)) if (typeof t === "string" && t.trim()) texts[k] = t;
  return { enabled: v.enabled !== false, texts, defaults: Object.fromEntries(GREETING_LANGUAGES.map((l) => [l, messages(l, address).takeoverGreeting])) };
}

/** The text with the person's name filled in; a name that ends in a full stop ("Carla B.") takes the text's own. */
export const fillGreeting = (text: string, operator: string): string =>
  text.replace(/\{operator\}(\.?)/g, (_, stop: string) => (operator.endsWith(".") ? operator : operator + stop)).trim();

/**
 * The greeting for this take-over by `operator` (the person's own name for visitors), in the language the visitor last
 * wrote in (else the widget's) and the form of address of the conversation's assistant; null when the organization
 * turned it off.
 */
export async function greetingFor(tx: Tx, conv: ConversationRow, operator: string): Promise<string | null> {
  const [row] = await tx<{ greeting: unknown; style: { address?: AddressForm } | null; default_locale: string | null; locale: string | null }[]>`
    SELECT t.takeover_greeting AS greeting, a.style, w.default_locale,
      (SELECT r.context->>'locale' FROM runs r WHERE r.conversation_id = ${conv.id} ORDER BY r.created_at DESC LIMIT 1) AS locale
    FROM tenants t LEFT JOIN widgets w ON w.id = ${conv.widget_id} LEFT JOIN assistants a ON a.tenant_id = t.id AND a.id = ${conv.assistant_id}
    WHERE t.id = ${conv.tenant_id}`;
  const setting = readGreeting(row?.greeting);
  if (!setting.enabled) return null;
  const visitor = await tx<{ content: string }[]>`
    SELECT content FROM messages WHERE conversation_id = ${conv.id} AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 3`;
  const language = latestLanguage(visitor.map((m) => m.content), row?.locale, row?.default_locale);
  const text = setting.texts[language] ?? messages(language, addressOf({ style: row?.style ?? null })).takeoverGreeting;
  return fillGreeting(text, operator);
}

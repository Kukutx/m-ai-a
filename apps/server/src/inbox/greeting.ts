/**
 * The greeting a person sends by themselves on taking a request over (1.0.51), such as «Ciao, sono Marco di Servizi
 * demografici. Come posso aiutarti?»: sent as that person, in the visitor's language, never as the assistant. One setting
 * per organization (`tenants.takeover_greeting`): on by default with the built-in text of each language.
 */
import type { TakeoverGreeting } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import type { ConversationRow } from "../db/store.js";
import { latestLanguage, messages } from "../i18n/messages.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The languages whose built-in text the console shows (the server's own). */
export const GREETING_LANGUAGES = ["it", "en", "zh", "de", "fr", "es", "pt", "ja"] as const;

/** The stored setting as the API shows it; null or unreadable = on, with the built-in texts. */
export function readGreeting(raw: unknown): TakeoverGreeting {
  const v = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; texts?: unknown };
  const texts: Record<string, string> = {};
  if (v.texts && typeof v.texts === "object") for (const [k, t] of Object.entries(v.texts)) if (typeof t === "string" && t.trim()) texts[k] = t;
  return { enabled: v.enabled !== false, texts, defaults: Object.fromEntries(GREETING_LANGUAGES.map((l) => [l, messages(l).takeoverGreeting])) };
}

/** The text with its variables filled in; one left unknown stays as written. */
export function fillGreeting(text: string, vars: { operator: string; site: string }): string {
  return text.replace(/\{(operator|site)\}/g, (all, name: "operator" | "site") => vars[name] || all).trim();
}

/**
 * The greeting for this take-over, in the language the visitor last wrote in (else the widget's), or null when the
 * organization turned it off.
 */
export async function greetingFor(tx: Tx, conv: ConversationRow, operator: string): Promise<string | null> {
  const [row] = await tx<{ greeting: unknown; site: string | null; default_locale: string | null; locale: string | null }[]>`
    SELECT t.takeover_greeting AS greeting, w.name AS site, w.default_locale,
      (SELECT r.context->>'locale' FROM runs r WHERE r.conversation_id = ${conv.id} ORDER BY r.created_at DESC LIMIT 1) AS locale
    FROM tenants t LEFT JOIN widgets w ON w.id = ${conv.widget_id}
    WHERE t.id = ${conv.tenant_id}`;
  const setting = readGreeting(row?.greeting);
  if (!setting.enabled) return null;
  const visitor = await tx<{ content: string }[]>`
    SELECT content FROM messages WHERE conversation_id = ${conv.id} AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 3`;
  const language = latestLanguage(visitor.map((m) => m.content), row?.locale, row?.default_locale);
  const text = setting.texts[language] ?? messages(language).takeoverGreeting;
  return fillGreeting(text, { operator, site: row?.site ?? "" });
}

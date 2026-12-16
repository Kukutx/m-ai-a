/**
 * What a visitor wrote about themselves, kept out of what the team saves from their conversation (a verified answer,
 * a test case): a reply often repeats the visitor's e-mail address or phone number ("we will write to you at …"), and
 * a verified answer is then given to everyone who asks something alike. Only details the visitor wrote are masked,
 * wherever they appear and however they are written ("+39 339 555 1234" for "3395551234"); an office's own phone
 * number or address in a reply, which comes from the knowledge, stays.
 */
import { seesSite, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { PII_PLACEHOLDERS, piiIn } from "../lib/pii.js";

/** A kind of detail, as the API names it. */
export type PiiKind = keyof typeof PII_PLACEHOLDERS;
const KIND_OF = new Map(Object.entries(PII_PLACEHOLDERS).map(([k, p]) => [p as string, k as PiiKind]));

/** The details a visitor wrote: compared by `key`, and each as written, masked also where nothing else finds it. */
export interface VisitorDetails {
  keys: Set<string>;
  written: Map<string, string>;
}

/**
 * The same detail however written: e-mail addresses in lower case; other details by their letters and digits, a
 * phone number without its "00" or "39" before it.
 */
export function detailKey(value: string): string {
  const v = value.trim();
  if (v.includes("@")) return v.toLowerCase();
  let k = v.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  if (/^\d+$/.test(k)) {
    if (k.startsWith("00")) k = k.slice(2);
    if (k.length >= 11 && k.startsWith("39")) k = k.slice(2);
  }
  return k;
}

/** The details in what the visitor wrote, and in the contact they left for a person (its e-mail and phone). */
export function detailsOf(texts: readonly string[], contact?: { email?: string | null; phone?: string | null } | null): VisitorDetails {
  const d: VisitorDetails = { keys: new Set(), written: new Map() };
  const add = (value: string, placeholder: string) => {
    if (detailKey(value).length < 5) return;
    d.keys.add(detailKey(value));
    d.written.set(value, placeholder);
  };
  for (const text of texts) for (const f of piiIn(text)) add(f.value, f.placeholder);
  if (contact?.email?.trim()) add(contact.email.trim(), PII_PLACEHOLDERS.email);
  if (contact?.phone?.trim()) add(contact.phone.trim(), PII_PLACEHOLDERS.phone);
  return d;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` with each detail of `d` masked as redactPii masks it ("[email]", "[phone]"…), and the kinds masked. A detail
 * is masked whole, never inside a longer word or number.
 */
export function withoutVisitorData(text: string, d: VisitorDetails): { text: string; masked: PiiKind[] } {
  if (!d.keys.size) return { text, masked: [] };
  const hits = new Map<string, string>();
  for (const f of piiIn(text)) if (d.keys.has(detailKey(f.value))) hits.set(f.value, f.placeholder);
  for (const [value, placeholder] of d.written) if (!hits.has(value)) hits.set(value, placeholder);
  const masked = new Set<PiiKind>();
  let out = text;
  // The longest first: a detail that holds another is masked whole.
  for (const [value, placeholder] of [...hits].sort((a, b) => b[0].length - a[0].length)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}@._+-])${escaped(value)}(?![\\p{L}\\p{N}]|[.@_-][\\p{L}\\p{N}])`, "giu");
    out = out.replace(re, () => {
      masked.add(KIND_OF.get(placeholder) ?? "phone");
      return placeholder;
    });
  }
  return { text: out, masked: [...masked] };
}

/**
 * The details the visitor of a conversation wrote (their messages, and the contact they left); null when the
 * conversation is not there or is of a site the person does not work on.
 */
export async function visitorDetails(sql: Sql, tenantId: string, conversationId: string, actor: Pick<Actor, "widgetScope">): Promise<VisitorDetails | null> {
  const [conv] = await sql<{ widget_id: string; handoff_contact: { email?: string | null; phone?: string | null } | null }[]>`
    SELECT widget_id, handoff_contact FROM conversations WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
  if (!conv || !seesSite(actor, conv.widget_id)) return null;
  const said = await sql<{ content: string }[]>`
    SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user'`;
  return detailsOf(
    said.map((m) => m.content),
    conv.handoff_contact,
  );
}

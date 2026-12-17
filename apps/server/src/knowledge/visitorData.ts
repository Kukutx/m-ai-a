/**
 * What a visitor wrote about themselves, kept out of what the team saves from their conversation (a verified answer,
 * a test case): a reply often repeats the visitor's e-mail address or phone number ("we will write to you at …"), and
 * a verified answer is then given to everyone who asks something alike. Only details the visitor wrote are masked,
 * wherever they appear and however they are written ("+39 339 555 1234" for "3395551234"); an office's own phone
 * number or address in a reply, which comes from the knowledge, stays. The kinds are those redactPii masks: e-mail
 * addresses, phone numbers, tax codes, IBANs, VAT and card numbers. Names, postal addresses, dates of birth, document
 * numbers and plates are not recognised, nor a number split over two messages: the dialogs tell the team to check them.
 */
import { seesSite, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { PII_PLACEHOLDERS, piiIn, redactOnly } from "../lib/pii.js";

/** A kind of detail, as the API names it. */
export type PiiKind = keyof typeof PII_PLACEHOLDERS;
const KIND_OF = new Map(Object.entries(PII_PLACEHOLDERS).map(([k, p]) => [p as string, k as PiiKind]));

/**
 * The details a visitor wrote: compared by `key` wherever the masking of personal data finds them, and each as
 * written (at most MAX_WRITTEN), masked also where that search does not find it.
 */
export interface VisitorDetails {
  keys: Set<string>;
  written: Map<string, string>;
}

/** How many details are also searched as written: a search per text, whatever a visitor sends. */
export const MAX_WRITTEN = 200;

/**
 * The same detail however written: e-mail addresses in lower case, without spaces or line breaks and without a
 * "+tag" after the name ("name+news@…"); other details by their letters and digits, a phone number without its
 * "00" or "39" before it. A foreign number in its national form ("020 …") is not matched to its "+44" form.
 */
export function detailKey(value: string): string {
  const v = value.trim();
  if (v.includes("@")) {
    const e = v.replace(/\s+/g, "").toLowerCase();
    const at = e.lastIndexOf("@");
    return `${e.slice(0, at).replace(/\+.*$/, "")}${e.slice(at)}`;
  }
  let k = v.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  if (/^\d+$/.test(k)) {
    if (k.startsWith("00")) k = k.slice(2);
    if (k.length >= 11 && k.startsWith("39")) k = k.slice(2);
  }
  return k;
}

/** The details in what the visitor wrote or sent, and in the contact they left for a person (its e-mail and phone). */
export function detailsOf(texts: readonly string[], contact?: { email?: string | null; phone?: string | null } | null): VisitorDetails {
  const d: VisitorDetails = { keys: new Set(), written: new Map() };
  const add = (value: string, placeholder: string) => {
    const key = detailKey(value);
    if (key.length < 5) return;
    d.keys.add(key);
    // Each as written once (case aside), and no more than MAX_WRITTEN: the keys find the rest.
    const as = value.toLowerCase();
    if (d.written.size < MAX_WRITTEN || d.written.has(as)) d.written.set(as, placeholder);
  };
  for (const text of texts) for (const f of piiIn(text)) add(f.value, f.placeholder);
  if (contact?.email?.trim()) add(contact.email.trim(), PII_PLACEHOLDERS.email);
  if (contact?.phone?.trim()) add(contact.phone.trim(), PII_PLACEHOLDERS.phone);
  return d;
}

/**
 * `text` with each detail of `d` masked as redactPii masks it ("[email]", "[phone]"…), and the kinds masked: where
 * that masking finds a detail with the key of one of `d` (in Markdown, after "Tel."…), then each one as written. A
 * detail is masked whole, never inside a longer word or number.
 */
export function withoutVisitorData(text: string, d: VisitorDetails): { text: string; masked: PiiKind[] } {
  if (!d.keys.size) return { text, masked: [] };
  const r = redactOnly(text, (value) => d.keys.has(detailKey(value)), d.written);
  return { text: r.text, masked: [...new Set(r.found.map((f) => KIND_OF.get(f.placeholder) ?? "phone"))] };
}

/** What a run had from the page the visitor was on: the values of its attributes (the host's, about the visitor). */
type PageAttributes = Record<string, unknown> | null;

/**
 * The details the visitor of a conversation wrote or sent: their messages, the text of the files they attached, the
 * page attributes their runs had, the contact and message they left for a person, and what is remembered about them.
 * Null when the conversation is not there or is of a site the person does not work on.
 */
export async function visitorDetails(sql: Sql, tenantId: string, conversationId: string, actor: Pick<Actor, "widgetScope">): Promise<VisitorDetails | null> {
  const [conv] = await sql<{ widget_id: string; subject_id: string | null; handoff_contact: { email?: string | null; phone?: string | null; message?: string | null } | null }[]>`
    SELECT widget_id, subject_id, handoff_contact FROM conversations WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
  if (!conv || !seesSite(actor, conv.widget_id)) return null;
  const [said, files, pages, remembered] = await Promise.all([
    sql<{ content: string }[]>`SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user'`,
    sql<{ name: string | null; text: string | null }[]>`SELECT name, text FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId}`,
    sql<{ attributes: PageAttributes }[]>`
      SELECT context->'attributes' AS attributes FROM runs WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND context ? 'attributes'`,
    conv.subject_id ? sql<{ content: string }[]>`SELECT content FROM memories WHERE tenant_id = ${tenantId} AND subject_id = ${conv.subject_id}` : [],
  ]);
  const texts = [
    ...said.map((m) => m.content),
    ...files.flatMap((f) => [f.name ?? "", f.text ?? ""]),
    ...pages.flatMap((p) => Object.values(p.attributes ?? {}).filter((v): v is string => typeof v === "string")),
    conv.handoff_contact?.message ?? "",
    ...remembered.map((m) => m.content),
  ].filter(Boolean);
  return detailsOf(texts, conv.handoff_contact);
}

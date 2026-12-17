/**
 * What a visitor wrote about themselves, kept out of what the team saves from their conversation (a verified answer,
 * a test case): a reply often repeats the visitor's e-mail address or phone number ("we will write to you at …"), and
 * a verified answer is then given to everyone who asks something alike. Only details the visitor wrote are masked,
 * wherever they appear and however they are written ("+39 339 555 1234" for "3395551234"); an office's own phone
 * number or address in a reply, which comes from the knowledge, stays. A detail that is the organisation's own is never
 * the visitor's, even when they wrote it or sent it in a file (a town's form prints the office's phone): the hand-off
 * phone and e-mail of an assistant, and a detail found in the organisation's knowledge (not its verified answers).
 * The kinds are those redactPii masks: e-mail addresses, phone numbers, tax codes, IBANs, VAT and card numbers. Names,
 * postal addresses, dates of birth, document numbers and plates are not recognised, nor a number split over two
 * messages: the dialogs tell the team to check them.
 */
import { seesSite, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { PII_PLACEHOLDERS, piiIn, redactOnly } from "../lib/pii.js";
import { searchTokens } from "./tokenize.js";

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
/** How much of what a visitor wrote or sent is read for their details, in characters: of each file, and in all. */
export const MAX_FILE_TEXT = 20_000;
export const MAX_SCANNED = 500_000;
/** How many details, the first ones, are compared with the organisation's own; the others count as the visitor's. */
export const MAX_OWN_CHECKED = 200;
/** How many passages of the knowledge that may hold them are read for that. */
const MAX_OWN_PASSAGES = 500;

/** A date written with digits only ("16/12/2026", "2026-12-16"), as a contact's phone field may hold. */
function isDate(value: string): boolean {
  const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(value.trim());
  if (!m) return false;
  const [a, b, c] = [m[1]!, m[2]!, m[3]!];
  const year = (y: string) => y.length === 2 || (y.length === 4 && +y >= 1900 && +y <= 2100);
  const day = (d: string) => +d >= 1 && +d <= 31;
  const month = +b >= 1 && +b <= 12;
  return a.length === 4 ? year(a) && month && c.length <= 2 && day(c) : a.length <= 2 && day(a) && month && year(c);
}

/** A phone number that can be one: at least 6 digits, and not a date. */
const phoneLike = (value: string): boolean => value.replace(/\D/g, "").length >= 6 && !isDate(value);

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

/**
 * The details in the contact the visitor left for a person (its e-mail and phone) and in what they wrote or sent, in
 * that order, reading at most MAX_SCANNED characters of the texts. A phone number with fewer than 6 digits, or that
 * is a date, is not one.
 */
export function detailsOf(texts: readonly string[], contact?: { email?: string | null; phone?: string | null } | null): VisitorDetails {
  const d: VisitorDetails = { keys: new Set(), written: new Map() };
  const add = (value: string, placeholder: string) => {
    if (placeholder === PII_PLACEHOLDERS.phone && !phoneLike(value)) return;
    const key = detailKey(value);
    if (key.length < 5) return;
    d.keys.add(key);
    // Each as written once (case aside), and no more than MAX_WRITTEN: the keys find the rest.
    const as = value.toLowerCase();
    if (d.written.size < MAX_WRITTEN || d.written.has(as)) d.written.set(as, placeholder);
  };
  if (contact?.email?.trim()) add(contact.email.trim(), PII_PLACEHOLDERS.email);
  if (contact?.phone?.trim()) add(contact.phone.trim(), PII_PLACEHOLDERS.phone);
  let left = MAX_SCANNED;
  for (const text of texts) {
    if (left <= 0) break;
    const read = text.length > left ? text.slice(0, left) : text;
    left -= read.length;
    for (const f of piiIn(read)) add(f.value, f.placeholder);
  }
  return d;
}

/**
 * The words a passage holding `key` is found by, as a full-text query: an e-mail address's words in a row; another
 * detail whole, or as a group of its first characters and one of its last (a number written in groups, "06 1234 5678").
 */
function ownQuery(key: string): string {
  const q = (w: string) => `'${w.replace(/'/g, "''")}'`;
  if (key.includes("@")) {
    const words = searchTokens(key);
    return words.length ? `(${words.map(q).join(" <-> ")})` : "";
  }
  const k = key.toLowerCase();
  if (!/^[\p{L}\p{N}]+$/u.test(k)) return "";
  const firsts = Array.from({ length: k.length - 2 }, (_, i) => k.slice(0, i + 2));
  const lasts = Array.from({ length: k.length - 3 }, (_, i) => k.slice(i + 1)).filter((x) => x.length >= 3);
  return firsts.length && lasts.length ? `(${q(k)} | ((${firsts.map(q).join(" | ")}) & (${lasts.map(q).join(" | ")})))` : `(${q(k)})`;
}

/**
 * Which of `keys` are the organisation's own: the hand-off phone or e-mail of one of its assistants, or a detail of a
 * passage of its knowledge (pages, documents, API items; not verified answers, which a person may have typed from a
 * conversation, nor suggested questions). One query over the full-text index for all of them, the passages it finds
 * read as redactPii reads a text.
 */
export async function ownDetails(sql: Sql, tenantId: string, keys: readonly string[]): Promise<Set<string>> {
  const own = new Set<string>();
  if (!keys.length) return own;
  const wanted = new Set(keys);
  const mark = (value: string | null | undefined) => {
    const k = value ? detailKey(value) : "";
    if (wanted.has(k)) own.add(k);
  };
  const contacts = await sql<{ phone: string | null; email: string | null }[]>`
    SELECT handoff->>'phone' AS phone, handoff->>'email' AS email FROM assistants
    WHERE tenant_id = ${tenantId} AND (handoff ? 'phone' OR handoff ? 'email')`;
  for (const c of contacts) {
    mark(c.phone);
    mark(c.email);
  }
  const query = keys.map(ownQuery).filter(Boolean).join(" | ");
  if (!query) return own;
  const passages = await sql<{ content: string }[]>`
    SELECT c.content FROM chunks c JOIN knowledge_sources s ON s.id = c.source_id
    WHERE c.tenant_id = ${tenantId} AND s.type NOT IN ('answers', 'suggestions') AND c.tsv @@ to_tsquery('simple', ${query})
    LIMIT ${MAX_OWN_PASSAGES}`;
  for (const p of passages) for (const f of piiIn(p.content)) mark(f.value);
  return own;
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
 * The details the visitor of a conversation wrote or sent: the contact and message they left for a person, their
 * messages (oldest first), the text of the files they attached (the first MAX_FILE_TEXT characters of each), the page
 * attributes their runs had, and what is remembered about them: by every site for a person who sees every site, else
 * only what was learned in a conversation on this one (memories belong to the user across the organisation). The
 * organisation's own details are left out (ownDetails). Null when the conversation is not there or is of a site the
 * person does not work on.
 */
export async function visitorDetails(sql: Sql, tenantId: string, conversationId: string, actor: Pick<Actor, "widgetScope">): Promise<VisitorDetails | null> {
  const [conv] = await sql<{ widget_id: string; subject_id: string | null; handoff_contact: { email?: string | null; phone?: string | null; message?: string | null } | null }[]>`
    SELECT widget_id, subject_id, handoff_contact FROM conversations WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
  if (!conv || !seesSite(actor, conv.widget_id)) return null;
  const [said, files, pages, remembered] = await Promise.all([
    sql<{ content: string }[]>`
      SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user' ORDER BY created_at, id`,
    sql<{ name: string | null; text: string | null }[]>`
      SELECT name, left(text, ${MAX_FILE_TEXT}) AS text FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId}
      ORDER BY created_at, id`,
    sql<{ attributes: PageAttributes }[]>`
      SELECT context->'attributes' AS attributes FROM runs WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND context ? 'attributes'
      ORDER BY created_at, id`,
    !conv.subject_id
      ? []
      : actor.widgetScope
        ? sql<{ content: string }[]>`
            SELECT m.content FROM memories m JOIN conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
            WHERE m.tenant_id = ${tenantId} AND m.subject_id = ${conv.subject_id} AND c.widget_id = ${conv.widget_id} ORDER BY m.created_at, m.id`
        : sql<{ content: string }[]>`SELECT content FROM memories WHERE tenant_id = ${tenantId} AND subject_id = ${conv.subject_id} ORDER BY created_at, id`,
  ]);
  const texts = [
    conv.handoff_contact?.message ?? "",
    ...said.map((m) => m.content),
    ...files.flatMap((f) => [f.name ?? "", f.text ?? ""]),
    ...pages.flatMap((p) => Object.values(p.attributes ?? {}).filter((v): v is string => typeof v === "string")),
    ...remembered.map((m) => m.content),
  ].filter(Boolean);
  const d = detailsOf(texts, conv.handoff_contact);
  const own = await ownDetails(sql, tenantId, [...d.keys].slice(0, MAX_OWN_CHECKED));
  if (own.size) {
    for (const k of own) d.keys.delete(k);
    for (const value of [...d.written.keys()]) if (own.has(detailKey(value))) d.written.delete(value);
  }
  return d;
}

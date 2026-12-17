/**
 * What a visitor wrote about themselves, kept out of what the team saves from their conversation (a verified answer,
 * a test case): a reply often repeats the visitor's e-mail address or phone number ("we will write to you at …"), and
 * a verified answer is then given to everyone who asks something alike. Only details the visitor wrote are masked,
 * wherever they appear and however they are written ("+39 339 555 1234" for "3395551234"); an office's own phone
 * number or address in a reply, which comes from the knowledge, stays. Everything the assistant itself can read about
 * the visitor is read, whoever asks: what limits a person is what they may open, never what is masked. A detail that is
 * public and the organisation's own is never the visitor's, even when they wrote it or sent it in a file (a town's form
 * prints the office's phone): the hand-off phone and e-mail of an assistant, and a phone, e-mail, IBAN or VAT number
 * (an entity's 11-digit tax code) in a passage anyone may read of a source the conversation's assistant uses. A
 * person's tax code or a card number, which no office publishes about itself, is masked wherever it comes from: the
 * assistant also reads pictures and what actions and MCP tools return, which are not kept to compare with.
 * The kinds are those redactPii masks: e-mail addresses, phone numbers, tax codes, IBANs, VAT and card numbers, also
 * written with other spaces and dashes, full-width or invisible characters or the digits of another script. Names,
 * postal addresses, dates of birth, document numbers and plates are not recognised (the dialogs tell the team to check
 * them), nor a number split over two messages; the dialogs say when the assistant read pictures or results of actions.
 */
import { createHash } from "node:crypto";
import { ACCESS_PUBLIC } from "@m-ai-a/protocol";
import { FILE_TEXT_MAX_CHARS } from "../attachments/attachments.js";
import { seesSite, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { INVISIBLE, PII_PLACEHOLDERS, piiIn, plainForm, plainView, redactOnly } from "../lib/pii.js";
import type { RateLimiter } from "../lib/rateLimit.js";
import { FORGET_TOOL, REMEMBER_TOOL } from "../memory/memories.js";
import { PLAYBOOK_TOOL } from "../playbooks/playbooks.js";
import { LAW_TOOL } from "../runs/lawArticles.js";
import { OFFICIAL_TOOL } from "../runs/officialSearch.js";
import { SOURCE_PAGE_TOOL } from "../runs/pageTools.js";
import { HANDOFF_TOOL, SEARCH_TOOL } from "../runs/tools.js";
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
  /** Not everything was read (MAX_SCANNED): the dialog says the conversation was too long to check in full. */
  partial: boolean;
  /** What the assistant read that is not kept to compare with: pictures, what actions and MCP tools returned. */
  unchecked: Unchecked[];
}
/** `images`: the visitor sent pictures; `actions`: the assistant called an action or an MCP tool. */
export type Unchecked = "images" | "actions";

/** How many details are also searched as written: a search per text, whatever a visitor sends. */
export const MAX_WRITTEN = 200;
/**
 * How much of what a visitor wrote or sent is read for their details, in characters: each file as a model reads it
 * (FILE_TEXT_MAX_CHARS), and in all. The contact, the page and the memories come first, then the messages, then what
 * page tools returned and the files, so a long conversation leaves out its last files first.
 */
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

/** A phone number that can be one: at least 6 digits (of any script), and not a date. */
const phoneLike = (value: string): boolean => {
  const v = plainForm(value);
  return v.replace(/\D/g, "").length >= 6 && !isDate(v);
};

/**
 * The same detail however written: without invisible characters, full-width and other look-alike characters and the
 * digits of every script as their plain form (plainForm), e-mail addresses in lower case, without spaces or line breaks
 * and without a "+tag" after the name ("name+news@…"); other details by their letters and digits, a phone number
 * without its "00" or "39" before it. A foreign number in its national form ("020 …") is not matched to its "+44" form.
 */
export function detailKey(value: string): string {
  const v = plainForm(value).trim();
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
 * The keys a detail is compared by: its detailKey and, for an e-mail address with an invisible character before the
 * "@", the key of what follows each such character, which may also stand between a word and the address.
 */
function detailKeys(value: string): string[] {
  const keys = [detailKey(value)];
  const at = Math.max(value.lastIndexOf("@"), value.lastIndexOf("\uFF20"));
  for (const m of value.matchAll(INVISIBLE)) if (m.index < at) keys.push(detailKey(value.slice(m.index + m[0].length)));
  return keys;
}

/**
 * The details in the contact the visitor left for a person (its e-mail and phone) and in what they wrote or sent, in
 * that order, reading at most MAX_SCANNED characters of the texts (`partial` when some were left). A phone number with
 * fewer than 6 digits, or that is a date, is not one.
 */
export function detailsOf(texts: readonly string[], contact?: { email?: string | null; phone?: string | null } | null): VisitorDetails {
  const d: VisitorDetails = { keys: new Set(), written: new Map(), partial: false, unchecked: [] };
  const add = (value: string, placeholder: string) => {
    if (placeholder === PII_PLACEHOLDERS.phone && !phoneLike(value)) return;
    const keys = detailKeys(value).filter((k) => k.length >= 5);
    if (!keys.length) return;
    for (const k of keys) d.keys.add(k);
    // Each as written once (case aside, without invisible characters), and no more than MAX_WRITTEN: the keys find the rest.
    const as = value.replace(INVISIBLE, "").toLowerCase();
    if (d.written.size < MAX_WRITTEN || d.written.has(as)) d.written.set(as, placeholder);
  };
  if (contact?.email?.trim()) add(contact.email.trim(), PII_PLACEHOLDERS.email);
  if (contact?.phone?.trim()) add(contact.phone.trim(), PII_PLACEHOLDERS.phone);
  let left = MAX_SCANNED;
  for (const text of texts) {
    if (!text) continue;
    if (left <= 0) {
      d.partial = true;
      break;
    }
    const read = text.length > left ? text.slice(0, left) : text;
    if (read.length < text.length) d.partial = true;
    left -= read.length;
    // Look-alike characters as plain ones ("𝟑", "①", "﹫"): what the patterns find is compared, not replaced.
    for (const f of piiIn(read.normalize("NFKC"))) add(f.value, f.placeholder);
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

/** The kinds an office publishes about itself: never a person's tax code or a card number. */
const OWN_KINDS = new Set<string>([PII_PLACEHOLDERS.email, PII_PLACEHOLDERS.phone, PII_PLACEHOLDERS.iban, PII_PLACEHOLDERS.vat]);
/** The other kinds: in a text saved from a conversation, never the office's, so masked whoever wrote them. */
const NEVER_OWN = new Set<string>(Object.values(PII_PLACEHOLDERS).filter((p) => !OWN_KINDS.has(p)));

/**
 * Which of `keys` are the organisation's own and public: the hand-off phone or e-mail of one of its assistants, or a
 * phone, e-mail, IBAN or VAT number in a passage anyone may read (`public`) of a source `assistantId` uses (pages,
 * documents, API items; not verified answers, which a person may have typed from a conversation, nor suggested
 * questions), as for suggested questions. One query over the full-text index for all of them, the passages it finds
 * read as redactPii reads a text.
 */
export async function ownDetails(sql: Sql, tenantId: string, assistantId: string, keys: readonly string[]): Promise<Set<string>> {
  const own = new Set<string>();
  if (!keys.length) return own;
  const wanted = new Set(keys);
  const mark = (value: string | null | undefined) => {
    const k = value ? detailKey(value) : "";
    if (wanted.has(k)) own.add(k);
  };
  const [assistant] = await sql<{ source_ids: string[] }[]>`SELECT source_ids FROM assistants WHERE tenant_id = ${tenantId} AND id = ${assistantId}`;
  const contacts = await sql<{ phone: string | null; email: string | null }[]>`
    SELECT handoff->>'phone' AS phone, handoff->>'email' AS email FROM assistants
    WHERE tenant_id = ${tenantId} AND (handoff ? 'phone' OR handoff ? 'email')`;
  for (const c of contacts) {
    mark(c.phone);
    mark(c.email);
  }
  const query = keys.map(ownQuery).filter(Boolean).join(" | ");
  if (!query || !assistant?.source_ids.length) return own;
  const passages = await sql<{ content: string }[]>`
    SELECT c.content FROM chunks c JOIN knowledge_sources s ON s.id = c.source_id AND s.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId} AND c.source_id = ANY(${assistant.source_ids}) AND ${ACCESS_PUBLIC} = ANY(c.access)
      AND s.type NOT IN ('answers', 'suggestions') AND c.tsv @@ to_tsquery('simple', ${query})
    LIMIT ${MAX_OWN_PASSAGES}`;
  for (const p of passages) for (const f of piiIn(p.content)) if (OWN_KINDS.has(f.placeholder)) mark(f.value);
  return own;
}

/**
 * `text` with each detail of `d` masked as redactPii masks it ("[email]", "[phone]"…), and the kinds masked: where
 * that masking finds a detail with the key of one of `d` (in Markdown, after "Tel."…), then each one as written. A
 * detail is masked whole, never inside a longer word or number. A tax code or a card number is masked whoever wrote
 * it (NEVER_OWN).
 */
export function withoutVisitorData(text: string, d: VisitorDetails): { text: string; masked: PiiKind[] } {
  const r = redactOnly(text, (value, placeholder) => NEVER_OWN.has(placeholder) || detailKeys(value).some((k) => d.keys.has(k)), d.written);
  return { text: r.text, masked: [...new Set(r.found.map((f) => KIND_OF.get(f.placeholder) ?? "phone"))] };
}

/**
 * How many details one check compares with the visitor's, in all its texts (the question and answer of a verified
 * answer, the texts of a test case): with more, every one is masked, whoever wrote it, so that many guesses sent at
 * once tell nothing about which the visitor wrote.
 */
export const MAX_COMPARED = 20;
/** Six or more digits with spaces, dots, dashes, slashes or brackets between them, standing whole. */
const DIGIT_RUN = /(?<![\p{L}\p{N}])\+?\(?\d(?:[ ()./-]{0,2}\d){5,}\)?(?![\p{L}\p{N}])/gu;

/**
 * `text` with every detail masked: what redactPii masks, and each other run of six or more digits that is not a date
 * (a number written where redactPii takes it for something else, as a detail written by the visitor can be); how many.
 */
function everyDetailMasked(text: string): { text: string; masked: PiiKind[]; count: number } {
  const r = redactOnly(text, () => true);
  const kinds = r.found.map((f) => KIND_OF.get(f.placeholder) ?? "phone");
  let out = "";
  let last = 0;
  for (const m of plainView(r.text).matchAll(DIGIT_RUN)) {
    const value = r.text.slice(m.index, m.index + m[0].length);
    if (!phoneLike(value)) continue;
    out += r.text.slice(last, m.index) + PII_PLACEHOLDERS.phone;
    last = m.index + m[0].length;
    kinds.push("phone");
  }
  return { text: out + r.text.slice(last), masked: [...new Set(kinds)], count: kinds.length };
}

/**
 * The texts of one check, each without the visitor's details (withoutVisitorData), and the kinds masked; when they hold
 * more than MAX_COMPARED details in all, each with every detail masked (everyDetailMasked, `everyDetail`): what is
 * masked then is the same whoever the visitor is.
 */
export function withoutVisitorDataIn(texts: readonly string[], d: VisitorDetails): { texts: string[]; masked: PiiKind[]; everyDetail: boolean } {
  const all = texts.map(everyDetailMasked);
  const everyDetail = all.reduce((n, x) => n + x.count, 0) > MAX_COMPARED;
  const out = everyDetail ? all : texts.map((t) => withoutVisitorData(t, d));
  return { texts: out.map((o) => o.text), masked: [...new Set(out.flatMap((o) => o.masked))], everyDetail };
}

/**
 * Checks of what is masked when saving from a conversation, per person per minute: a dialog asks once when it opens
 * and once on saving, then saves. Each reads the whole conversation and tells which details the assistant knows of
 * the visitor, as does a save and each test case sent with the conversation.
 */
export const VISITOR_DATA_CHECKS_PER_MINUTE = 20;
/** Counts `n` checks by `actorId` (a person or an API key), before anything is read; 429 past the limit. */
export async function countVisitorDataChecks(limiter: RateLimiter, tenantId: string, actorId: string, n = 1): Promise<void> {
  for (let i = 0; i < n; i++) await limiter.hit(`visitor-data:person:${tenantId}:${actorId}`, VISITOR_DATA_CHECKS_PER_MINUTE, 60);
}

/** The tools whose results come from the knowledge, the team's settings, what is remembered or public official sites (official searches, law texts): none is the visitor's. */
const BUILT_IN_TOOLS = [SEARCH_TOOL, SOURCE_PAGE_TOOL, HANDOFF_TOOL, PLAYBOOK_TOOL, REMEMBER_TOOL, FORGET_TOOL, OFFICIAL_TOOL, LAW_TOOL];

/**
 * The details found in the same texts, kept a while: a dialog asks once when it opens and again on saving, and reading
 * a long conversation takes most of a second. Keyed by a hash of the texts and contact, so a new message, file or
 * memory is a new key; a few entries, each for minutes, in this server's memory only.
 */
const DETAILS_KEPT = 32;
const DETAILS_FOR_MS = 10 * 60_000;
export const detailsCache = new Map<string, { at: number; d: VisitorDetails }>();
function cachedDetailsOf(texts: readonly string[], contact: Parameters<typeof detailsOf>[1]): VisitorDetails {
  const h = createHash("sha256");
  for (const v of [contact?.email ?? "", contact?.phone ?? "", ...texts]) h.update(`${v.length}:`).update(v);
  const key = h.digest("base64url");
  const now = Date.now();
  let hit = detailsCache.get(key);
  if (hit && now - hit.at > DETAILS_FOR_MS) hit = undefined;
  detailsCache.delete(key);
  const d = hit?.d ?? detailsOf(texts, contact);
  detailsCache.set(key, { at: hit?.at ?? now, d });
  for (const k of detailsCache.keys()) {
    if (detailsCache.size <= DETAILS_KEPT) break;
    detailsCache.delete(k);
  }
  // A copy: the caller takes out the organisation's own details.
  return { keys: new Set(d.keys), written: new Map(d.written), partial: d.partial, unchecked: [...d.unchecked] };
}

/** What a run had from the page the visitor was on (the host's, about the visitor): its address, title and attributes. */
type Page = { url?: unknown; title?: unknown; attributes?: Record<string, unknown> | null } | null;
/** The texts of a value a page sent (an attribute, what a page tool returned), however nested. */
const textsOf = (v: unknown): string[] =>
  typeof v === "string" ? [v] : typeof v === "number" ? [String(v)] : Array.isArray(v) ? v.flatMap(textsOf) : v && typeof v === "object" ? Object.values(v).flatMap(textsOf) : [];

/**
 * The details of the visitor of a conversation in all the assistant can read about them, whoever asks: the contact and
 * message they left for a person, the page their runs had (address, title, attributes), what is remembered about them
 * (the user's memories in the organisation, as the assistant reads them on every site), their messages, what page
 * tools returned and the text of the files they attached, in that order and each oldest first, each text once, at
 * most MAX_SCANNED characters (`partial` when more). The organisation's own public details are left out (ownDetails).
 * `unchecked` names what the assistant read that is not kept: pictures the visitor sent, and results of actions and
 * MCP tools (a call the visitor declined returned nothing; a page tool's result is read). Null when the conversation
 * is not there or is of a site the person does not work on.
 */
export async function visitorDetails(sql: Sql, tenantId: string, conversationId: string, actor: Pick<Actor, "widgetScope">): Promise<VisitorDetails | null> {
  const [conv] = await sql<
    { widget_id: string; assistant_id: string; subject_id: string | null; handoff_contact: { email?: string | null; phone?: string | null; message?: string | null } | null }[]
  >`SELECT widget_id, assistant_id, subject_id, handoff_contact FROM conversations WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
  if (!conv || !seesSite(actor, conv.widget_id)) return null;
  // Masking reads every source the assistant itself can use, whoever asks: narrow who sees (which conversations a
  // person can open), never what gets masked. A detail it repeated from any of these is otherwise saved in the clear.
  const [pages, remembered, said, returned, files, [notKept]] = await Promise.all([
    sql<{ page: Page }[]>`
      SELECT context AS page FROM runs WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND context IS NOT NULL ORDER BY created_at, id`,
    conv.subject_id
      ? sql<{ content: string }[]>`SELECT content FROM memories WHERE tenant_id = ${tenantId} AND subject_id = ${conv.subject_id} ORDER BY created_at, id`
      : [],
    sql<{ content: string }[]>`
      SELECT content FROM messages WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND role = 'user' ORDER BY created_at, id`,
    sql<{ output: unknown }[]>`
      SELECT i.data->'output' AS output FROM run_inputs i JOIN runs r ON r.id = i.run_id
      WHERE r.tenant_id = ${tenantId} AND r.conversation_id = ${conversationId} ORDER BY i.created_at, i.call_id`,
    // The files up to what is read in all; the others only count, to say the conversation was not read in full.
    sql<{ name: string | null; text: string | null; files: number }[]>`
      SELECT name, text, files FROM (
        SELECT name, left(text, ${FILE_TEXT_MAX_CHARS}) AS text, created_at, id, count(*) OVER () AS files,
          coalesce(sum(length(left(text, ${FILE_TEXT_MAX_CHARS}))) OVER (ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS read_before
        FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId}) a
      WHERE read_before < ${MAX_SCANNED} ORDER BY created_at, id`,
    // Pictures, and the tools called other than the built-in ones and the page's in the same run (whose results are in
    // run_inputs): a name is one tool within a run, an action in one run may share a page tool's name in another.
    sql<{ images: boolean; tools: string[] }[]>`
      SELECT EXISTS (SELECT 1 FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND media_type LIKE 'image/%') AS images,
        ARRAY(
          SELECT t->>'name' FROM messages m, jsonb_array_elements(m.tool_calls) t
          WHERE m.tenant_id = ${tenantId} AND m.conversation_id = ${conversationId} AND jsonb_array_length(m.tool_calls) > 0
            AND NOT coalesce((t->>'declined')::boolean, false) AND NOT (t->>'name' = ANY(${BUILT_IN_TOOLS}))
            AND NOT EXISTS (
              SELECT 1 FROM runs r JOIN run_events e ON e.run_id = r.id
              WHERE r.tenant_id = ${tenantId} AND r.conversation_id = ${conversationId} AND r.assistant_message_id = m.id
                AND e.type = 'tool.input_required' AND e.data->>'kind' = 'client' AND e.data->>'name' = t->>'name')
        ) AS tools`,
  ]);
  // Each text once: a page's attributes come again with every question.
  const texts = new Set(
    [
      conv.handoff_contact?.message ?? "",
      ...pages.flatMap((p) => [...textsOf(p.page?.url), ...textsOf(p.page?.title), ...textsOf(p.page?.attributes)]),
      ...remembered.map((m) => m.content),
      ...said.map((m) => m.content),
      ...returned.flatMap((r) => textsOf(r.output)),
      ...files.flatMap((f) => [f.name ?? "", f.text ?? ""]),
    ].filter(Boolean),
  );
  const d = cachedDetailsOf([...texts], conv.handoff_contact);
  if (files.length && Number(files[0]!.files) > files.length) d.partial = true;
  if (notKept?.images) d.unchecked.push("images");
  if (notKept?.tools.length) d.unchecked.push("actions");
  const own = await ownDetails(sql, tenantId, conv.assistant_id, [...d.keys].slice(0, MAX_OWN_CHECKED));
  if (own.size) {
    for (const k of own) d.keys.delete(k);
    for (const value of [...d.written.keys()]) if (own.has(detailKey(value))) d.written.delete(value);
  }
  return d;
}

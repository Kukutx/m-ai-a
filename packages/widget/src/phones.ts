/**
 * Phone numbers in answers: which numbers a tap may call, and what a link to call shows. A number is called only as it is
 * shown, and a number that may be something else (a date, hours, a count, a case number, a price, a piece of an address
 * or a link) stays text: when unsure, no link. No lookbehind (Safari before 16.4 cannot read it), no at() or hasOwn.
 */

/**
 * A word or sign that names the number right after it as one to call, in the widget's languages: nouns and verbs, not
 * adjectives or plurals of calls ("telefonico", "chiamate", "telefonate"), which head hours, counts and codes. Words
 * written with spaces need a non-letter before them; Chinese and Japanese words and the signs do not.
 */
const PHONE_WORD =
  /(?:^|[^\p{L}])(?:tel|telefon[oi]?|telefonare|telefonaci|telefonando|telefone|tel\u00e9fono|t\u00e9l|t\u00e9l\u00e9phone|telephone|phone|cell|cellulare|cellulari|centralino|chiama|chiamare|chiamaci|chiamando|call|appelez|appeler|llame|llama|llamar|ll\u00e1menos|anrufen|rufnummer|ligue|num[e\u00e9]ro verde|num\u00e9ro vert|(?:numero|recapit[oi]|contatt[oi])\s+telefonic[oi]|whatsapp|\u0442\u0435\u043b|\u0442\u0435\u043b\u0435\u0444\u043e\u043d|\u0647\u0627\u062a\u0641)(?!\p{L})|\u7535\u8bdd|\u96fb\u8a71|[\u260e\u{1f4de}\u{1f4f1}]/giu;
/** Cue words that also head a label of their own ("Telefono ufficio: …", "Centralino Comune: …"). */
const PHONE_NOUN = /^(?:tel|telefono|telefon|telefone|tel\u00e9fono|t\u00e9l\u00e9phone|telephone|phone|cell|cellulare|centralino)$/iu;
/** What may stand between a cue and its number: signs, an article, the word "number" ("Tel.: ", "chiama il numero ", "l'"). */
const GAP =
  /^[\s:.*_\-\u2013\ufe0f\uff1a]*(?:(?:il|al|allo|lo|the|at|on|el|au|am|unter|ao|no)\s+|(?:l|all)['\u2019])?(?:(?:num[e\u00e9]ro|n\u00famero|number|nummer)[\s:.]*)?$/iu;
/** After a cue noun, one or two words and a colon ("Telefono ufficio: ", "Centralino Comune di …: " is three, no). */
const LABEL_GAP = /^[\s.]*(?:[\p{L}'\u2019]+[ \u00a0]+)?[\p{L}'\u2019]+[ \u00a0]*[:\uff1a][ \u00a0]*$/u;
/** "al numero", "il numero" right before it: a phone number only when it looks like one (0…, 3…, 80…), in groups. */
const NUMBER_WORD = /(?:^|[^\p{L}])(?:al|allo|il|lo|the|at|au|el|am|ao)\s+(?:num[e\u00e9]ro|n\u00famero|number|nummer)[\s:]{1,3}$/iu;
/** Words that say a number is something else: a fax, a tax, case, record or account number, hours. */
const NOT_PHONE =
  /(?:^|[^\p{L}])(?:fax|p\.?\s?iva|iva|vat|c\.?f|codice|cod|pin|fiscal\p{L}*|prot(?:ocollo)?|pratica|fattura|invoice|iban|cap|n|nr|n\u00b0|conto|matricola|orari?o?|ore)(?!\p{L})/iu;
/** Shaped like a date, a time range, years, or a number and its year ("12345-2026", "2016/679"): never a phone number. */
const NOT_PHONE_SHAPE =
  /^(?:(?:19|20)\d\d[/-]\d+|\d{1,2}([ \u00a0/-])\d{1,2}\1(?:19|20)?\d\d|(?:19|20)\d\d([/-])\d{1,2}\2\d{1,2}|(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:[01]\d|2[0-3])[0-5]\d-(?:[01]\d|2[0-3])[0-5]\d|(?:(?:19|20)\d\d[ \u00a0/-]?)+|.*[/-](?:19|20)\d\d)$/;
/** Grouped like a quantity ("1 000 000"): a toll-free number has this shape too ("800 000 000", "803 000"). */
const QUANTITY = /^[1-9]\d{0,2}(?:[ \u00a0]\d{3})+$/;
const TOLL_FREE = /^80[0-3](?:[ \u00a0]\d{3}){1,2}$/;
/** Glued to what follows: letters, digits, an address, money or markup sign, a decimal part, a time; or more digits. */
const GLUED_AFTER = /^(?:[.,:]?[\p{L}\p{N}_@/+\-\u20ac$\u00a3%=&#<\uE000]|[.,:]\d|\s*[-\u2013]\s*\d|\s+\d)/u;
/** A currency after it or before it. */
const MONEY_AFTER = /^\s*(?:[\u20ac$\u00a3]|eur(?:o|os)?|usd|chf|gbp|dollar\p{L}*|franc\p{L}*)(?!\p{L})/iu;
const MONEY_BEFORE = /(?:[\u20ac$\u00a3]|(?:^|[^\p{L}])(?:eur|euro|usd|chf|gbp))\s*$/iu;
/** Words that join two numbers of one list ("035 000000 / 035 000001", "800 000 000 oppure 333 0000000"). */
export const LIST_GAP = /^\s*(?:[/,]|o|oppure|or|e|and|y|ou|oder)\s*$/iu;
const LIST_WORD = /^\s*(?:o|oppure|or|e|and|y|ou|oder)(?!\p{L})/iu;

/**
 * How the end of `before` names a number right after it: 2 a cue word and only signs, an article or "numero" after it;
 * 1 a cue noun with a word or two and a colon after it; 0 nothing, or a word of another number or of hours in the same
 * clause before the cue ("Codice telefono", "Orari: tel.").
 */
function cueOf(before: string): number {
  const b = before.slice(-48);
  let m: RegExpMatchArray | null = null;
  for (const x of b.matchAll(PHONE_WORD)) m = x;
  if (!m) return 0;
  const start = m.index!;
  const clause = `${b.slice(Math.max(0, start - 24), start)} `.split(/[.;,!?]\s|\n/).pop()!;
  if (NOT_PHONE.test(clause)) return 0;
  const gap = b.slice(start + m[0].length);
  if (GAP.test(gap)) return 2;
  return PHONE_NOUN.test(m[0].replace(/^[^\p{L}]/u, "")) && LABEL_GAP.test(gap) && !NOT_PHONE.test(gap) ? 1 : 0;
}

/** Whether a table's column heading names phone numbers ("Telefono", not "Fax", "Tel./Fax" or "Orari telefonici"). */
export const phoneColumn = (heading: string): boolean => cueOf(heading) > 0 && !/fax|orar/i.test(heading);

/** Whether `before` (the text right before a number) names it as a phone number (see cueOf). */
export const cuedBy = (before: string): boolean => cueOf(before) > 0;

/**
 * Whether the bare number `text.slice(at, end)` is one to call. `text` may go on past what is rendered (the next line,
 * what follows an emphasis), so that a number cut there is seen whole.
 *
 * It stands alone: nothing glued before or after it, no currency, not after a closing parenthesis, another number or a
 * number and a dash. It has the digits of one: 6 to 12, or 8 to 15 with a leading +. It has no shape of something else:
 * a date, hours, years, a number and its year, an extension, an hour or a count after it.
 *
 * Then something names it, checked in this order:
 * - a cue word right before it (see cueOf);
 * - no word of another number before it;
 * - `prev`, the number before it in a list, of the same kind (same first digit or +, about as many digits);
 * - `cue` (a table column named by a phone word, or the words before emphasis around it), with a phone shape of its own
 *   and as the first number there;
 * - a leading + with a country code;
 * - "al numero" with a number that looks like one.
 */
export function isPhone(text: string, at: number, end: number, cue: boolean, prev: string | null): boolean {
  const n = text.slice(at, end);
  const before = text.slice(Math.max(0, at - 48), at);
  const after = text.slice(end, end + 12).replace(/^[*_]+/, "");
  const plus = n[0] === "+";
  const bare = n.replace(/^\+/, "");
  const digits = bare.replace(/\D/g, "").length;
  const groups = bare.split(/[ \u00a0/-]/);
  const tail = groups[groups.length - 1]!;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  if (digits < (plus ? 8 : 6) || digits > (plus ? 15 : 12)) return false;
  if (!/(?:^|[\s:\uff1a]|(?:^|[^\p{L}])(?:l|all|dell|nell)['\u2019])$/u.test(before) || /[\d)][\s\u00a0:\uff1a]*(?:[-\u2013][\s\u00a0]*)?$/.test(before)) return false;
  if (GLUED_AFTER.test(after) || MONEY_AFTER.test(after) || MONEY_BEFORE.test(before) || NOT_PHONE_SHAPE.test(bare)) return false;
  if (groups.length > 1) {
    // Hours ("9-12/14-17"): groups of one or two digits with a dash or a slash.
    if (/[/-]/.test(bare) && groups.every((g) => g.length <= 2)) return false;
    // An hour, an extension or a count at its end ("035 000000-12", "800 000 000 24 ore su 24", "035 000000 365 giorni").
    // A short last group with a word after it, and enough digits before it for a number of its own: a count ("… 100 posti").
    const counted = /^\s+\p{L}/u.test(after) && (tail.length <= 2 || (tail.length <= 3 && digits - tail.length >= (plus ? 11 : 9)));
    if (counted || (tail.length <= 2 && groups.some((g) => g.length >= 4)) || groups.slice(0, -1).some((g) => g.length >= 5 && tail.length < g.length)) return false;
  }
  const how = cueOf(line);
  const word = /^\s*\p{Ll}/u.test(after) && !LIST_WORD.test(after);
  // Grouped like a quantity: only right after its cue word or "al numero", with no word after it; toll-free numbers apart.
  if (QUANTITY.test(bare) && !TOLL_FREE.test(bare) && (!(how === 2 || NUMBER_WORD.test(line)) || word)) return false;
  if (how) return true;
  if (NOT_PHONE.test(line)) return false;
  if (prev !== null) return prev[0] === n[0] && Math.abs(prev.replace(/\D/g, "").length - digits) <= 1;
  if (cue) return !/\d/.test(line) && /^(?:\+|[038])/.test(n);
  if (plus) return (/^\+\d{1,3}[ \u00a0/-]/.test(n) || digits >= 9) && !word;
  return NUMBER_WORD.test(line) && groups.length > 1 && digits >= 8 && /^(?:0\d|3\d\d|80\d)/.test(bare);
}

/** A number written in a national form: "+39 035…" is "035…" in Italy, "+378 0549…" is "0549…" in San Marino. */
const national = (n: string) => (n.startsWith("+39") ? n.slice(3) : n.startsWith("+3780549") ? n.slice(4) : n);

/**
 * The destination of an explicit link to call: `tel:` and an optional + with 6 to 15 digits, visual separators (- . ( ))
 * dropped. Nothing else: no parameters, letters, codes or escapes, which a dialer may run.
 */
export function telUrl(raw: string): string | null {
  const m = /^tel:(\+?[\d.()-]+)$/i.exec(raw.trim());
  const n = m ? m[1]!.replace(/[.()-]/g, "") : "";
  return /^\+?\d{6,15}$/.test(n) ? `tel:${n}` : null;
}

/** A link's text that is only a number written like a phone number: 6 digits or more, of any script; no date, years or amount. */
export function phoneLike(label: string): boolean {
  const t = label.replace(/[*_]/g, "").trim();
  return /^\+?\p{N}[\p{N} \u00a0().\/-]*$/u.test(t) && (t.match(/\p{N}/gu) ?? []).length >= 6 && !NOT_PHONE_SHAPE.test(t.replace(/^\+/, "")) && !/^[1-9]\d{0,2}(?:[ .\u00a0]\d{3})+$/.test(t);
}

/**
 * Whether a link to call (`href` from telUrl) may show `label`: a label with no digit (the dialer shows the number), or
 * one whose digits are those of the number called, the same or in the same country's national form. Digits of another
 * script than 0-9 never pass: what they show cannot be compared.
 */
export function telLabelHonest(label: string, href: string): boolean {
  if (/(?![0-9])\p{N}/u.test(label)) return false;
  const digits = label.replace(/\D/g, "");
  if (!digits) return true;
  const shown = (/\+\s*\d/.test(label) ? "+" : "") + digits;
  const called = href.slice(4);
  return shown === called || national(shown) === national(called);
}

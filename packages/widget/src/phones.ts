/**
 * Phone numbers in answers: which numbers a tap may call, and what a link to call shows. A number is called only as it is
 * shown, and a number that may be something else (a date, a time, a case number, a price, a piece of an address or a
 * link) stays text. No lookbehind: Safari before 16.4 cannot read it.
 */

/**
 * A word or sign that says the number right after it is a phone number, in the widget's languages (not "telematico").
 * Words written with spaces need a non-letter before them; Chinese and Japanese words and the signs do not.
 */
const PHONE_WORD =
  /(?:^|[^\p{L}])(?:tel(?:efon\p{L}*|\u00e9fono)?|t\u00e9l(?:\u00e9phone)?|phone|cell\p{L}*|mobile?|chiam\p{L}*|call|appel\p{L}*|llam\p{L}*|anruf\p{L}*|rufnummer|num[e\u00e9]ro verde|whatsapp|\u0442\u0435\u043b\p{L}*|\u0647\u0627\u062a\u0641)(?!\p{L})|\u7535\u8bdd|\u96fb\u8a71|[\u260e\u{1f4de}\u{1f4f1}]/giu;
/** What may stand between a phone word and its number: signs, an article, the word "number" ("Tel.: ", "chiama il numero "). */
const GAP = /^[\s:.*_\-\u2013\ufe0f\uff1a]*(?:(?:il|al|allo|lo|the|at|on|el|au|am|unter|ao|no)\s+)?(?:(?:num[e\u00e9]ro|n\u00famero|number|nummer)[\s:.]*)?$/iu;
/** A plain "number" right before it: a phone number only when written in groups, 8 digits or more ("al numero 035 000000"). */
const NUMBER_WORD = /(?:^|[^\p{L}])(?:num[e\u00e9]ro|n\u00famero|number|nummer)[\s:]{1,3}$/iu;
/** Words that say a number is something else: a fax, a tax, case, record or account number. */
const NOT_PHONE = /(?:^|[^\p{L}])(?:fax|p\.?\s?iva|iva|vat|c\.?f|codice|cod|fiscal\p{L}*|prot(?:ocollo)?|pratica|fattura|invoice|iban|cap|n|nr|n\u00b0|conto|matricola)(?!\p{L})/iu;
/** Shaped like a date, a time range, years, or a number and its year ("12345-2026"): never a phone number. */
const NOT_PHONE_SHAPE =
  /^(?:\d{1,2}([ \u00a0/-])\d{1,2}\1(?:19|20)?\d\d|(?:19|20)\d\d([/-])\d{1,2}\2\d{1,2}|(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:[01]\d|2[0-3])[0-5]\d-(?:[01]\d|2[0-3])[0-5]\d|(?:(?:19|20)\d\d[ \u00a0/-]?)+|.*[/-](?:19|20)\d\d)$/;
/** Grouped like a quantity ("1 000 000"): a toll-free number has this shape too ("800 000 000"). */
const QUANTITY = /^[1-9]\d{0,2}(?:[ \u00a0]\d{3})+$/;
/** Glued to what follows: letters, digits, an address or money sign, a decimal part, a time; or more digits after a dash. */
const GLUED_AFTER = /^(?:[.,:]?[\p{L}\p{N}_@/+\-\u20ac$\u00a3%=&#]|[.,:]\d|\s*[-\u2013]\s*\d|\s+\d)/u;
/** A currency after it or before it. */
const MONEY_AFTER = /^\s*(?:[\u20ac$\u00a3]|eur(?:o|os)?|usd|chf|gbp|dollar\p{L}*|franc\p{L}*)(?!\p{L})/iu;
const MONEY_BEFORE = /(?:[\u20ac$\u00a3]|(?:^|[^\p{L}])(?:eur|euro|usd|chf|gbp))\s*$/iu;
/** Words that join two numbers of one list ("035 000000 / 035 000001", "800 000 000 oppure 333 0000000"). */
export const LIST_GAP = /^\s*(?:[/,]|o|oppure|or|e|and|y|ou|oder)\s*$/iu;
const LIST_WORD = /^\s*(?:o|oppure|or|e|and|y|ou|oder)(?!\p{L})/iu;

/** What stands between the last phone word of `before` and its end; null without one. */
function gapAfterWord(before: string): string | null {
  let end = -1;
  for (const m of before.matchAll(PHONE_WORD)) end = m.index + m[0].length;
  return end < 0 ? null : before.slice(end);
}

/** Whether a table's column heading names phone numbers ("Telefono", not "Fax" or "Tel./Fax"). */
export const phoneColumn = (heading: string): boolean => gapAfterWord(heading) !== null && !/fax/i.test(heading);

/** Whether `before` (the text right before a number) ends with a phone word and only signs or an article after it. */
export const cuedBy = (before: string): boolean => {
  const gap = gapAfterWord(before.slice(-40));
  return gap !== null && GAP.test(gap);
};

/**
 * Whether the bare number `text.slice(at, end)` is one to call. It stands alone (nothing glued before or after it, no
 * currency, not after a closing parenthesis or another number), has the digits of one (6 to 12, 15 with a leading +),
 * has no shape of something else, and something says it is one: a phone word right before it, `cue` (a table column
 * named by a phone word, the words before emphasis around it, the number before it in a list) or a leading + with no
 * word of another kind of number before it, or a plain "number" right before it with the number in groups.
 */
export function isPhone(text: string, at: number, end: number, cue: boolean): boolean {
  const n = text.slice(at, end);
  const before = text.slice(Math.max(0, at - 40), at);
  const after = text.slice(end, end + 12);
  const bare = n.replace(/^\+/, "");
  const digits = bare.replace(/\D/g, "").length;
  const groups = bare.split(/[ \u00a0/-]/);
  const tail = groups[groups.length - 1]!;
  if (digits < 6 || digits > (n[0] === "+" ? 15 : 12)) return false;
  // After the start, a space or a colon; not after a closing parenthesis or another number ("(035) 000000").
  if (!/(?:^|[\s:\uff1a])$/.test(before) || /[\d)][\s\u00a0:\uff1a]*$/.test(before)) return false;
  if (GLUED_AFTER.test(after) || MONEY_AFTER.test(after) || MONEY_BEFORE.test(before) || NOT_PHONE_SHAPE.test(bare)) return false;
  // An hour or an extension at its end: a last group of one or two digits after a long one ("035 000000-12", "… 9-12").
  if (groups.length > 1 && tail.length <= 2 && groups.some((g) => g.length >= 4)) return false;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const cued = cuedBy(line);
  // Grouped like a quantity: only right after its phone word, and with no word after it but one of a list.
  if (QUANTITY.test(bare) && (!(cued || NUMBER_WORD.test(line)) || (/^\s*\p{Ll}/u.test(after) && !LIST_WORD.test(after)))) return false;
  if (cued) return true;
  if (NOT_PHONE.test(line)) return false;
  return cue || n[0] === "+" || (NUMBER_WORD.test(line) && groups.length > 1 && digits >= 8);
}

/** Known country codes whose national numbers keep their leading 0 (Italy, San Marino): "+39 035…" is "035…". */
const KEEPS_ZERO = /^\+(?:39|378)/;

/**
 * The destination of an explicit link to call: `tel:` and an optional + with 6 to 15 digits, visual separators (- . ( ))
 * dropped. Nothing else: no parameters, letters, codes or escapes, which a dialer may run.
 */
export function telUrl(raw: string): string | null {
  const m = /^tel:(\+?[\d.()-]+)$/i.exec(raw.trim());
  const n = m ? m[1]!.replace(/[.()-]/g, "") : "";
  return /^\+?\d{6,15}$/.test(n) ? `tel:${n}` : null;
}

/**
 * Whether a link to call (`href` from telUrl) may show `label`: a label with no digit (the dialer shows the number), or
 * one whose digits are those of the number called, the same or with a country code that keeps the leading 0.
 */
export function telLabelHonest(label: string, href: string): boolean {
  const digits = label.replace(/\D/g, "");
  if (!digits) return true;
  const shown = (/\+\s*\d/.test(label) ? "+" : "") + digits;
  const called = href.slice(4);
  return shown === called || shown.replace(KEEPS_ZERO, "") === called.replace(KEEPS_ZERO, "");
}

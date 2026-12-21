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
  /(?:^|[^\p{L}])(?:tel|telefon[oi]?|telefonare|telefonaci|telefonando|telefone|tel\u00e9fono|t\u00e9l|t\u00e9l\u00e9phone|telephone|phone|cell|cellulare|cellulari|centralino|chiama|chiamare|chiamaci|chiamando|call|appelez|appeler|llame|llama|llamar|ll\u00e1menos|anrufen|rufnummer|ligue|num[e\u00e9]ro verde|num\u00e9ro vert|(?:numero|recapit[oi])\s+telefonic[oi]|whatsapp|\u0442\u0435\u043b|\u0442\u0435\u043b\u0435\u0444\u043e\u043d|\u0647\u0627\u062a\u0641)(?!\p{L})|\u7535\u8bdd|\u96fb\u8a71|[\u260e\u{1f4de}\u{1f4f1}]/giu;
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
  /(?:^|[^\p{L}])(?:fax|p\.?\s?iva|iva|vat|c\.?f|codice|cod|pin|fiscal\p{L}*|prot(?:ocollo)?|pratica|fattura|invoice|iban|cap|n|nr|n\u00b0|conto|matricola|interno|int|puk|seriale|orari?o?|ore)(?!\p{L})/iu;
/** Shaped like a date, a time range, years, or a number and its year ("12345-2026", "2016/679"): never a phone number. */
const NOT_PHONE_SHAPE =
  /^(?:(?:19|20)\d\d[/-]\d+|\d{1,2}([ \u00a0/-])\d{1,2}\1(?:19|20)?\d\d|(?:19|20)\d\d([/-])\d{1,2}\2\d{1,2}|(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:[01]\d|2[0-3])[0-5]\d-(?:[01]\d|2[0-3])[0-5]\d|(?:(?:19|20)\d\d[ \u00a0/-]?)+|.*[/-](?:19|20)\d\d)$/;
/** Grouped like a quantity ("1 000 000"): a toll-free number has this shape too ("800 000 000", "803 000"). */
const QUANTITY = /^[1-9]\d{0,2}(?:[ \u00a0]\d{3})+$/;
/**
 * The numbers there are to call, by the Italian numbering plan (the digits only): a landline, 0 and 6 to 11 digits in all
 * (never 00, the prefix abroad); a mobile, 3 and 9 or 10 digits; a toll-free or shared-cost number, 800 to 802 with 9
 * digits, 803 with 6. Anything else written without a + stays text.
 */
const ITALIAN = /^(?:0[1-9]\d{4,9}|3\d{8,9}|80[0-2]\d{6}|803\d{3})$/;
/** A count or a unit right after it: the number counts something ("… 120 posti", "800 000 000 operatori"). */
const COUNT_AFTER =
  /^\s+(?:posti|giorni|giorno|ore|ora|operatori|operatore|linee|linea|minuti|minuto|persone|utenti|abitanti|volte|mesi|anni|chiamate|telefonate|pratiche|richieste|contatti|accessi|euro|unit\u00e0|people|users|calls|hours|days|times|minutes)(?!\p{L})/iu;
/** A verb of contact in the clause: "al numero" then names a number to call ("contatta l'ufficio al numero …"). */
const CONTACT_VERB = /(?:^|[^\p{L}])(?:chiam|telefon|contatt|rivolg|compon|call|contact)\p{L}*/iu;

/** Whether `n` (as written, maybe with a + and separators) has the shape of a number to call. */
function planShape(n: string): boolean {
  const d = n.replace(/\D/g, "");
  if (n[0] !== "+") return ITALIAN.test(d);
  // +39: the Italian plan after it; another country code: written apart from the number, 8 to 15 digits in all.
  if (d.startsWith("39")) return ITALIAN.test(d.slice(2));
  return /^\+\d{1,3}[ \u00a0/-]/.test(n) && d.length >= 8 && d.length <= 15;
}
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

/** Whether a table's column heading names phone numbers as a label would ("Telefono", not "Tel./Fax" or "Orari telefono"). */
export const phoneColumn = (heading: string): boolean => cueOf(heading) > 0;

/** Whether `before` (the text right before a number) names it as a phone number (see cueOf). */
export const cuedBy = (before: string): boolean => cueOf(before) > 0;

/**
 * Whether the bare number `text.slice(at, end)` is one to call. `text` may go on past what is rendered (the next line,
 * what follows an emphasis), so that a number cut there is seen whole.
 *
 * Only a number of the numbering plan is one (see planShape): what has another shape stays text. It stands alone (nothing
 * glued before or after it, no currency) and ends where it ends: no hours, extension, count or unit after it, no shape of a date, years or a number and its year.
 *
 * Then something names it, checked in this order:
 * - a cue word right before it (see cueOf);
 * - no word of another number before it;
 * - `prev`, the number before it in a list, of the same kind (both with a + or neither, about as many digits, and the
 *   same first three digits when written in one piece);
 * - `cue` (a table column named by a phone word, or the words before emphasis around it), as the first number there;
 * - a leading + with no word after it;
 * - "al numero" after a verb of contact ("contatta l'ufficio al numero …").
 */
export function isPhone(text: string, at: number, end: number, cue: boolean, prev: string | null): boolean {
  const n = text.slice(at, end);
  const before = text.slice(Math.max(0, at - 48), at);
  const after = text.slice(end, end + 16).replace(/^[*_]+/, "");
  const plus = n[0] === "+";
  const bare = n.replace(/^\+/, "");
  const digits = bare.replace(/\D/g, "").length;
  const groups = bare.split(/[ \u00a0/-]/);
  const tail = groups[groups.length - 1]!;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const word = /^\s*\p{Ll}/u.test(after) && !LIST_WORD.test(after);
  // A number of the numbering plan, standing alone, ending where it ends.
  if (!planShape(n)) return false;
  if (!/(?:^|[\s:\uff1a]|(?:^|[^\p{L}])(?:l|all|dell|nell)['\u2019])$/u.test(before)) return false;
  if (GLUED_AFTER.test(after) || MONEY_AFTER.test(after) || MONEY_BEFORE.test(before) || COUNT_AFTER.test(after) || NOT_PHONE_SHAPE.test(bare)) return false;
  if (groups.length > 1) {
    // Hours at its end ("… 24/7", "… 9-18") or hours only ("9-12/14-17").
    if (/[ \u00a0]\d{1,2}[/-]\d{1,2}$/.test(bare) || (/[/-]/.test(bare) && groups.every((g) => g.length <= 2))) return false;
    // An extension or a count in it or at its end: a group of one digit (after the country code: "3 000 000 000", "… 0000/1");
    // a last group of one or two digits after a group of three or more, or with a word after it ("035 000 000 12", "… 24 ore").
    if (groups.slice(plus ? 1 : 0).some((g) => g.length < 2)) return false;
    if (tail.length <= 2 && (groups[groups.length - 2]!.length >= 3 || /^\s+\p{L}/u.test(after))) return false;
  }
  const how = cueOf(line);
  // Grouped like a quantity, with a word after it: a count ("Telefono: 300 000 000 di minuti"); a toll-free number apart.
  if (QUANTITY.test(bare) && !/^80[0-3]/.test(bare) && word) return false;
  if (how) return true;
  if (NOT_PHONE.test(line)) return false;
  // The next number of a list: of the same kind as the one before it (both with a + or neither, about as many digits, the
  // same first digits when written in one piece). "+41 91 000 00 00, 091 000 00 01" is not "091…" in Italy.
  if (prev !== null) {
    const p = prev.replace(/\D/g, "");
    return (prev[0] === "+") === plus && Math.abs(p.length - digits) <= 1 && (groups.length > 1 || p.slice(0, 3) === bare.slice(0, 3));
  }
  if (cue) return !/\d/.test(line);
  if (plus) return !word;
  return NUMBER_WORD.test(line) && CONTACT_VERB.test(line) && groups.length > 1 && digits >= 8;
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

/** Whether the text of a web or e-mail link holds a number of 6 digits or more and its address another one. */
export function otherNumber(label: string, href: string): boolean {
  const runs = (s: string) => (s.match(/\+?\d(?:[ \u00a0./()-]?\d){5,}/g) ?? []).map((r) => r.replace(/\D/g, ""));
  const shown = runs(label);
  const there = runs(href);
  // The same number, or with Italy's country code on one side only ("wa.me/39035000000" for "035 000000").
  const same = (a: string, b: string) => a === b || a === `39${b}` || b === `39${a}`;
  return shown.length > 0 && there.some((t) => !shown.some((s) => same(s, t)));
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

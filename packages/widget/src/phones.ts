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
/**
 * A count or a unit right after it: the number counts something ("… 120 posti", "800 000 000 operatori"). Plurals only:
 * a singular follows a one ("1 ora"), and "ora" after a number is "now".
 */
const COUNT_AFTER =
  /^\s+(?:posti|giorni|ore|operatori|linee|minuti|persone|utenti|abitanti|dipendenti|iscritti|alunni|studenti|famiglie|pazienti|letti|sedi|sportelli|volte|mesi|anni|chiamate|telefonate|pratiche|richieste|contatti|accessi|euro|km|mq|kg|unit\u00e0|people|users|calls|hours|days|times|minutes)(?!\p{L})/iu;
/** Hours or days of opening after a complete number ("… ore 8-20", "… giorni feriali 9-12"), not a count. */
const HOURS_AFTER = /^\s+(?:ore\s+\d|giorni\s+(?:feriali|festivi|lavorativi|di)(?!\p{L}))/iu;
/** A word of another number right after a list's next number ("035 000001 fax", "035 000001 (fax)"). */
const NOT_PHONE_AFTER = /^\s*\(?\s*(?:fax|pratica|prot\p{L}*|cod\p{L}*|c\.?f|p\.?\s?iva)(?!\p{L})/iu;
/** A note in brackets after any number that names it as another kind, with no number of its own ("035 000000 (fax)"). */
const NOTE_AFTER = /^\s*\(\s*(?:fax|pratica|prot\p{L}*|cod\p{L}*|matricola|c\.?f|p\.?\s?iva)(?!\p{L})[^)\d]*\)/iu;
/**
 * A verb of contact in its own clause: "al numero" then names a number to call ("contatta l'ufficio al numero …"). Verb
 * forms only: the noun "Contatti" heads a list of anything.
 */
const CONTACT_VERB =
  /(?:^|[^\p{L}])(?:(?:chiam|telefon|contatt)(?:a|are|arl[oaie]|arci|ate|aci|ateci|ando|abil[ei])|chiami|rivolg\p{L}*|compon\p{L}*|call|contact)(?!\p{L})/iu;
/**
 * Where a clause ends: ";", "!", "?", a line break, or a period before a capital letter after a word, a letter, an
 * acronym or a digit ("Comune. Bollettino", "zona B. Bollettino", "U.R.P. La", "31.12. Al numero"), but not the period of
 * a title or a saint before a name ("Dott. Rossi", "Uff. Tributi", "S. Pellegrino", "SS. Annunziata"). A period before
 * a lowercase word ("l'U.R.P. al numero") goes on with the clause. No i flag: with it, \p{Lu} would take lowercase
 * letters too.
 */
const CLAUSE_END =
  /[;!?](?:\s|$)|\n|(?:(?:^|[^\p{L}])(?!(?:[Uu]ff|[Dd]ott|[Dd]r|[Ss]ig|[Aa]vv|[Ii]ng|[Aa]rch|[Pp]rof|[Gg]eom|[Rr]ag|[Ss]ant|SS?)\.)\p{L}+|\d)\.\s+(?=\p{Lu})/u;
/** A plural cue word ("Telefoni:", "Cellulari:"): it heads counts as well as numbers. */
const PLURAL_CUE = /(?:^|[^\p{L}])(?:telefoni|cellulari)[^\p{L}]*$/iu;
/** A word of an act, a record or a code right before a number in a link's text ("Protocollo 0123456", "Determina n. …"). */
const ACT_BEFORE = /(?:^|[^\p{L}])(?:prot(?:ocollo)?|nr?|cig|determina|delibera|ordinanza|decreto|pratica|codice)[\s.:\u00b0]*$/iu;

/**
 * Whether `n` (as written, maybe with a + and separators) has the shape of a number to call; `named`: a cue word right
 * before it, which also lets another country's number be written in one piece ("Tel. +41910000000").
 */
function planShape(n: string, named = false): boolean {
  const d = n.replace(/\D/g, "");
  if (n[0] !== "+") return ITALIAN.test(d);
  // +39: the Italian plan after it; another country code: written apart from the number (or in one piece of 10 digits or
  // more after a cue word), 8 to 15 digits in all.
  if (d.startsWith("39")) return ITALIAN.test(d.slice(2));
  return (/^\+\d{1,3}[ \u00a0/-]/.test(n) || (named && d.length >= 10)) && d.length >= 8 && d.length <= 15;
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
  const how = cueOf(line);
  // A number of the numbering plan, standing alone, ending where it ends.
  if (!planShape(n, how === 2)) return false;
  if (!/(?:^|[\s:\uff1a]|(?:^|[^\p{L}])(?:l|all|dell|nell)['\u2019])$/u.test(before)) return false;
  if (GLUED_AFTER.test(after) || MONEY_AFTER.test(after) || MONEY_BEFORE.test(before) || (COUNT_AFTER.test(after) && !HOURS_AFTER.test(after)) || NOT_PHONE_SHAPE.test(bare)) return false;
  if (groups.length > 1) {
    // Hours at its end ("… 24/7", "… 9-18") or hours only ("9-12/14-17").
    if (/[ \u00a0]\d{1,2}[/-]\d{1,2}$/.test(bare) || (/[/-]/.test(bare) && groups.every((g) => g.length <= 2))) return false;
    // An extension or a count in it or at its end: a group of one digit ("3 000 000 000", "… 0000/1"), but for a country
    // code and a one-digit area code after one ("+33 1 23 45 67 89"); a last group of one or two digits after a group of
    // three or more, or with a word after it ("035 000 000 12", "… 24 ore"); a last group shorter than a group of five or
    // more before it ("02 399111/112", "035 12345 123").
    if (groups.some((g, i) => g.length < 2 && !(plus && (i === 0 || (i === 1 && groups[0]!.length >= 2 && groups[0] !== "39"))))) return false;
    if (tail.length <= 2 && (groups[groups.length - 2]!.length >= 3 || /^\s+\p{L}/u.test(after))) return false;
    if (groups.slice(0, -1).some((g) => g.length >= 5 && tail.length < g.length)) return false;
  }
  // Grouped like a quantity ("+12 345 678", "312 456 789"): a count or an amount, unless no word is after it and right before
  // it is a cue word (singular for another country's code: "Telefoni: +12 345 678" is a count) or "al numero"; or, for a
  // +39 number of 10 digits or more, a label, a column or a number of the same list; a toll-free number apart.
  const named = how === 2 && !(plus && !/^39[ \u00a0]/.test(bare) && PLURAL_CUE.test(line));
  const italian = /^39/.test(bare) && digits >= 10 && (how > 0 || cue || prev !== null);
  if (QUANTITY.test(bare) && !/^80[0-3]/.test(bare) && (word || !(named || NUMBER_WORD.test(line) || italian))) return false;
  // "(fax)" after it overrules a cue word or a column ("Tel. 035 000000 (fax)"); "(fax 035 000001)" is about the next one.
  if (NOTE_AFTER.test(after)) return false;
  if (how) return true;
  if (NOT_PHONE.test(line)) return false;
  // The next number of a list: of the same kind as the one before it (both with a + or neither, about as many digits, the
  // same first digits when written in one piece). "+41 91 000 00 00, 091 000 00 01" is not "091…" in Italy.
  if (prev !== null) {
    if (NOT_PHONE_AFTER.test(after)) return false;
    const p = prev.replace(/\D/g, "");
    return (prev[0] === "+") === plus && Math.abs(p.length - digits) <= 1 && (groups.length > 1 || p.slice(0, 3) === bare.slice(0, 3));
  }
  if (cue) return !/\d/.test(line);
  if (plus) return !word;
  // The verb in the clause of "al numero", or in the label before its colon ("Contattaci: al numero …").
  const parts = line.split(CLAUSE_END).pop()!.replace(NUMBER_WORD, "").split(/[:\uff1a]/);
  const clause = parts.pop()!.trim() || (parts.pop() ?? "");
  return NUMBER_WORD.test(line) && CONTACT_VERB.test(clause) && groups.length > 1 && digits >= 8;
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

/** Arabic-Indic and full-width digits read as 0-9 (each block starts at a code point ending in 0), to see a date in them. */
const ascii = (r: string) => r.replace(/[\u0660-\u0669\u06f0-\u06f9\uff10-\uff19]/g, (c) => String.fromCharCode(48 + (c.charCodeAt(0) & 15)));

/**
 * Whether the text of a web or e-mail link shows a phone number and its address holds another number of 6 digits or more.
 * A number shown: with a phone word in the text, or with the plan's shape, not a date and not after a word of an act or a
 * code ("Avviso del 12.03.2024", "Determina n. 0345678" show none). A run of 6 digits or more of another script than 0-9
 * cannot be compared, so it never matches; a year in such digits is no number shown.
 */
export function otherNumber(label: string, href: string): boolean {
  const RUN = /\+?\d(?:[ \u00a0./()-]?\d){5,}/g;
  const there = (href.match(RUN) ?? []).map((r) => r.replace(/\D/g, ""));
  const named = label.search(PHONE_WORD) >= 0;
  // Another script: with a phone word, any of its digits; without, a run of 6 or more that is not a date or a year-number
  // once its Arabic-Indic or full-width digits are read as 0-9.
  const foreign = (r: string) => /(?![0-9])\p{Nd}/u.test(r);
  if (there.length > 0 && named && foreign(label)) return true;
  const runs = label.match(/\p{Nd}(?:[ \u00a0./()-]?\p{Nd}){5,}/gu) ?? [];
  if (there.length > 0 && runs.some((r) => foreign(r) && !NOT_PHONE_SHAPE.test(ascii(r).replace(/[.()]/g, " ")))) return true;
  const shown = [...label.matchAll(RUN)]
    .filter((m) => {
      const r = m[0].replace(/[.()]/g, " ");
      // An act word excuses a number written in one piece, as act numbers are ("n. 035 000000" reads as a phone number).
      const act = ACT_BEFORE.test(label.slice(0, m.index)) && !/[ \u00a0]/.test(m[0]);
      return named || (!act && planShape(r) && !NOT_PHONE_SHAPE.test(r.replace(/^\+/, "")));
    })
    .map((m) => m[0].replace(/\D/g, ""));
  // The same number, or with Italy's country code on one side only ("wa.me/39035000000" for "035 000000").
  const same = (a: string, b: string) => a === b || a === `39${b}` || b === `39${a}`;
  return shown.length > 0 && there.some((t) => !shown.some((s) => same(s, t)));
}

/** A link's text that is only a number written like a phone number: 6 digits or more, of any script; no date, years or amount. */
export function phoneLike(label: string): boolean {
  const t = ascii(label.replace(/[*_]/g, "").trim());
  return /^\+?\p{N}[\p{N} \u00a0().\/-]*$/u.test(t) && (t.match(/\p{N}/gu) ?? []).length >= 6 && !NOT_PHONE_SHAPE.test(t.replace(/^\+/, "").replace(/[.()]/g, " ")) && !/^[1-9]\d{0,2}(?:[ .\u00a0]\d{3})+$/.test(t);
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

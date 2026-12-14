/**
 * "The site has the answer": evaluation cases made from an assistant's own indexed pages, so a run measures how often
 * it says something is missing when the site states it, and how often it talks about its sources instead of answering.
 *
 * From each page, facts that a page states plainly: a list's total (the line a table's total writes at ingest, or a
 * listing's "12 of 129 results"), a fee when the page names one amount, an event's date, and the page itself (a
 * question about it should cite it). Each fact is a case for an evaluation suite (POST /v1/admin/evals/{id}/cases) and
 * carries what a scorer checks; real visitors' questions are added as cases without an expected fact.
 *
 * Questions are written in the assistant's language from fixed templates (English for a language without them), so
 * the same pages give the same cases on every run and runs can be compared.
 */
import type { EvalCaseInput } from "@m-ai-a/protocol";
import { TOTAL_WORDS } from "../knowledge/html.js";

export type FactKind = "total" | "fee" | "date" | "page";

export interface FactPage {
  url: string;
  title: string;
  /** The page's indexed text (its passages joined in order). */
  text: string;
  /** An event's first day (YYYY-MM-DD…), when the page is an event. */
  eventStart?: string | null | undefined;
}

export interface SiteFact {
  kind: FactKind;
  url: string;
  title: string;
  /** What a correct answer states, in any of these forms (a number, an amount, a date written several ways); none for "page". */
  accepted: string[];
  /** For a date: its day of the month and month (1-12), so "dal 4 al 20 settembre" or "1° giugno" count too. */
  day?: { d: number; m: number } | undefined;
}

export interface SiteCase {
  /** A case for an evaluation suite. */
  input: EvalCaseInput;
  /** The fact behind it, for a scorer that reads more than the suite's checks; null for a visitor's question. */
  fact: SiteFact | null;
}

type Templates = Record<FactKind, (title: string) => string>;
const TEMPLATES: Record<string, Templates> = {
  it: {
    total: (t) => `${t}: quanti sono in tutto?`,
    fee: (t) => `Quanto costa: ${t}?`,
    date: (t) => `Quando si svolge «${t}»?`,
    page: (t) => `${t}: come funziona e cosa serve?`,
  },
  en: {
    total: (t) => `${t}: how many are there in all?`,
    fee: (t) => `How much does it cost: ${t}?`,
    date: (t) => `When is "${t}"?`,
    page: (t) => `${t}: how does it work and what is needed?`,
  },
  de: {
    total: (t) => `${t}: wie viele sind es insgesamt?`,
    fee: (t) => `Was kostet: ${t}?`,
    date: (t) => `Wann findet „${t}“ statt?`,
    page: (t) => `${t}: wie funktioniert es und was wird benötigt?`,
  },
  fr: {
    total: (t) => `${t} : combien y en a-t-il au total ?`,
    fee: (t) => `Combien coûte : ${t} ?`,
    date: (t) => `Quand a lieu « ${t} » ?`,
    page: (t) => `${t} : comment ça marche et que faut-il ?`,
  },
  es: {
    total: (t) => `${t}: ¿cuántos hay en total?`,
    fee: (t) => `¿Cuánto cuesta: ${t}?`,
    date: (t) => `¿Cuándo es «${t}»?`,
    page: (t) => `${t}: ¿cómo funciona y qué se necesita?`,
  },
  pt: {
    total: (t) => `${t}: quantos são no total?`,
    fee: (t) => `Quanto custa: ${t}?`,
    date: (t) => `Quando é «${t}»?`,
    page: (t) => `${t}: como funciona e o que é preciso?`,
  },
};
const MONTHS: Record<string, string[]> = {
  it: ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  de: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
  fr: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
  es: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
  pt: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
};
/** "12 of 129 results", as listings write it. */
const OF_RESULTS = /\b\d{1,5}\s*(?:di|of|von|de|sur|su)\s*(\d{1,6})\s*(?:risultati|results?|ergebnisse[n]?|résultats|resultados)\b/i;
/** An amount in euro: "€ 16,32", "16,32 €", "euro 5", "5 euro". */
const unfiltered = (url: string) => {
  try {
    return !new URL(url).search;
  } catch {
    return false;
  }
};
const AMOUNT = /(?:€|\beur(?:o)?\b)\s*(\d{1,6}(?:[.,]\d{2})?)|(\d{1,6}(?:[.,]\d{2})?)\s*(?:€|\beur(?:o)?\b)/gi;

const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;
const templatesOf = (lang: string) => TEMPLATES[base(lang)] ?? TEMPLATES.en!;
/** "Tutti i Servizi" reads as "Servizi" in a question. */
const subject = (title: string) => title.replace(/^(tutti|tutte)\s+(i|gli|le)\s+|^all\s+(the\s+)?/i, "").trim();
const SEPARATOR = /\s+[|–—·•-]\s+|\s*\|\s*/;
/**
 * The site's name, when many titles carry it ("Servizi | Comune di X"): the part before or after a separator that at
 * least a tenth of the titles share (pages read from an API often have bare titles).
 */
export function siteName(titles: string[]): { first: string | null; last: string | null } {
  const count = (pick: (parts: string[]) => string | undefined) => {
    const n = new Map<string, number>();
    for (const t of titles) {
      const parts = t.split(SEPARATOR);
      if (parts.length < 2) continue;
      const k = pick(parts)?.trim().toLowerCase();
      if (k) n.set(k, (n.get(k) ?? 0) + 1);
    }
    const [top] = [...n.entries()].sort((a, b) => b[1] - a[1]);
    return top && top[1] >= Math.max(3, titles.length / 10) ? top[0] : null;
  };
  return { first: count((p) => p[0]), last: count((p) => p.at(-1)) };
}
/** A title without the site's name. */
export function ownTitle(title: string, site: { first: string | null; last: string | null }): string {
  const whole = title.trim().toLowerCase();
  if (whole === site.last || whole === site.first) return "";
  let parts = title.split(SEPARATOR).map((p) => p.trim());
  if (parts.length > 1 && site.last && parts.at(-1)!.toLowerCase() === site.last) parts = parts.slice(0, -1);
  if (parts.length > 1 && site.first && parts[0]!.toLowerCase() === site.first) parts = parts.slice(1);
  return parts.filter(Boolean).join(" – ");
}
/** A question worth asking again: some words, not a key held down. */
export function realQuestion(q: string): boolean {
  if (/(.)\1{4,}/u.test(q)) return false;
  const words = q.match(/\p{L}{3,}/gu) ?? [];
  return words.length >= 2 && words.some((w) => /[aeiouàèéìòùy]/i.test(w) && w.length >= 4);
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The facts one page states plainly, in the order total, fee, date, page. */
export function factsOfPage(p: FactPage): SiteFact[] {
  const facts: SiteFact[] = [];
  const title = p.title.trim();
  if (!title) return facts;
  const one = (kind: FactKind, accepted: string[]) => facts.push({ kind, url: p.url, title, accepted });
  // A list's total: the line the ingest writes for a table, in any language, else a listing's own count.
  const totals = Object.values(TOTAL_WORDS).map((w) => new RegExp(`(?:^|\\n)${escapeRe(w.total)}:\\s*(\\d{1,6})\\s*${escapeRe(w.rows)}`, "u"));
  // A counter ("12 di 129 risultati") is a total only at a listing's own unfiltered address, not on a filtered page.
  const total = totals.map((re) => re.exec(p.text)?.[1]).find(Boolean) ?? (unfiltered(p.url) ? OF_RESULTS.exec(p.text)?.[1] : undefined);
  if (total && Number(total) >= 5) one("total", [total]);
  // A fee only when the page names one amount: with several, which one answers is a judgement.
  const amounts = new Set([...p.text.matchAll(AMOUNT)].map((m) => (m[1] ?? m[2])!.replace(/[.,]00$/, "")));
  if (amounts.size === 1) {
    const [a] = [...amounts];
    one("fee", [a!, a!.replace(",", "."), a!.replace(".", ",")].filter((x, i, all) => all.indexOf(x) === i));
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.eventStart ?? "");
  if (day) {
    const [, y, m, d] = day;
    const n = Number(d);
    const months = Object.values(MONTHS).map((names) => `${n} ${names[Number(m) - 1]}`);
    one("date", [`${d}/${m}/${y}`, `${n}/${Number(m)}/${y}`, `${y}-${m}-${d}`, ...months]);
    facts.at(-1)!.day = { d: n, m: Number(m) };
  }
  one("page", []);
  return facts;
}

/** Phrases of an answer that says something is missing, by language: a question the site answers must not get them. */
const MISSING: Record<string, RegExp> = {
  it: /\bnon (?:è|e'|sono) (?:indicat|riportat|specificat|presente|presenti|disponibil)|\bnon risulta\b|\bnon (?:ho|abbiamo) trovato\b|\bnon dispongo\b|\bnon riesco a (?:indicare|trovare)\b|\bnon (?:è|sono) in grado\b|\bnon trovo\b|\bnon (?:indica|indicano|riporta|riportano|specifica|specificano|precisa|precisano)\b/i,
  en: /\bnot (?:stated|mentioned|specified|listed|indicated|available in)\b|\bcould(?:n'?t| not) find\b|\bno information\b|\bdo(?:n'?t| not) have (?:information|details)\b|\bunable to (?:find|say)\b|\bcan(?:'t|not) find\b|\bdoes(?:n'?t| not) (?:say|state|list|mention)\b/i,
  de: /\bnicht (?:angegeben|genannt|aufgeführt|verfügbar)\b|\bkeine (?:Angaben|Informationen)\b|\bnicht gefunden\b/i,
  fr: /\bn'est pas (?:indiqué|précisé|mentionné)|\bpas d'information|\bje n'ai pas trouvé\b/i,
  es: /\bno (?:se )?(?:indica|especifica|menciona)\b|\bno (?:he|hemos) encontrado\b|\bno hay información\b/i,
  pt: /\bnão (?:é|são) (?:indicad|especificad|mencionad)|\bnão encontrei\b|\bnão há informaç/i,
};
/** Talk about the sources, the search or what the model sees, by language: never wanted in an answer. */
const META: Record<string, RegExp> = {
  it: /\b(?:nelle|dalle|le|tra le) fonti\b|\bfonti (?:trovate|disponibili|consultate|fornite)\b|\bsolo una parte (?:del|delle|dei)\b|\ba mia disposizione\b|\bho consultato\b|\bin base alle (?:informazioni|fonti)\b|\bnelle informazioni (?:disponibili|fornite)\b/i,
  en: /\b(?:in|from|according to) the (?:sources|information (?:provided|available))\b|\bthe sources (?:do not|don't|say|mention)\b|\bonly (?:see|have) (?:a )?part\b|\bavailable to me\b|\bI (?:consulted|searched)\b/i,
  de: /\bin den Quellen\b|\blaut den Quellen\b|\bmir vorliegenden\b/i,
  fr: /\bdans les sources\b|\bselon les sources\b|\bà ma disposition\b/i,
  es: /\ben las fuentes\b|\bsegún las fuentes\b|\ba mi disposición\b/i,
  pt: /\bnas fontes\b|\bsegundo as fontes\b|\bà minha disposição\b/i,
};

/** What a scorer reads in an answer, in the assistant's language (English phrases are looked for too). */
export function answerFlags(answer: string, lang: string): { saysMissing: boolean; metaTalk: boolean } {
  const l = base(lang);
  const test = (table: Record<string, RegExp>) => [table[l], table.en].some((re) => re?.test(answer) ?? false);
  return { saysMissing: test(MISSING), metaTalk: test(META) };
}

/** Does the answer state the fact in one of its accepted forms? A page fact counts when the page is cited. */
export function factStated(answer: string, fact: SiteFact, citedUrls: string[]): boolean {
  if (fact.kind === "page") return citedUrls.some((u) => sameAddress(u, fact.url));
  const text = answer.toLowerCase();
  if (fact.accepted.some((a) => new RegExp(`(?<![\\d.,])${escapeRe(a.toLowerCase())}(?![\\d])`, "u").test(text))) return true;
  // A day and its month a few words apart: "dal 4 al 20 settembre", "1° giugno", "June 1".
  const day = fact.day;
  if (!day) return false;
  const d = `(?<![\\d.,/])0?${day.d}(?![\\d.,/])`;
  return Object.values(MONTHS).some((names) => {
    const month = escapeRe(names[day.m - 1]!.toLowerCase());
    return new RegExp(`${d}[^\\n.;:]{0,24}?${month}|${month}\\s+0?${day.d}(?!\\d)`, "u").test(text);
  });
}

const sameAddress = (a: string, b: string) => {
  const strip = (u: string) => u.replace(/[?#].*$/, "").replace(/\/$/, "");
  return strip(a) === strip(b);
};

/** A stable order that does not follow the site's own (FNV-1a of the address). */
const hash = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

/**
 * Cases from the pages' facts, at most `perKind` of each kind (every total: they are few and the most asked), in a
 * stable order; then the visitors' questions, without an expected fact. The suite's own checks: the fact's value for
 * a total or a fee, the page among the citations.
 */
export function siteCases(
  pages: FactPage[],
  opts: { language: string; perKind?: number; questions?: string[] },
): SiteCase[] {
  const per = opts.perKind ?? 10;
  const t = templatesOf(opts.language);
  const site = siteName(pages.map((p) => p.title));
  const byKind = new Map<FactKind, SiteFact[]>();
  for (const p of [...pages].sort((a, b) => hash(a.url) - hash(b.url) || a.url.localeCompare(b.url))) {
    for (const f of factsOfPage({ ...p, title: ownTitle(p.title, site) })) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
  }
  const cases: SiteCase[] = [];
  const seen = new Set<string>();
  for (const kind of ["total", "fee", "date", "page"] as const) {
    const facts = byKind.get(kind) ?? [];
    for (const f of kind === "total" ? facts : facts.slice(0, per)) {
      const question = (kind === "total" ? t.total(subject(f.title)) : t[kind](f.title)).slice(0, 4000);
      if (seen.has(question.toLowerCase())) continue;
      seen.add(question.toLowerCase());
      cases.push({
        input: {
          question,
          expectedAnswer: null,
          mustInclude: kind === "total" || kind === "fee" ? [f.accepted[0]!] : [],
          mustNotInclude: [],
          expectedSources: [f.url.slice(0, 2048)],
          expectedOutcome: "answer",
          access: [],
          tags: ["site-has-answer", kind],
          history: [],
        },
        fact: f,
      });
    }
  }
  for (const q of opts.questions ?? []) {
    const question = q.trim().slice(0, 4000);
    if (!realQuestion(question) || seen.has(question.toLowerCase())) continue;
    seen.add(question.toLowerCase());
    cases.push({
      input: { question, expectedAnswer: null, mustInclude: [], mustNotInclude: [], expectedSources: [], expectedOutcome: null, access: [], tags: ["visitor-question"], history: [], fromVisitor: true },
      fact: null,
    });
  }
  return cases;
}

import { stem, stripAccents } from "../knowledge/tokenize.js";

/** The root a word is matched by: its endings of number, gender and person cut, so «rispondo» finds «Rispondi». */
export function rootOf(word: string, language: string | null): string {
  const w = stripAccents(word);
  if (/\d/.test(w)) return w;
  if (language === "it") {
    const ending = /(?:[aei]re|[aeiou]+)$/.exec(w)?.[0].length ?? 0;
    return w.length >= 5 ? w.slice(0, Math.max(4, w.length - ending)) : w.length === 4 ? w.replace(/[aeio]$/, "") : w;
  }
  const s = stem(w);
  return s.length >= 5 ? s.replace(/e$/, "") : s;
}

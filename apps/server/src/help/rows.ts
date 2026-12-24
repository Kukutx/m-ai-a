/**
 * «How to» for a narrow screen, where the console's lists show a row by its name: what else the row has, its buttons too,
 * is there once the name is pressed (static/admin/lib/foldRows.js). The guide says «press Edit on the chat's row»; there
 * it is «tap the chat's name, then Edit». test/consoleHelpPages.test.ts reads every step this way.
 */
import type { HelpAnswer, HelpGuidePart } from "@m-ai-a/protocol";

/** What is pressed: a name in bold with what its picture shows, or the menu's three dots. */
const PRESSED = String.raw`(\*\*[^*\n]+\*\*(?: \([^)\n]*\))?|⋯)`;
const END = String.raw`(?=[,.;:]| e | and |$)`;
const rule = (pattern: string, to: string): [RegExp, string] => [new RegExp(pattern, "gmu"), to];

const RULES = [
  rule(String.raw`(?<!\p{L})prem[ie] ${PRESSED} sulla riga (d[^,.;:\n]+?)${END}`, "tocca il nome $2, poi $1"),
  rule(String.raw`(?<!\p{L})prem[ie] ${PRESSED} sulla sua riga`, "tocca il suo nome, poi $1"),
  rule(String.raw`(?<!\p{L})Sulla sua riga premi `, "Tocca il suo nome, poi "),
  rule(String.raw`(?<!\p{L})Nella sua riga scegli `, "Tocca il suo nome e scegli "),
  rule(String.raw`(?<!\p{L})guarda la riga (d[^,.;:\n]+?)${END}`, "tocca il nome $1"),
  rule(String.raw`(?<!\p{L})la riga dice (\*\*[^*\n]+\*\*), premi `, "la riga dice $1, tocca il nome e premi "),
  rule(String.raw`(?<!\p{L})press ${PRESSED} on the (\p{L}[^,.;:\n*]*?['’]s) row`, "tap the $2 name, then $1"),
  rule(String.raw`(?<!\p{L})presses ${PRESSED} on the (\p{L}[^,.;:\n*]*?['’]s) row`, "taps the $2 name, then $1"),
  rule(String.raw`(?<!\p{L})press ${PRESSED} on the row (of [^,.;:\n]+?)${END}`, "tap the name $2, then $1"),
  rule(String.raw`(?<!\p{L})press ${PRESSED} on (its|their) row`, "tap $2 name, then $1"),
  rule(String.raw`(?<!\p{L})Press ${PRESSED} on (its|their) row`, "Tap $2 name, then $1"),
  rule(String.raw`(?<!\p{L})Choose (the new \*\*[^*\n]+\*\*) in their row`, "Tap their name and choose $1"),
  rule(String.raw`(?<!\p{L})look at the (\p{L}[^,.;:\n*]*?['’]s) row`, "tap the $1 name"),
  rule(String.raw`(?<!\p{L})the row says (\*\*[^*\n]+\*\*), press `, "the row says $1, tap the name and press "),
];

/** A text of the guide, or an answer in its words, as the lists are on a narrow screen. */
export const rowsFolded = (text: string): string => RULES.reduce((said, [from, to]) => said.replace(from, to), text);

const partFolded = (part: HelpGuidePart): HelpGuidePart => ({ ...part, content: rowsFolded(part.content), excerpt: rowsFolded(part.excerpt), lead: rowsFolded(part.lead) });

/** An answer read on a narrow screen. */
export const answerFolded = (r: HelpAnswer): HelpAnswer => ({ ...r, answer: r.answer && rowsFolded(r.answer), more: r.more.map(partFolded), sources: r.sources.map(partFolded) });
export const partsFolded = (parts: HelpGuidePart[]): HelpGuidePart[] => parts.map(partFolded);

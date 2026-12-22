// One rule for both consoles' forms (the classic console checks the same on its pages): a text field that is not
// required says «(facoltativo/a)» in its label; a required one has `required`, never «*» or «(required)» in its label;
// a placeholder never repeats the label nor carries an instruction (that is a hint under the field). Read from the code
// of every field drawn with the form pattern (shell/form.tsx FormField, shell/formFields.tsx TextField and AreaField):
// selects, tick boxes and disabled or read-only fields are exempt. The same rules in a browser, on the forms as shown:
// e2e/console-next-forms.spec.js (audit).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOGS } from "../src/i18n";

const SRC = join(import.meta.dirname, "..", "src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });

/** The text of a JSX element's opening tag from `start` (at «<»): up to its «>» or «/>» outside braces and strings. */
function openingTag(s: string, start: number): { attrs: string; end: number; selfClosing: boolean } {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start + 1; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return { attrs: s.slice(start, i + 1), end: i + 1, selfClosing: s[i - 1] === "/" };
  }
  throw new Error("unclosed tag");
}

/** The value of attribute `name` in a tag's text: what follows `name=` (a {…} expression or a "…" string). */
function attr(tag: string, name: string): string | null {
  const m = new RegExp(String.raw`\s${name}=`).exec(tag);
  if (!m) return null;
  let i = m.index + m[0].length;
  if (tag[i] === '"') return tag.slice(i + 1, tag.indexOf('"', i + 1));
  let depth = 0;
  for (const start = i; i < tag.length; i++) {
    if (tag[i] === "{") depth++;
    else if (tag[i] === "}" && --depth === 0) return tag.slice(start + 1, i);
  }
  return null;
}
const has = (tag: string, name: string) => new RegExp(String.raw`\s${name}(?=[\s/>=])`).test(tag);
const texts = (expr: string | null) => [...(expr ?? "").matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`) as string);

/** A placeholder that is an instruction, not an example of a value: a sentence, or words that tell what to do. */
const INSTRUCTION = /[.!:]$|=|\b(optional|required|leave|empty|enter|write|type|choose|select|separated|markdown|plain text)\b/i;

interface Field {
  where: string;
  required: boolean;
  exempt: boolean;
  labels: string[];
  placeholders: string[];
}

/** Every field the pattern draws in the console's code, with what the rule needs to know. */
function fields(): Field[] {
  const found: Field[] = [];
  for (const f of files(SRC)) {
    const s = readFileSync(f, "utf8");
    // Only the pattern's own pieces (shell/form.tsx, shell/formFields.tsx and the files that import them): a page still
    // on the fields before the pattern (pages/knowledge/fields.tsx) is not held to its rules until it moves.
    if (!/[\\/]shell[\\/]form(Fields)?\.tsx$/.test(f) && !/from "[^"]*\/form(Fields)?"/.test(s)) continue;
    for (const m of s.matchAll(/<(TextField|AreaField|FormField)\b/g)) {
      const tag = openingTag(s, m.index);
      const line = s.slice(0, m.index).split("\n").length;
      const where = `${relative(SRC, f).replaceAll("\\", "/")}:${line}`;
      let control = tag.attrs;
      if (m[1] === "FormField") {
        // The control is the child: a select or a tick box is exempt; a text field's attributes are on it.
        if (tag.selfClosing) continue;
        const body = s.slice(tag.end, s.indexOf("</FormField>", tag.end));
        const input = /<(Input|Textarea|UnitInput)\b/.exec(body);
        if (!input) continue;
        control = openingTag(body, input.index).attrs;
        if (/type="(checkbox|radio|hidden)"/.test(control)) continue;
      }
      const placeholder = attr(control, "placeholder");
      found.push({
        where,
        required: has(control, "required"),
        exempt: has(control, "disabled") || has(control, "readOnly"),
        labels: texts(attr(tag.attrs, "label")),
        placeholders: placeholder === null ? [] : placeholder.includes("t(") ? texts(placeholder) : /^".*"$|^[^{(]/.test(placeholder) ? [placeholder.replace(/^"|"$/g, "")] : [],
      });
    }
  }
  return found;
}

const italian = new Map(Object.entries(CATALOGS.it ?? {}));

describe("the form pattern's fields", () => {
  const all = fields();

  it("are found in the code (the rule reads something)", () => {
    expect(all.length).toBeGreaterThan(40);
  });

  it("say «(facoltativo/a)» in the label when not required", () => {
    const missing = all.filter((f) => !f.required && !f.exempt && (!f.labels.length || f.labels.some((l) => !/\(optional\)/.test(l))));
    expect(missing.map((f) => `${f.where}: ${f.labels.join(" / ") || "(label not a literal text)"}`)).toEqual([]);
  });

  it("say it the same in both languages: «(optional)» in English is «(facoltativo/a/i/e)» in Italian, and the reverse", () => {
    const differ = [...italian].filter(([en, it]) => /\(optional\)/i.test(en) !== /\(facoltativ[oaie]\)/i.test(it)).map(([en, it]) => `${en} → ${it}`);
    expect(differ).toEqual([]);
  });

  it("mark a required field with `required`, never with «*» or «(required)» in the label", () => {
    const marked = all.flatMap((f) => f.labels.filter((l) => /\(required\)|\*\s*$/.test(l) || /obbligatori|\*\s*$/.test(italian.get(l) ?? "")).map((l) => `${f.where}: ${l}`));
    expect(marked).toEqual([]);
  });

  it("never repeat the label in the placeholder nor put an instruction there", () => {
    const wrong = all.flatMap((f) =>
      f.placeholders
        .filter((p) => f.labels.some((l) => l.toLowerCase() === p.toLowerCase()) || INSTRUCTION.test(p) || INSTRUCTION.test(italian.get(p) ?? ""))
        .map((p) => `${f.where}: «${p}»`),
    );
    expect(wrong).toEqual([]);
  });
});

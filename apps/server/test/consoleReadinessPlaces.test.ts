/**
 * Console, readiness check (1.0.55): an item that sends the person to a part of the widget editor names that part by
 * the editor's own label, never by a name typed into the text, and its link opens the editor on that part. A renamed
 * or removed category then fails here instead of sending people to a place that no longer exists.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const admin = join(import.meta.dirname, "..", "static", "admin");
const read = (file: string) => readFileSync(join(admin, file), "utf8");
const readiness = read("lib/readiness.js");

/** The widget editor's categories, key → label, as views/widgets.js lists them. */
const categories = new Map([...read("views/widgets.js").matchAll(/\bkey: "([a-z]+)",\s*label: tx\("([^"]+)"\)/g)].map((m) => [m[1]!, m[2]!]));
/** The categories the readiness links open, item → category key (WIDGET_SECTIONS in lib/readiness.js). */
const sections = Object.fromEntries([...(readiness.match(/WIDGET_SECTIONS = \{([^}]*)\}/)?.[1] ?? "").matchAll(/(\w+): "(\w+)"/g)].map((m) => [m[1]!, m[2]!]));

/** The fields the links bring into view, item → name of the editor's control (WIDGET_FIELDS). */
const fields = Object.fromEntries([...(readiness.match(/WIDGET_FIELDS = \{([^}]*)\}/)?.[1] ?? "").matchAll(/(\w+): "(\w+)"/g)].map((m) => [m[1]!, m[2]!]));
/** The widget form's controls, by name: `f.<name>`, each made as `<name>: h(` in views/widgets.js. */
const controls = new Set([...read("views/widgets.js").matchAll(/^ {4}(\w+): h\(/gm)].map((m) => m[1]!));
/** The fields a link may bring into view (LINKED_FIELDS in views/widgets.js): any other name in the address is ignored. */
const linked = [...(read("views/widgets.js").match(/LINKED_FIELDS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]!);

describe("readiness texts and links that name a part of the widget editor", () => {
  it("reads the editor's categories and the links' sections", () => {
    expect(categories.size).toBeGreaterThan(5);
    expect(categories.get("texts")).toBe("Texts for visitors");
    expect(Object.keys(sections).length).toBeGreaterThan(0);
  });

  it("opens a category the editor has", () => {
    for (const [item, key] of Object.entries(sections)) expect(categories.has(key), `${item} → ${key}`).toBe(true);
  });

  it("brings into view a field the editor has, for an item whose link opens a category", () => {
    expect(Object.keys(fields).length).toBeGreaterThan(0);
    for (const [item, name] of Object.entries(fields)) {
      expect(sections[item], `${item}: a field without a category`).toBeTruthy();
      expect(controls.has(name), `${item} → f.${name}`).toBe(true);
      expect(linked, `${item} → ${name}: a field the editor brings into view`).toContain(name);
    }
  });

  it("names a category by its label, the one its link opens", () => {
    // «… under “{0}”.», tx("<label>"): the label is the category's, and the item's link opens that same category.
    const named = [...readiness.matchAll(/case "([a-z_]+):[a-z_]*": return tx\("[^"]*under “\{0\}”\.", tx\("([^"]+)"\)\)/g)].map((m) => [m[1]!, m[2]!]);
    expect(named.map(([item]) => item)).toContain("privacy_notice");
    for (const [item, label] of named) {
      expect([...categories.values()], `${item}: «${label}»`).toContain(label);
      expect(categories.get(sections[item] ?? ""), `${item}: its link opens «${label}»`).toBe(label);
    }
  });

  it("types no place name into a text that points into the widget", () => {
    // A place typed into the sentence («…in the widget, under Start screen and header.») goes out of date unseen.
    const typed = [...readiness.matchAll(/tx\("([^"]*\bin the widget, under (?!“\{0\}”)[^"]*)"/g)].map((m) => m[1]);
    expect(typed).toEqual([]);
  });
});

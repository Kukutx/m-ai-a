/**
 * What an administrator reads in Italian names no variable, file, event or part of the product as the code calls it
 * (docs/console-texts.md, rule 4): the sentence says it in plain words, and what whoever manages the server looks for
 * stands folded under «Dettagli tecnici», written in the code and not in the catalogs. One check over every catalog.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { WebhookEventType } from "@m-ai-a/protocol";
import { describe, expect, it } from "vitest";

const apps = join(import.meta.dirname, "..", "..");
const next = join(apps, "console", "src", "i18n", "it");
const files = [join(apps, "server", "static", "admin", "i18n", "it.json"), ...readdirSync(next).map((f) => join(next, f))];
const entries = files.flatMap((file) => Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, string>).map(([en, text]) => ({ file: file.slice(apps.length + 1).replaceAll("\\", "/"), en, text })));

/** Each kind of word, with what to write instead. */
const FORBIDDEN: Record<string, { word: RegExp; instead: string }> = {
  alias: { word: /\balias\b/gi, instead: "«tipo di modello», con il nome che si vede (Standard, Veloce, Privato)" },
  variable: { word: /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g, instead: "che cosa fa chi gestisce il server; il nome sotto «Dettagli tecnici»" },
  file: { word: /(?<![\w/])\.env\b|\b[\w-]+\.(?:env|sh|js|ts|json|ya?ml|sql|log|conf|md|txt|xml)\b/g, instead: "che cosa contiene; il nome sotto «Dettagli tecnici»" },
  event: { word: new RegExp(`\\b(?:${WebhookEventType.options.map((e) => e.replace(".", "\\.")).join("|")})\\b`, "g"), instead: "l'evento con il suo nome nella pagina Webhook" },
  Inbox: { word: /\binbox\b/gi, instead: "«Richieste all'operatore»" },
  playbook: { word: /\bplaybooks?\b/gi, instead: "«procedura»" },
};

/** Files a website publishes under these names, whoever makes it: an office reads or writes them on its own site. */
const PUBLIC_FILES = ["robots.txt", "sitemap.xml", "llms.txt", "security.txt"];
/** Texts of the page with every component, for whoever builds the console: no administrator opens it. */
const FOR_DEVELOPERS = ["Every component in every variant, light and dark. The values come from packages/tokens/src/themes.ts; what you try here is not saved."];

const found = (text: string) =>
  Object.entries(FORBIDDEN).flatMap(([kind, { word, instead }]) => (text.match(word) ?? []).filter((w) => !PUBLIC_FILES.includes(w)).map((w) => `${kind} «${w}»: ${instead}`));

describe("console texts in Italian: no internal words", () => {
  it("reads the catalogs of both consoles", () => {
    expect(files.length).toBeGreaterThan(10);
    expect(entries.length).toBeGreaterThan(3000);
  });

  it("knows each kind of word, and the files a website publishes from ours", () => {
    const wrong = ["Nessun modello serve l'alias «x»", "Impostare SECRET_KEY_PREVIOUS", "nelle impostazioni (.env)", "Eseguire install.sh", "nessun webhook riceve handoff.requested", "resta nella Inbox", "le Playbook"];
    expect(wrong.filter((text) => found(text).length !== 1)).toEqual([]);
    expect(["Un file sitemap.xml o llms.txt", "Il robots.txt del sito", "gli assistenti aliasati", "https://www.example.com"].flatMap(found)).toEqual([]);
  });

  it("names none", () => {
    expect(entries.filter((e) => !FOR_DEVELOPERS.includes(e.en)).flatMap((e) => found(e.text).map((w) => `${e.file}: ${e.text} → ${w}`))).toEqual([]);
  });

  it("allows no text that is gone, and none that needs no exception", () => {
    expect(FOR_DEVELOPERS.filter((en) => !entries.some((e) => e.en === en && found(e.text).length))).toEqual([]);
  });
});

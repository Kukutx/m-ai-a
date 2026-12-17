/** Packs without a database: the one form and its checksum, the suggested addresses, slugs and input names. */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { canonicalJson, inputName, originOf, packChecksum, packText, slugify, suggestedAddress } from "../src/packs/form.js";

describe("the one form", () => {
  const doc = {
    info: { documents: { manuali: 3 } },
    widgets: [{ slug: "b", name: "B" }, { slug: "a", theme: { radius: 4, accentColor: "#000000" }, name: "A" }],
    format: "assistant-pack",
    id: "pk_1",
    formatVersion: 1,
  };

  it("orders the top, sorts sections by slug and keys, and ends with one line break", () => {
    const text = packText(doc);
    expect(text.indexOf('"format"')).toBeLessThan(text.indexOf('"id"'));
    expect(text.indexOf('"id"')).toBeLessThan(text.indexOf('"widgets"'));
    expect(text.indexOf('"widgets"')).toBeLessThan(text.indexOf('"info"'));
    expect(text.indexOf('"slug": "a"')).toBeLessThan(text.indexOf('"slug": "b"'));
    expect(text.indexOf('"accentColor"')).toBeLessThan(text.indexOf('"radius"'));
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).not.toContain("\r");
    expect(text).toContain('\n  "format": "assistant-pack",');
  });

  it("gives the same checksum to a file reformatted, reordered or with another info", () => {
    const sum = packChecksum(doc);
    const reordered = JSON.parse(JSON.stringify({ id: "pk_1", formatVersion: 1, format: "assistant-pack", widgets: [...doc.widgets].reverse(), info: {} }));
    expect(packChecksum(reordered)).toBe(sum);
    expect(packChecksum({ ...doc, info: { documents: { manuali: 9 } } })).toBe(sum);
    expect(packChecksum({ ...doc, id: "pk_2" })).not.toBe(sum);
  });

  it("writes keys that look like numbers in code-unit order, as RFC 8785 does", () => {
    const text = packText({ a: { "10": 1, "9": 2, b: 3 } });
    expect(text.indexOf('"10"')).toBeLessThan(text.indexOf('"9"'));
    expect(text.indexOf('"9"')).toBeLessThan(text.indexOf('"b"'));
    expect(canonicalJson({ b: [1, { "9": null, "10": "x" }], a: "é" })).toBe('{"a":"é","b":[1,{"10":"x","9":null}]}');
  });

  it("computes the checksum any tool can: NFC text, RFC 8785 JSON without info, sections sorted", () => {
    const composed = { ...doc, name: "Città" };
    const decomposed = { ...doc, name: "Città".normalize("NFD") };
    expect(packChecksum(decomposed)).toBe(packChecksum(composed));
    // Written out by hand, as another tool would.
    const jcs = '{"format":"assistant-pack","formatVersion":1,"id":"pk_1","name":"Città","widgets":[{"name":"A","slug":"a","theme":{"accentColor":"#000000","radius":4}},{"name":"B","slug":"b"}]}';
    expect(packChecksum(composed)).toBe(createHash("sha256").update(jcs, "utf8").digest("hex"));
  });
});

describe("export helpers", () => {
  it("suggests only the origin of an address that may carry a key anywhere", () => {
    expect(suggestedAddress("https://api.example", "origin")).toEqual({ suggested: "https://api.example", incomplete: false });
    expect(suggestedAddress("https://api.example/", "origin")).toEqual({ suggested: "https://api.example", incomplete: false });
    // A webhook's path, a query, a fragment, a user name: each may hold a key.
    expect(suggestedAddress("https://hooks.slack.example/services/T0/B0/s3cret", "origin")).toEqual({ suggested: "https://hooks.slack.example", incomplete: true });
    expect(suggestedAddress("https://api.example?key=s3cret", "origin")).toEqual({ suggested: "https://api.example", incomplete: true });
    expect(suggestedAddress("https://api.example#access_token=s3cret", "origin")).toEqual({ suggested: "https://api.example", incomplete: true });
    expect(suggestedAddress("https://bot:s3cret@shop.example", "origin")).toEqual({ suggested: "https://shop.example", incomplete: true });
    expect(suggestedAddress("https://shop.example:8443/orders/{id}", "origin")).toEqual({ suggested: "https://shop.example:8443", incomplete: true });
  });

  it("keeps the path of a crawled page, never its user name, query string or fragment", () => {
    expect(suggestedAddress("https://www.example.org/servizi/orari", "path")).toEqual({ suggested: "https://www.example.org/servizi/orari", incomplete: false });
    expect(suggestedAddress("https://www.example.org/p?page=2#top", "path")).toEqual({ suggested: "https://www.example.org/p", incomplete: true });
    expect(suggestedAddress("https://www.example.org/p#access_token=s3cret", "path")).toEqual({ suggested: "https://www.example.org/p", incomplete: true });
    expect(suggestedAddress("https://editor:s3cret@www.example.org/p", "path")).toEqual({ suggested: "https://www.example.org/p", incomplete: true });
  });

  it("reads a user name after three slashes as the URL parser does", () => {
    for (const kind of ["origin", "path"] as const) {
      const r = suggestedAddress("https:///bot:s3cret@shop.example/orders", kind);
      expect(r.suggested, kind).not.toContain("s3cret");
      expect(r.incomplete, kind).toBe(true);
    }
    expect(originOf("https:///bot:s3cret@shop.example/orders?k=1")).toBe("https://shop.example");
  });

  it("makes slugs and input names that are free", () => {
    expect(slugify("Sito del Comune — Città", new Set(), "widget")).toBe("sito-del-comune-citta");
    expect(slugify("Sito", new Set(["sito", "sito-2"]), "widget")).toBe("sito-3");
    expect(slugify("!!!", new Set(), "widget")).toBe("widget");
    expect(inputName(["source", "sito-comune", "X-Api-Key"], new Set())).toBe("source_sito_comune_x_api_key");
    expect(inputName(["action", "get_x", "url"], new Set(["action_get_x_url"]))).toBe("action_get_x_url_2");
  });
});

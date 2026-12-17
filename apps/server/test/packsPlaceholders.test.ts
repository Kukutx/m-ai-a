/** The import's checks without a database: placeholders and answers, and a file that cannot be trusted. */
import { describe, expect, it } from "vitest";
import { hasCredentials, PACK_LIMITS, type PackInput } from "@m-ai-a/protocol";
import { countBlockers, untrusted, versionBlockers } from "../src/packs/plan.js";
import { answerProblem, checkPlaceholders, fill, placeholderInHost } from "../src/packs/placeholders.js";

const input = (name: string, type: "address" | "secret", extra: Partial<PackInput> = {}): PackInput => ({ name, type, required: type === "address", ...extra });

describe("placeholders", () => {
  const inputs = [input("site", "address"), input("api_url", "address"), input("key", "secret")];
  const file = (over: Record<string, unknown>) => ({ sources: [], actions: [], mcpServers: [], ...over });
  const action = (url: string, headers: Record<string, string> = {}, more: Record<string, unknown> = {}) => ({ name: "a", url, headers, ...more });

  it("allows an address at the start of an address and a secret as a whole header", () => {
    const r = checkPlaceholders(file({ actions: [action("${api_url}/orders/{id}", { Authorization: "${key}" })] }), inputs);
    expect(r.blockers).toEqual([]);
    expect(r.uses.map((u) => [u.input, u.field, u.rest])).toEqual([
      ["api_url", ["url"], "/orders/{id}"],
      ["key", ["headers", "Authorization"], ""],
    ]);
  });

  it("leaves an undeclared ${x} as text", () => {
    expect(checkPlaceholders(file({ assistant: { instructions: "Use ${x} in templates" } }), inputs).blockers).toEqual([]);
  });

  it("refuses a declared one anywhere else", () => {
    const codes = (f: Record<string, unknown>) => checkPlaceholders(f, inputs).blockers.map((b) => `${b.code}@${b.path}`);
    expect(codes(file({ actions: [action("https://x.example/${api_url}")] }))).toEqual(["placeholder_misplaced@actions.0.url"]);
    expect(codes(file({ actions: [action("https://evil.example/${api_url}/orders")] }))).toEqual(["placeholder_misplaced@actions.0.url"]);
    expect(codes(file({ actions: [action("${site}.example.org/x")] }))).toEqual(["placeholder_misplaced@actions.0.url"]);
    expect(codes(file({ actions: [action("${key}")] }))).toEqual(["placeholder_misplaced@actions.0.url"]);
    expect(codes(file({ assistant: { instructions: "Call ${site}" } }))).toEqual(["placeholder_misplaced@assistant.instructions"]);
    expect(codes(file({ actions: [action("${site}/a${api_url}")] }))).toEqual(["placeholder_misplaced@actions.0.url"]);
  });

  it("refuses a header that is not exactly one secret", () => {
    const codes = (headers: Record<string, string>) => checkPlaceholders(file({ actions: [action("https://x.example", headers)] }), inputs).blockers.map((b) => b.code);
    expect(codes({ Authorization: "Bearer abc" })).toEqual(["header_not_secret"]);
    expect(codes({ Authorization: "Bearer ${key}" })).toEqual(["header_not_secret"]);
    expect(codes({ Authorization: "${site}" })).toEqual(["header_not_secret"]);
    expect(codes({ Authorization: "${undeclared}" })).toEqual(["header_not_secret"]);
    const src = { sources: [{ slug: "s", type: "api", url: "${site}", config: { headers: { "X-Key": "literal" } } }] };
    expect(checkPlaceholders(file(src), inputs).blockers.map((b) => `${b.code}@${b.path}`)).toEqual(["header_not_secret@sources.0.config.headers.X-Key"]);
  });

  it("checks answers: an address without a user name, a secret on one line", () => {
    expect(answerProblem(input("u", "address"), "https://bot:pw@x.example/")).toBe("address_credentials");
    expect(answerProblem(input("u", "address"), "ftp://x.example/")).toBe("address_invalid");
    expect(answerProblem(input("u", "address"), "https://x.example/api?key=1")).toBeNull();
    expect(answerProblem(input("k", "secret"), "a\nb")).toBe("secret_line_break");
    expect(answerProblem(input("k", "secret"), "x".repeat(4097))).toBe("secret_too_long");
    // A host the parser does not find, a user name the parser finds after three slashes.
    expect(answerProblem(input("u", "address"), "https://?")).toBe("address_invalid");
    expect(answerProblem(input("u", "address"), "https:///bot:pw@x.example/")).toBe("address_credentials");
    expect(hasCredentials("https:///bot:pw@x.example/")).toBe(true);
    expect(hasCredentials("https://x.example/a@b")).toBe(false);
  });

  it("fills addresses with the answer, else the suggestion, and empties headers", () => {
    const ins = [input("site", "address", { suggested: "https://comune.example" }), input("key", "secret")];
    const raw = file({ actions: [action("${site}/api", { Authorization: "${key}" })] });
    const { uses } = checkPlaceholders(raw, ins);
    const a = fill(raw, ins, uses, new Map([["site", "https://staging.example/"], ["key", "s3cret"]]));
    expect((a.doc.actions as { url: string; headers: object }[])[0]).toMatchObject({ url: "https://staging.example/api", headers: { Authorization: "" } });
    expect(JSON.stringify(a.doc)).not.toContain("s3cret");
    const b = fill(raw, ins, uses, new Map());
    expect((b.doc.actions as { url: string }[])[0]!.url).toBe("https://comune.example/api");
    expect(b.from.get(JSON.stringify(["actions", "0", "url"]))).toEqual({ input: "site", by: "suggested" });
  });
});

describe("addresses written in a file", () => {
  const inputs = [input("api_url", "address"), input("key", "secret")];
  const codes = (actions: object[]) => checkPlaceholders({ actions }, inputs).blockers.map((b) => `${b.code}@${b.path}`);

  it("have no user name, query string or fragment: they would be kept in every copy of the file", () => {
    expect(codes([{ name: "a", url: "https://x.example/orders/{id}", headers: {} }])).toEqual([]);
    expect(codes([{ name: "a", url: "https://bot:pw@x.example/orders" }])).toEqual(["address_credentials@actions.0.url"]);
    expect(codes([{ name: "a", url: "https:///bot:pw@x.example/orders" }])).toEqual(["address_credentials@actions.0.url"]);
    expect(codes([{ name: "a", url: "https://x.example/orders?key=1" }])).toEqual(["address_query@actions.0.url"]);
    expect(codes([{ name: "a", url: "https://x.example/orders#access_token=1" }])).toEqual(["address_query@actions.0.url"]);
    // An input's answer may have a query: the answer is not kept in the file.
    expect(codes([{ name: "a", url: "${api_url}?page=1" }])).toEqual([]);
  });

  it("are compared as lists of keys: a key with a dot in it is not a path", () => {
    const r = checkPlaceholders({ actions: [{ name: "a", url: "https://x.example" }], "actions.0.url": "${api_url}" }, inputs);
    expect(r.uses).toEqual([]);
    expect(r.blockers.map((b) => b.code)).toEqual(["placeholder_misplaced"]);
  });

  it("name an action's host only literally: never with a {placeholder} the model fills", () => {
    expect(placeholderInHost("https://{host}/orders")).toBe(true);
    expect(placeholderInHost("https://api.{region}.example/orders")).toBe(true);
    expect(placeholderInHost("{scheme}://api.example/orders")).toBe(true);
    expect(placeholderInHost("https://api.example/orders/{id}?q={q}")).toBe(false);
    expect(placeholderInHost("https://api.example:8443/{id}")).toBe(false);
  });
});

describe("an untrusted file", () => {
  it("is refused when too deep or with keys that change objects", () => {
    let deep: Record<string, unknown> = { x: 1 };
    for (let i = 0; i < PACK_LIMITS.depth; i++) deep = { d: deep };
    expect(untrusted(deep).map((b) => b.details?.reason)).toEqual(["too_deep"]);
    expect(untrusted(JSON.parse('{"assistant":{"__proto__":{"x":1}},"constructor":1}')).map((b) => `${b.path}:${b.details?.reason}`).sort()).toEqual([
      "assistant.__proto__:forbidden_key",
      "constructor:forbidden_key",
    ]);
    expect(untrusted([1]).map((b) => b.code)).toEqual(["file_invalid"]);
    expect(untrusted(JSON.parse('{"x":{"prototype":1}}')).map((b) => `${b.path}:${b.details?.reason}`)).toEqual(["x.prototype:forbidden_key"]);
    // Inside lists too, and lists count as levels.
    expect(untrusted(JSON.parse('{"widgets":[{"theme":{"constructor":1}}]}')).map((b) => `${b.path}:${b.details?.reason}`)).toEqual(["widgets.0.theme.constructor:forbidden_key"]);
    let list: unknown = "x";
    for (let i = 0; i < PACK_LIMITS.depth; i++) list = [list];
    expect(untrusted({ deep: list }).map((b) => b.details?.reason)).toEqual(["too_deep"]);
  });

  it("is refused when newer, or needing a feature this version does not know", () => {
    const base = { format: "assistant-pack", formatVersion: 1, minProductVersion: "1.0.44", requires: [] as string[] };
    expect(versionBlockers({ ...base, format: "other" }, "1.0.44").map((b) => b.code)).toEqual(["format_unknown"]);
    expect(versionBlockers({ ...base, formatVersion: 2 }, "1.0.44").map((b) => b.code)).toEqual(["format_newer"]);
    expect(versionBlockers({ ...base, minProductVersion: "1.0.45" }, "1.0.44").map((b) => b.code)).toEqual(["product_older"]);
    expect(versionBlockers({ ...base, minProductVersion: "1.0.9" }, "1.0.44")).toEqual([]);
    expect(versionBlockers({ ...base, requires: ["when"] }, "1.0.44").map((b) => b.code)).toEqual(["requires_unknown"]);
  });

  it("is refused with more than a pack holds, naming what", () => {
    const many = (n: number, f: (i: number) => object) => Array.from({ length: n }, (_, i) => f(i));
    const r = countBlockers({
      widgets: many(PACK_LIMITS.widgets + 1, (i) => ({ slug: `w${i}` })),
      sources: [{ answers: many(PACK_LIMITS.answersPerSource + 1, () => ({})) }],
      evalSuites: [{ cases: many(PACK_LIMITS.casesPerSuite + 1, () => ({})) }],
    });
    expect(r.map((b) => `${b.path}:${b.details?.what}:${b.details?.count}`)).toEqual([
      `widgets:widgets:${PACK_LIMITS.widgets + 1}`,
      `sources.0.answers:answers:${PACK_LIMITS.answersPerSource + 1}`,
      `evalSuites.0.cases:cases:${PACK_LIMITS.casesPerSuite + 1}`,
    ]);
    // Answers in all: within each source's limit, beyond the file's.
    const perSource = PACK_LIMITS.answersPerSource;
    const sources = many(Math.ceil(PACK_LIMITS.answers / perSource) + 1, () => ({ answers: many(perSource, () => ({})) }));
    expect(countBlockers({ sources }).map((b) => `${b.path}:${b.details?.what}`)).toEqual(["sources:answers"]);
  });

  it("is refused bigger than an export may be, with the size", () => {
    const r = countBlockers({ description: "x".repeat(PACK_LIMITS.bytes) });
    expect(r.map((b) => b.code)).toEqual(["too_large"]);
    expect(r[0]!.details).toMatchObject({ maximum: PACK_LIMITS.bytes });
    expect(r[0]!.details!.size).toBeGreaterThan(PACK_LIMITS.bytes);
    expect(countBlockers({ description: "x".repeat(PACK_LIMITS.bytes - 100) })).toEqual([]);
  });
});

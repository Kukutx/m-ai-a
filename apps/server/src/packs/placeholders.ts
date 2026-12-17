/**
 * Inputs and placeholders. A declared `${name}` stands in two places only: an `address` at the very start of the
 * address of a source, an action or an MCP server (followed by `/`, `?`, `#` or nothing), and a `secret` as the
 * whole value of a request header. Anywhere else it is refused: `"${site}.example.org/x"` would send a typed key to
 * a host the file chose. An undeclared `${…}` is ordinary text. A header value is always exactly one secret
 * placeholder, and an address written in the file has no user name, query string or fragment: a literal key in a
 * file would be kept in every copy of it. Places are compared as lists of keys, so a key with a dot in it never
 * stands for a path.
 */
import { hasCredentials, PACK_SECRET_MAX, type ImportIssue, type PackInput, type PackSection } from "@m-ai-a/protocol";
import { addressParts, hostOf, pathOf, stringsOf } from "./form.js";
import { headerMaps, type Form } from "./objects.js";

const PLACEHOLDER = /\$\{([^{}]*)\}/g;

/** Where an address placeholder may stand: the `url` of an object of these sections. */
const OBJECT_SECTIONS: PackSection[] = ["sources", "actions", "mcpServers"];

export interface Use {
  input: string;
  /** Object key (`sources/servizi`). */
  key: string;
  section: PackSection;
  index: number;
  /** `["url"]`, or a header's keys (`["config", "headers", "Authorization"]`). */
  field: string[];
  /** Text after the placeholder (address inputs). */
  rest: string;
}

/** The key of a place in a file, compared as a list. */
export const placeKey = (keys: (string | number)[]): string => JSON.stringify(keys.map(String));

const issue = (code: string, path: string, message: string, details?: Record<string, unknown>): ImportIssue => ({ code, path, message, ...(details ? { details } : {}) });

const objectKey = (section: PackSection, o: unknown, index: number) => {
  const r = (o ?? {}) as Form;
  const slug = typeof r.slug === "string" ? r.slug : typeof r.name === "string" ? r.name : String(index);
  return `${section}/${slug}`;
};

/** What an address written in a file must not have: a user name or password, a query string, a fragment. */
function literalProblem(address: string): { code: string; message: string } | null {
  if (hasCredentials(address)) return { code: "address_credentials", message: "an address in a file has no user name or password: make it an address input" };
  const p = addressParts(address);
  if (p && (p.query || p.fragment)) return { code: "address_query", message: "an address in a file has no query string or fragment, which may hold a key: make it an address input" };
  return null;
}

/**
 * The placeholders of a raw file checked against its inputs: blockers (`placeholder_misplaced`, `header_not_secret`,
 * and `address_credentials` or `address_query` for an address written in the file) and the uses that are allowed.
 */
export function checkPlaceholders(raw: Form, inputs: PackInput[]): { blockers: ImportIssue[]; uses: Use[] } {
  const declared = new Map(inputs.map((i) => [i.name, i]));
  const blockers: ImportIssue[] = [];
  const uses: Use[] = [];
  /** Places where a placeholder is allowed, with what it may be. */
  const allowed = new Map<string, { kind: "address" | "header"; section: PackSection; index: number; field: string[] }>();
  for (const section of OBJECT_SECTIONS) {
    const list = Array.isArray(raw[section]) ? (raw[section] as unknown[]) : [];
    list.forEach((o, index) => {
      if (!o || typeof o !== "object" || Array.isArray(o)) return;
      allowed.set(placeKey([section, index, "url"]), { kind: "address", section, index, field: ["url"] });
      const url = (o as Form).url;
      if (typeof url === "string" && ![...url.matchAll(PLACEHOLDER)].some((m) => declared.has(m[1]!))) {
        const problem = literalProblem(url);
        if (problem) blockers.push(issue(problem.code, pathOf([section, index, "url"]), problem.message));
      }
      for (const { path, headers } of headerMaps(section, o as Form)) {
        for (const [name, value] of Object.entries(headers)) {
          const field = [...path, name];
          allowed.set(placeKey([section, index, ...field]), { kind: "header", section, index, field });
          const one = typeof value === "string" ? /^\$\{([^{}]*)\}$/.exec(value) : null;
          const input = one && declared.has(one[1]!) ? declared.get(one[1]!) : undefined;
          if (!input || input.type !== "secret") {
            blockers.push(issue("header_not_secret", pathOf([section, index, ...field]), "a header's value in a file must be exactly one secret input such as ${api_key}", { header: name }));
          }
        }
      }
    });
  }
  for (const [keys, text] of stringsOf(raw)) {
    if (keys[0] === "info" || (keys.length === 3 && keys[0] === "inputs" && keys[2] === "name")) continue;
    const found = [...text.matchAll(PLACEHOLDER)].filter((m) => declared.has(m[1]!));
    if (!found.length) continue;
    const place = allowed.get(placeKey(keys));
    const first = found[0]!;
    const input = declared.get(first[1]!)!;
    const list = place ? (raw[place.section] as unknown[]) : [];
    const key = place ? objectKey(place.section, list[place.index], place.index) : "";
    // What follows the placeholder, read from where it ends.
    const rest = text.slice(first.index + first[0].length);
    if (place?.kind === "address" && found.length === 1 && first.index === 0 && input.type === "address" && /^($|[/?#])/.test(rest)) {
      uses.push({ input: input.name, key, section: place.section, index: place.index, field: ["url"], rest });
      continue;
    }
    if (place?.kind === "header" && found.length === 1 && text === first[0] && input.type === "secret") {
      uses.push({ input: input.name, key, section: place.section, index: place.index, field: place.field, rest: "" });
      continue;
    }
    // A header with something else in it is already header_not_secret.
    if (place?.kind === "header") continue;
    blockers.push(
      issue(
        "placeholder_misplaced",
        pathOf(keys),
        "an address input stands only at the start of the address of a source, an action or an MCP server; a secret only as the whole value of a header",
        { inputs: found.map((m) => m[1]) },
      ),
    );
  }
  return { blockers, uses };
}

/** Why an answer cannot be used, or null. */
export function answerProblem(input: PackInput, answer: string): string | null {
  if (input.type === "secret") {
    if (/[\r\n]/.test(answer)) return "secret_line_break";
    return answer.length > PACK_SECRET_MAX ? "secret_too_long" : null;
  }
  if (answer.length > 2048 || !/^https?:\/\/\S+$/i.test(answer) || !hostOf(answer)) return "address_invalid";
  return hasCredentials(answer) ? "address_credentials" : null;
}

/**
 * True when an address names its scheme or host with a `{placeholder}`: an action fills those from what the model
 * sends, so the model would choose the host that receives the request and its headers.
 */
export function placeholderInHost(address: string): boolean {
  const m = /^([^:/?#]*):?\/*([^/?#]*)/.exec(address);
  return !!m && /[{}]/.test(`${m[1] ?? ""}${m[2] ?? ""}`);
}

/** An address that stands in for one not given yet, so the rest of the file can be checked. */
export const STAND_IN = "https://input.invalid";

export interface Filled {
  /** The file with each address filled in (answer, else suggestion, else STAND_IN) and header values empty. */
  doc: Form;
  /** Where each filled address came from, by place (placeKey of `[section, index, "url"]`). */
  from: Map<string, { input: string; by: "answer" | "suggested" | "stand-in" }>;
}

/** Fills the placeholders of the uses: addresses with the answer, the suggestion or a stand-in; headers empty. */
export function fill(raw: Form, inputs: PackInput[], uses: Use[], answers: ReadonlyMap<string, string>): Filled {
  const doc = structuredClone(raw);
  const byName = new Map(inputs.map((i) => [i.name, i]));
  const from: Filled["from"] = new Map();
  for (const u of uses) {
    const input = byName.get(u.input)!;
    const target = (doc[u.section] as Form[])[u.index]!;
    if (input.type === "secret") {
      let o: Form = target;
      for (const p of u.field.slice(0, -1)) o = o[p] as Form;
      o[u.field.at(-1)!] = "";
      continue;
    }
    const answer = answers.get(u.input);
    const usable = answer !== undefined && answer !== "" && !answerProblem(input, answer);
    const value = usable ? answer : (input.suggested ?? STAND_IN);
    target.url = `${value.replace(/\/+$/, (m) => (u.rest.startsWith("/") ? "" : m))}${u.rest}`;
    from.set(placeKey([u.section, u.index, "url"]), { input: u.input, by: usable ? "answer" : input.suggested ? "suggested" : "stand-in" });
  }
  return { doc, from };
}

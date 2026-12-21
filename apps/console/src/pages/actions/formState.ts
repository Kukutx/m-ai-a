/**
 * What the forms of the Actions, MCP servers and Playbooks pages share, as data: whether a form holds changes, the
 * saved item with this person's changes put back after someone else's save (C15), a JSON field read, the revision
 * an edit is sent with, and a search over a list.
 */

/** Whether a form holds changes not saved yet. */
export const changed = <T extends object>(a: T, b: T): boolean => JSON.stringify(a) !== JSON.stringify(b);

/**
 * After someone else saved the item: the saved values, with every field this person changed since the form opened
 * put back ("Reload and keep my changes"). A field both changed keeps this person's value: they see it.
 */
export function keepMyChanges<T extends object>(opened: T, mine: T, saved: T): T {
  const out = { ...saved };
  for (const k of Object.keys(mine) as (keyof T)[]) {
    if (JSON.stringify(opened[k]) !== JSON.stringify(mine[k])) out[k] = mine[k];
  }
  return out;
}

/** The revision of an item, once the server gives one (the revision check). */
export const revisionOf = (x: unknown): number | undefined => {
  const r = (x as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

/** A JSON field as typed: its value, or why it cannot be sent. */
export type JsonRead<T> = { ok: true; value: T } | { ok: false; why: "json" | "object" | "texts" };

/** A JSON object typed in a field (the parameters' schema). */
export function readObject(text: string): JsonRead<Record<string, unknown>> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ok: false, why: "json" };
  }
  return v && typeof v === "object" && !Array.isArray(v) ? { ok: true, value: v as Record<string, unknown> } : { ok: false, why: "object" };
}

/** Headers typed as a JSON object of texts. Empty: none typed (the saved ones are kept). */
export function readHeaders(text: string): JsonRead<Record<string, string> | undefined> {
  if (!text.trim()) return { ok: true, value: undefined };
  const o = readObject(text);
  if (!o.ok) return o;
  return Object.values(o.value).every((v) => typeof v === "string") ? { ok: true, value: o.value as Record<string, string> } : { ok: false, why: "texts" };
}

/** Text without case or accents, for a search ("Città" finds "citta"). */
export const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** Whether any of the fields holds the words searched (each word somewhere). An empty search matches everything. */
export function matches(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fold(fields.filter(Boolean).join("\n"));
  return words.every((w) => text.includes(w));
}

/** Seconds as typed in a number field → whole milliseconds for the API ("2.5" → 2500). */
export const secondsToMs = (value: string): number => Math.round(Number(value) * 1000);

/** Milliseconds from the API → seconds for a number field (10000 → "10"). */
export const msToSeconds = (ms: number): string => String(ms / 1000);

/**
 * The input fields of a JSON Schema with what the AI model reads about each (name, type, required, default,
 * description), nested ones as a.b and list items as a[]. Presentation only: the raw schema is shown too.
 */
export interface SchemaField {
  path: string;
  type: string;
  required: boolean;
  def: string | null;
  description: string;
}

export function schemaFields(schema: unknown, path = "", out: SchemaField[] = [], depth = 0): SchemaField[] {
  if (!schema || typeof schema !== "object" || depth > 5 || out.length >= 100) return out;
  const s = schema as { required?: unknown; properties?: unknown };
  const required = new Set(Array.isArray(s.required) ? (s.required as unknown[]) : []);
  const props = s.properties && typeof s.properties === "object" ? (s.properties as Record<string, unknown>) : {};
  for (const [k, raw] of Object.entries(props)) {
    if (out.length >= 100) break;
    const v = (raw && typeof raw === "object" ? raw : {}) as { type?: unknown; enum?: unknown; default?: unknown; description?: unknown; items?: unknown };
    const p = path ? `${path}.${k}` : k;
    const type = Array.isArray(v.type) ? v.type.join(" | ") : typeof v.type === "string" ? v.type : Array.isArray(v.enum) ? "enum" : "";
    out.push({ path: p, type, required: required.has(k), def: "default" in v ? JSON.stringify(v.default) : null, description: typeof v.description === "string" ? v.description : "" });
    schemaFields(v, p, out, depth + 1);
    if (v.items && typeof v.items === "object") schemaFields(v.items, `${p}[]`, out, depth + 1);
  }
  return out;
}

/**
 * A name made from a title, as the model reads it ("Rimborsi e resi" → "rimborsi_e_resi"): lower-case letters, digits
 * and _, starting with a letter, at most `max` long. Empty when fewer than `min` characters fit.
 */
export function nameFromTitle(title: string, max: number, min = 1): string {
  const base = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, max)
    .replace(/_+$/, "");
  return base.length >= min ? base : "";
}

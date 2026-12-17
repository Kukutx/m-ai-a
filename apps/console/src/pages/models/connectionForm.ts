/**
 * The form to connect or change a model, as data: what it starts with (a new connection, or a saved one), what it
 * sends (POST, or PATCH with the revision it read), what a test sends, and, after "someone else saved meanwhile",
 * the saved connection with this person's own changes put back on it. The key is never read back: the field starts
 * empty, and left empty it keeps the saved key.
 */
import type { ModelConnection, Region } from "@m-ai-a/protocol";
import type { I18n } from "@m-ai-a/ui/i18n";
import { ALIAS_PATTERN, PRESETS, presetById, presetLabel, presetOf, USUAL_ALIASES, type Preset, type PresetId } from "./modelWords";

export interface ConnectionForm {
  preset: PresetId;
  name: string;
  baseUrl: string;
  /** Typed only: never the saved key. */
  apiKey: string;
  model: string;
  contextTokens: string;
  vision: boolean;
  enabled: boolean;
  trusted: boolean;
  /** The types ticked, among those offered. */
  aliases: string[];
  /** A new type written in the form ("support"). */
  other: string;
  /** "" = automatic. */
  region: "" | Region;
  inPrice: string;
  outPrice: string;
  availableUntil: string;
  outputMarking: string;
}

export function newForm(t: I18n["t"]): ConnectionForm {
  const p = PRESETS[0]!;
  return {
    preset: p.id,
    name: presetLabel(t, p),
    baseUrl: p.baseUrl,
    apiKey: "",
    model: "",
    contextTokens: "",
    vision: false,
    enabled: true,
    trusted: false,
    aliases: ["standard"],
    other: "",
    region: "",
    inPrice: "",
    outPrice: "",
    availableUntil: "",
    outputMarking: "",
  };
}

const text = (n: number | null | undefined) => (n == null ? "" : String(n));

export function formOf(c: ModelConnection): ConnectionForm {
  return {
    preset: presetOf(c).id,
    name: c.name,
    baseUrl: c.baseUrl ?? "",
    apiKey: "",
    model: c.model,
    contextTokens: text(c.contextTokens),
    vision: c.vision,
    enabled: c.enabled,
    trusted: c.trustedPrivate,
    aliases: [...c.aliases],
    other: "",
    // A region set by hand; the automatic one is the first choice.
    region: c.regionAuto === false && c.region ? c.region : "",
    inPrice: text(c.inputPricePerMillion),
    outPrice: text(c.outputPricePerMillion),
    availableUntil: c.availableUntil ?? "",
    outputMarking: c.outputMarking ?? "",
  };
}

/**
 * The form for another kind: its address, and its name when the person has not written one (empty, or another kind's
 * name).
 */
export function withPreset(t: I18n["t"], f: ConnectionForm, id: PresetId): ConnectionForm {
  const p = presetById(id);
  const named = f.name.trim() !== "" && !PRESETS.some((q) => presetLabel(t, q) === f.name);
  return { ...f, preset: id, baseUrl: p.baseUrl, name: named ? f.name : presetLabel(t, p) };
}

/** The types offered: the usual three, those in use, and those of this connection. */
export function aliasChoices(inUse: readonly string[], own: readonly string[] = []): string[] {
  return [...new Set([...USUAL_ALIASES, ...inUse, ...own])];
}

/** The types chosen, the new one written included; `otherWrong` when that one is not a valid name. */
export function chosenAliases(f: ConnectionForm): { aliases: string[]; otherWrong: boolean } {
  const other = f.other.trim();
  const otherWrong = other !== "" && !ALIAS_PATTERN.test(other);
  return { aliases: [...new Set([...f.aliases, ...(other && !otherWrong ? [other] : [])])], otherWrong };
}

const PRIVATE = "private";

/** Private cannot be chosen: the model is outside your network and not approved for confidential data. */
export const privateBlocked = (f: Pick<ConnectionForm, "trusted">, outside: boolean): boolean => outside && !f.trusted;

const num = (v: string): number | null => (v.trim() === "" ? null : Number(v));

/**
 * What the form saves. `outside`: the model is outside your network (by the server's rule), so it may answer for
 * Private only when approved for confidential data.
 */
export function saveBody(f: ConnectionForm, outside: boolean) {
  const p = presetById(f.preset);
  const claude = p.provider === "anthropic";
  return {
    name: f.name.trim(),
    provider: p.provider,
    baseUrl: f.baseUrl.trim() || null,
    model: f.model.trim(),
    // A service outside your network answers for Private only when approved for confidential data.
    aliases: chosenAliases(f).aliases.filter((a) => a !== PRIVATE || !privateBlocked(f, outside)),
    // Claude models always see images.
    vision: claude || f.vision,
    contextTokens: !claude && f.contextTokens.trim() ? Number(f.contextTokens) : null,
    enabled: f.enabled,
    trustedPrivate: outside && f.trusted,
    inputPricePerMillion: num(f.inPrice),
    outputPricePerMillion: num(f.outPrice),
    availableUntil: f.availableUntil || null,
    outputMarking: f.outputMarking || null,
    region: f.region || null,
    ...(f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : {}),
  };
}

/** The body of PATCH /model-connections/{id}: everything the form shows, with the revision it read when the server gives one. */
export function patchBody(f: ConnectionForm, outside: boolean, revision: number | undefined) {
  return { ...saveBody(f, outside), ...(revision !== undefined ? { revision } : {}) };
}

/** What a test or a list of the server's models is asked with: the key typed, else the saved connection's own. */
export function probeBody(f: ConnectionForm, connectionId: string | null) {
  const p: Preset = presetById(f.preset);
  return {
    provider: p.provider,
    baseUrl: f.baseUrl.trim() || null,
    ...(f.model.trim() ? { model: f.model.trim() } : {}),
    ...(f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : connectionId ? { connectionId } : {}),
  };
}

/** The question about where a model with these details would send the data (GET /model-connections/location). */
export function locationQuery(f: ConnectionForm): string {
  const q = new URLSearchParams({ provider: presetById(f.preset).provider });
  if (f.baseUrl.trim()) q.set("baseUrl", f.baseUrl.trim());
  if (f.model.trim()) q.set("model", f.model.trim());
  return q.toString();
}

/**
 * After someone else saved the connection: the saved values, with every field this person changed since the form
 * opened put back. Also the fields both changed keep this person's value: they see it.
 */
export function keepMyChanges(opened: ConnectionForm, mine: ConnectionForm, saved: ConnectionForm): ConnectionForm {
  const out = { ...saved } as Record<keyof ConnectionForm, unknown>;
  for (const k of Object.keys(mine) as (keyof ConnectionForm)[]) {
    if (JSON.stringify(opened[k]) !== JSON.stringify(mine[k])) out[k] = mine[k];
  }
  return out as unknown as ConnectionForm;
}

/** Whether the form holds changes not saved yet. */
export const changed = (a: ConnectionForm, b: ConnectionForm): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** The revision of a connection, once the server gives one (the revision check of plan §20). */
export const revisionOf = (c: unknown): number | undefined => {
  const r = (c as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

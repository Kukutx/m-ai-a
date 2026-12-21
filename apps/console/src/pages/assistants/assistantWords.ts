/**
 * The Assistants page's words: what each setting is called (the editor, the version history and the list of changes
 * before a save say it the same way), the built-in visitor texts, the choices of tone, length, form of address and
 * answers without an AI model, and the notes the server writes in English (views/assistants.js CONFIG_LABELS,
 * CONFIG_PARTS, QUOTES_FLOORS, SERVER_NOTES).
 */
import { DEFAULT_HANDOFF_MESSAGE, DEFAULT_REFUSAL_MESSAGE, DEFAULT_SUPPORT_MESSAGE } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";

type T = I18n["t"];

/** Visitor texts with a built-in wording: stored in English, each visitor reads them in their own language. */
export type BuiltInKind = "handoff" | "refusal" | "support";

export const STANDARD_TEXTS: Record<BuiltInKind, string> = {
  handoff: DEFAULT_HANDOFF_MESSAGE,
  refusal: DEFAULT_REFUSAL_MESSAGE,
  support: DEFAULT_SUPPORT_MESSAGE,
};

/** The built-in wordings as the console shows them (in its language). */
const SHOWN: Record<BuiltInKind, string> = {
  handoff: msg("I've passed your request to a member of staff. We'll get back to you as soon as possible."),
  refusal: msg("Sorry, I can't help with that. Is there something else I can help you with?"),
  support: msg(
    "It sounds like you may be going through a hard time. You don't have to face it alone: please reach out to someone you trust, or contact a local crisis line or emergency services if you are in danger.",
  ),
};

/** Built-in wordings of earlier releases, still stored on older assistants: shown and treated as built-in. */
const EARLIER: Partial<Record<BuiltInKind, readonly string[]>> = {
  handoff: ["I've passed this conversation to our team. Someone will get back to you as soon as possible.", "I've passed this conversation to our team."],
};

/** Whether a stored visitor text is the built-in one (current or earlier wording). */
export const isStandardText = (kind: BuiltInKind, stored: unknown): boolean =>
  typeof stored === "string" && (stored.trim() === STANDARD_TEXTS[kind] || (EARLIER[kind] ?? []).includes(stored.trim()));

/** The built-in texts in the console's language. */
export const builtInShown = (t: T): Record<BuiltInKind, string> => ({ handoff: t(SHOWN.handoff), refusal: t(SHOWN.refusal), support: t(SHOWN.support) });

/** A stored visitor text as the console shows it: a built-in one in the console's language. */
export const shownText = (t: T, kind: BuiltInKind, stored: string): string => (isStandardText(kind, stored) ? builtInShown(t)[kind] : stored);

export const TONES: readonly (readonly [string, string])[] = [
  ["neutral", msg("Neutral")],
  ["friendly", msg("Friendly")],
  ["formal", msg("Formal")],
];
export const LENGTHS: readonly (readonly [string, string])[] = [
  ["short", msg("Short")],
  ["medium", msg("Medium")],
  ["detailed", msg("Detailed")],
];
/** The form of address (style.address, 1.0.47): kept apart from the tone. */
export const ADDRESSES: readonly (readonly [string, string])[] = [
  ["default", msg("The usual one of each language")],
  ["formal", msg("Formal (Lei, Sie, vous)")],
  ["informal", msg("Informal (tu, du)")],
];

/** Floors offered for answers that only quote passages (style.quotesMinRelevance); "" = the server's setting. */
export const QUOTES_FLOORS: readonly (readonly [string, string])[] = [
  ["", msg("Server setting (normally Lenient)")],
  ["0", msg("Off: quote the closest passages, even unrelated ones")],
  ["0.25", msg("Lenient")],
  ["0.5", msg("Strict")],
];

/** A floor as the console names it; another value set through the API shows as a number. */
export function quotesFloorText(t: T, lang: string, v: number | null | undefined): string {
  const key = v === null || v === undefined ? "" : String(v);
  const known = QUOTES_FLOORS.find(([x]) => x === key);
  return known ? t(known[1]) : t("Custom: {0}", Number(v).toLocaleString(lang));
}

export const MODEL_TYPES: Record<string, string> = { standard: msg("Standard"), fast: msg("Fast"), private: msg("Private") };
/** A model alias by its type's name ("Standard"); another alias as it is named. */
export const typeName = (t: T, alias: string): string => (MODEL_TYPES[alias] ? t(MODEL_TYPES[alias]!) : alias);

/** What each setting is called, by its key in the API, in the order of the editor. */
export const CONFIG_LABELS: Record<string, string> = {
  name: msg("Name"),
  instructions: msg("Instructions"),
  modelAlias: msg("Model type"),
  mainLanguage: msg("Language of the main texts"),
  greeting: msg("Greeting"),
  suggestions: msg("Suggested questions"),
  placeholder: msg("Input placeholder"),
  disclaimer: msg("Disclaimer"),
  texts: msg("Texts in other languages"),
  suggestionSources: msg("Suggested questions: also show"),
  sourceIds: msg("Knowledge sources"),
  groundedOnly: msg("Sources only"),
  playbookIds: msg("Playbooks"),
  officialSources: msg("Official websites"),
  lawSources: msg("Law texts"),
  style: msg("Tone, length and time zone"),
  followUps: msg("Follow-up suggestions"),
  redactPii: msg("Mask personal data"),
  memory: msg("Memory"),
  handoff: msg("Human handoff"),
  guardrails: msg("Guardrails"),
  queryRewrite: msg("Query rewriting"),
  agenticSearch: msg("Extra searches"),
  actionIds: msg("Actions"),
  mcpServerIds: msg("MCP servers"),
  clientTools: msg("Page tools"),
};

/** Parts the server names on their own in a version's changes, beside the field's own label. */
export const CHANGE_LABELS: Record<string, string> = {
  ...CONFIG_LABELS,
  "style.quotesMinRelevance": msg("Answers without an AI model"),
  "style.address": msg("Form of address"),
};

/** The notes the server writes in English (an item deleted elsewhere, a restore), in the console's language; others as written. */
export function noteText(t: T, note: string): string {
  const rules: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^Removed with the deleted source "(.*)"$/s, (m) => t("Removed with the deleted source \"{0}\"", m[1])],
    [/^Removed with the deleted action "(.*)"$/s, (m) => t("Removed with the deleted action \"{0}\"", m[1])],
    [/^Removed with the deleted MCP server "(.*)"$/s, (m) => t("Removed with the deleted MCP server \"{0}\"", m[1])],
    [/^Removed with the deleted playbook "(.*)"$/s, (m) => t("Removed with the deleted playbook \"{0}\"", m[1])],
    [/^Restored version (\d+)$/, (m) => t("Restored version {0}", m[1])],
    [/^Restored version (\d+) \(left out (\d+) deleted references?\)$/, (m) => t("Restored version {0} (left out {1} deleted items)", m[1], m[2])],
    [/^Added a suggested question from Insights$/, () => t("Added a suggested question from Insights")],
  ];
  for (const [re, say] of rules) {
    const m = re.exec(note);
    if (m) return say(m);
  }
  return note;
}

/** Which rule stopped an answer in the preview, by GuardrailKind. */
export { GUARDRAIL_LABELS } from "../conversations/conversationText";

/** The categories of the editor, in order: their key, the name on the tab and one line about each. */
export const SECTIONS = [
  { key: "general", label: msg("General"), intro: msg("Name, instructions and the type of AI model.") },
  { key: "texts", label: msg("Texts for visitors"), intro: msg("Greeting, suggested questions and the other texts visitors read, in each language.") },
  { key: "knowledge", label: msg("Knowledge"), intro: msg("What the assistant answers from.") },
  { key: "official", label: msg("Official websites and laws"), intro: msg("What it may read beyond your own sources, when they do not answer.") },
  { key: "answers", label: msg("Answers"), intro: msg("How the assistant writes and what it does around its answers.") },
  { key: "handoff", label: msg("Human handoff"), intro: msg("When and how people reach a person of the team.") },
  { key: "safety", label: msg("Guardrails"), intro: msg("What the assistant refuses, and the message it gives instead.") },
  { key: "advanced", label: msg("Advanced settings"), intro: msg("Search tuning, actions, MCP servers and tools from the page.") },
] as const;
export type SectionKey = (typeof SECTIONS)[number]["key"];
export const isSection = (v: unknown): v is SectionKey => SECTIONS.some((s) => s.key === v);

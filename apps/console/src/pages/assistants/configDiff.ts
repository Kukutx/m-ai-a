/**
 * Two configurations of an assistant side by side, one row per setting that differs (views/assistants.js configDiff):
 * a grouped setting (human handoff, guardrails, style, official websites, law texts) gives a row for each of its parts
 * that changed. Used before a save (what this save changes), after a save someone else made meanwhile (what they
 * changed), and in the version history (a version against the live one).
 */
import type { AdminDefaults } from "@m-ai-a/protocol";
import { DEFAULT_LAW_SOURCES, DEFAULT_OFFICIAL_SOURCES } from "@m-ai-a/protocol";
import type { I18n, Lang } from "@m-ai-a/ui/i18n";
import { languageName } from "../../languages/installation";
import { ADDRESSES, builtInShown, CHANGE_LABELS, CONFIG_LABELS, isStandardText, LENGTHS, quotesFloorText, TONES, typeName, type BuiltInKind } from "./assistantWords";
import { stable } from "./assistantForm";

export interface DiffWords {
  t: I18n["t"];
  lang: Lang;
  installation: AdminDefaults | null | undefined;
}

/** The names of the items an assistant lists, by id (a feed is a source). */
export interface DiffRefs {
  sources: readonly { id: string; name: string }[];
  actions: readonly { id: string; title: string }[];
  mcpServers: readonly { id: string; title: string }[];
  playbooks: readonly { id: string; title: string }[];
}

/** A value as the person reads it, with a note under it (a built-in text, which each visitor reads in their language). */
export interface Shown {
  text: string;
  note?: string;
}

export interface DiffRow {
  /** The setting's key in the API, and its part for a grouped one ("handoff.message"). */
  key: string;
  /** The group's name above a part's; null for a setting of its own. */
  group: string | null;
  label: string;
  was: Shown;
  now: Shown;
}

type Config = Record<string, unknown>;

/** A saved configuration with the defaults of what older versions do not have, so they compare as the server reads them. */
function normal(c: object | null | undefined): Config {
  const x: Config = { ...(c ?? {}) };
  const style = (x.style ?? {}) as Record<string, unknown>;
  x.style = { ...style, address: style.address ?? "default", quotesMinRelevance: style.quotesMinRelevance ?? null, timeZone: style.timeZone ?? null };
  x.officialSources = x.officialSources ?? DEFAULT_OFFICIAL_SOURCES;
  x.lawSources = x.lawSources ?? DEFAULT_LAW_SOURCES;
  x.texts = x.texts ?? {};
  x.mainLanguage = x.mainLanguage ?? null;
  x.suggestionSources = x.suggestionSources ?? { feedSourceId: null, verifiedAnswers: false };
  for (const k of ["playbookIds", "actionIds", "mcpServerIds", "sourceIds"]) x[k] = x[k] ?? [];
  return x;
}

type Part = [label: string, show: (v: unknown) => Shown];

export function configDiff(before: object | null | undefined, after: object | null | undefined, refs: DiffRefs, w: DiffWords): DiffRow[] {
  const { t, lang, installation } = w;
  const plain = (text: string): Shown => ({ text });
  const value = (v: unknown): Shown => plain(v === null || v === undefined || v === "" ? "—" : String(v));
  const yesNo = (v: unknown): Shown => plain(v ? t("Yes") : t("No"));
  const list = (v: unknown): Shown => plain(Array.isArray(v) && v.length ? v.join("\n") : "—");
  const num = (v: unknown): Shown => plain(typeof v === "number" ? v.toLocaleString(lang) : "—");
  const shownIn = builtInShown(t);
  /** A built-in visitor text in the console's language, marked as such; any other text as it is written. */
  const visitor = (kind: BuiltInKind) => (v: unknown): Shown =>
    isStandardText(kind, v) ? { text: shownIn[kind], note: t("Built-in text: each person reads it in their own language.") } : value(v);
  const choiceOf = (choices: readonly (readonly [string, string])[]) => (v: unknown): Shown => {
    const found = choices.find(([x]) => x === v);
    return found ? plain(t(found[1])) : value(v);
  };
  const VERSION_LABELS: Record<string, string> = {
    name: t("Name"),
    greeting: t("Greeting"),
    suggestions: t("Suggested questions"),
    placeholder: t("Input placeholder"),
    disclaimer: t("Disclaimer"),
    handoffLabel: t("Button label"),
    teamName: t("Team name people see"),
    refusalMessage: t("Refusal message"),
    supportMessage: t("Message when someone may be at risk of self-harm"),
  };
  /** A version's texts, one line each, in the order of the form; fields this console does not know by their key. */
  const version = (v: unknown): Shown => {
    const order = Object.keys(VERSION_LABELS);
    const at = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
    const entries = Object.entries((v ?? {}) as Record<string, unknown>).sort(([x], [y]) => at(x) - at(y));
    return plain(entries.length ? entries.map(([k, x]) => `${VERSION_LABELS[k] ?? k}: ${Array.isArray(x) ? x.join(" · ") : typeof x === "object" ? JSON.stringify(x) : String(x)}`).join("\n") : "—");
  };
  const names = (all: readonly { id: string; name?: string; title?: string }[]) => (v: unknown): Shown => {
    const ids = Array.isArray(v) ? (v as string[]) : [];
    return plain(ids.length ? ids.map((id) => {
      const x = all.find((n) => n.id === id);
      return x ? (x.title ?? x.name ?? id) : t("{0} (deleted)", id);
    }).join("\n") : "—");
  };
  const feed = (v: unknown): Shown => (typeof v === "string" && v ? plain(refs.sources.find((s) => s.id === v)?.name ?? t("{0} (deleted)", v)) : plain(t("None")));

  const PARTS: Record<string, Record<string, Part>> = {
    handoff: {
      enabled: [t("Offer “Talk to a person”"), yesNo],
      message: [t("Message shown to the person"), visitor("handoff")],
      url: [t("Contact link"), value],
      label: [t("Button label"), value],
      agentName: [t("Team name people see"), (v) => (v ? value(v) : { text: t("Support team"), note: t("Built-in text: each person reads it in their own language.") })],
      confirm: [t("Ask for confirmation before handing over to a person"), yesNo],
      waitMinutes: [t("Maximum wait (minutes)"), num],
      afterWait: [t("After the wait"), (v) => (v === "contacts" ? plain(t("Show the office's contacts")) : value(v))],
      phone: [t("Office phone"), value],
      email: [t("Office e-mail"), value],
      messages: [
        t("Message in other languages"),
        (v) => plain(v && typeof v === "object" && Object.keys(v).length ? Object.entries(v as Record<string, string>).map(([code, text]) => `${languageName(code, installation)}: ${text}`).join("\n") : "—"),
      ],
    },
    guardrails: {
      blockedTerms: [t("Blocked terms"), list],
      blockedTopics: [t("Blocked topics"), list],
      moderation: [t("Refuse harmful requests (violence, weapons, self-harm, sexual content, hate, illegal activity)"), yesNo],
      promptInjection: [t("Refuse attempts to override the instructions or reveal the prompt"), yesNo],
      checkAnswers: [t("Replace answers that contain a blocked term"), yesNo],
      refusalMessage: [t("Refusal message"), visitor("refusal")],
      supportMessage: [t("Message when someone may be at risk of self-harm"), visitor("support")],
    },
    style: {
      tone: [t("Tone"), choiceOf(TONES)],
      length: [t("Answer length"), choiceOf(LENGTHS)],
      address: [t("Form of address"), choiceOf(ADDRESSES)],
      timeZone: [t("Time zone"), (v) => (v ? value(v) : plain(t("visitor's time zone")))],
      quotesMinRelevance: [t("Answers without an AI model"), (v) => plain(quotesFloorText(t, lang, typeof v === "number" ? v : null))],
    },
    suggestionSources: {
      feedSourceId: [t("Feed of suggested questions"), feed],
      verifiedAnswers: [t("The verified answers people use most"), yesNo],
    },
    officialSources: {
      enabled: [t("Search official websites"), yesNo],
      domains: [t("Official websites"), list],
      perConversation: [t("Searches per conversation"), num],
      perDay: [t("Searches per day"), num],
    },
    lawSources: {
      enabled: [t("Read national law texts"), yesNo],
      provider: [t("Database of laws"), value],
      perConversation: [t("Articles per conversation"), num],
      perDay: [t("Articles per day"), num],
      articles: [t("Articles chosen for common questions"), (v) => plain(Array.isArray(v) && v.length ? v.map((a: { topic?: string; ref?: string }) => a.topic ?? a.ref ?? "").join("\n") : "—")],
    },
  };
  const single: Record<string, (v: unknown) => Shown> = {
    sourceIds: names(refs.sources),
    actionIds: names(refs.actions),
    mcpServerIds: names(refs.mcpServers),
    playbookIds: names(refs.playbooks),
    mainLanguage: (v) => plain(typeof v === "string" && v ? languageName(v, installation) : t("Not set: each widget's language")),
    modelAlias: (v) => plain(typeof v === "string" ? typeName(t, v) : "—"),
    suggestions: list,
  };

  const a = normal(before);
  const b = normal(after);
  const rows: DiffRow[] = [];
  for (const [k, labelKey] of Object.entries(CONFIG_LABELS)) {
    if (stable(a[k]) === stable(b[k])) continue;
    const label = t(labelKey);
    if (k === "texts") {
      // One row per language whose texts changed.
      const was = (a.texts ?? {}) as Record<string, unknown>;
      const now = (b.texts ?? {}) as Record<string, unknown>;
      for (const code of [...new Set([...Object.keys(was), ...Object.keys(now)])]) {
        if (stable(was[code]) === stable(now[code])) continue;
        rows.push({ key: `texts.${code}`, group: label, label: languageName(code, installation), was: version(was[code]), now: version(now[code]) });
      }
      continue;
    }
    const parts = PARTS[k];
    if (!parts) {
      const show = single[k] ?? ((v: unknown) => (typeof v === "boolean" ? yesNo(v) : Array.isArray(v) ? list(v) : value(v)));
      rows.push({ key: k, group: null, label, was: show(a[k]), now: show(b[k]) });
      continue;
    }
    const x = (a[k] ?? {}) as Record<string, unknown>;
    const y = (b[k] ?? {}) as Record<string, unknown>;
    for (const p of [...new Set([...Object.keys(parts), ...Object.keys(x), ...Object.keys(y)])]) {
      if (stable(x[p]) === stable(y[p])) continue;
      const [partLabel, show] = parts[p] ?? [p, value];
      // A part with a label of its own in the history (CHANGE_LABELS) stands without the group's.
      rows.push({ key: `${k}.${p}`, group: `${k}.${p}` in CHANGE_LABELS ? null : label, label: partLabel, was: show(x[p]), now: show(y[p]) });
    }
  }
  return rows;
}

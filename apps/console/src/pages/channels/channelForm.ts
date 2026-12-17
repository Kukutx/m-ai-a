/**
 * A channel's form as data (views/channels.js connectionForm): what it starts with (the widget and its connection as
 * saved), what each save sends (the widget's PATCH with the revision it read, then the connection's PUT), what a check
 * or a test tries (the values typed, saved or not), and, after "someone else saved meanwhile", the saved channel with
 * this person's own changes put back on it.
 */
import type { ChannelAdapterInfo, ChannelConnection, ChannelField, Widget } from "@m-ai-a/protocol";

/** The kinds of field a person types or ticks; secrets are write-only, generated and readonly ones are only shown. */
const EDITABLE = new Set<ChannelField["kind"]>(["text", "url", "number", "boolean", "choice"]);
export const editable = (f: ChannelField): boolean => EDITABLE.has(f.kind);

export interface ChannelForm {
  /** The adapter: chosen when the channel is not connected yet, fixed once it is. */
  provider: string;
  assistantId: string;
  privacyUrl: string;
  privacyAck: boolean;
  sources: boolean;
  contactForm: boolean;
  /** The daily token budget as typed; empty: the installation's default. */
  budget: string;
  /** The adapter's settings as typed (text) or ticked (boolean), by field name. */
  settings: Record<string, string | boolean>;
  /** Secrets typed now: empty keeps the saved one (never shown back). */
  secrets: Record<string, string>;
}

type WidgetPart = Pick<Widget, "assistantId" | "dailyTokenBudget" | "theme" | "features">;

/** The settings of an adapter as a form holds them: the saved value, else the adapter's default. */
export function settingsOf(adapter: ChannelAdapterInfo, c: Pick<ChannelConnection, "settings"> | null): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const f of adapter.fields) {
    if (!editable(f)) continue;
    const v = c?.settings?.[f.name] ?? f.default;
    out[f.name] = f.kind === "boolean" ? v === true : v === null || v === undefined ? "" : String(v);
  }
  return out;
}

/** The secrets of an adapter, none typed. */
export const noSecrets = (adapter: ChannelAdapterInfo): Record<string, string> =>
  Object.fromEntries(adapter.fields.filter((f) => f.kind === "secret").map((f) => [f.name, ""]));

/** The form of a saved channel; `adapter`: its connection's, or the one chosen for a channel not connected yet. */
export function channelFormOf(w: WidgetPart, c: ChannelConnection | null, adapter: ChannelAdapterInfo): ChannelForm {
  const theme = w.theme as { privacyUrl?: string | null; privacyAck?: { enabled?: boolean } | null };
  return {
    provider: adapter.id,
    assistantId: w.assistantId,
    privacyUrl: theme.privacyUrl ?? "",
    privacyAck: theme.privacyAck?.enabled === true,
    sources: w.features?.sources !== false,
    contactForm: w.features?.contactForm === true,
    budget: w.dailyTokenBudget ? String(w.dailyTokenBudget) : "",
    settings: settingsOf(adapter, c),
    secrets: noSecrets(adapter),
  };
}

/** The adapter's settings as the API takes them: a number, a tick, or text (empty: null, the adapter's default). */
export function settingsValue(form: ChannelForm, adapter: ChannelAdapterInfo): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const f of adapter.fields) {
    if (!editable(f)) continue;
    const v = form.settings[f.name];
    if (f.kind === "boolean") out[f.name] = v === true;
    else {
      const text = typeof v === "string" ? v.trim() : "";
      out[f.name] = text === "" ? null : f.kind === "number" ? Number(text) : text;
    }
  }
  return out;
}

/** The secrets typed, trimmed; one left empty is not sent, so the saved value stays. */
export function secretsValue(form: ChannelForm): Record<string, string> {
  return Object.fromEntries(Object.entries(form.secrets).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v !== ""));
}

/**
 * PATCH /widgets/{id}: the answers part of the form. The theme and features are replaced as a whole (the API's rule),
 * so they go as saved with this form's few values on top; `revision`: the widget's as read, so a save over someone
 * else's is refused (409 `changed`) instead of writing over it.
 */
export function widgetPatch(form: ChannelForm, w: WidgetPart, revision: number | undefined) {
  const theme = w.theme as Record<string, unknown> & { privacyAck?: Record<string, unknown> | null };
  return {
    assistantId: form.assistantId,
    dailyTokenBudget: form.budget.trim() ? Number(form.budget) : null,
    theme: { ...theme, privacyUrl: form.privacyUrl.trim() || null, privacyAck: { ...(theme.privacyAck ?? {}), enabled: form.privacyAck } },
    features: { ...w.features, sources: form.sources, contactForm: form.contactForm },
    ...(revision !== undefined ? { revision } : {}),
  };
}

/** PUT /widgets/{id}/channel: the provider, its settings, and the secrets typed. */
export const connectionBody = (form: ChannelForm, adapter: ChannelAdapterInfo) => ({ provider: adapter.id, settings: settingsValue(form, adapter), secrets: secretsValue(form) });

/** What a check or a test tries: the values the form shows, saved or not (the server stores none of them). */
export const typedValues = (form: ChannelForm, adapter: ChannelAdapterInfo) => ({ settings: settingsValue(form, adapter), secrets: secretsValue(form) });

/** Whether a check or a test tried values that are not the saved ones (a secret typed, a setting changed). */
export const triedUnsaved = (form: ChannelForm, saved: ChannelForm, adapter: ChannelAdapterInfo): boolean =>
  Object.keys(secretsValue(form)).length > 0 || JSON.stringify(settingsValue(form, adapter)) !== JSON.stringify(settingsValue(saved, adapter));

export const changed = (a: ChannelForm, b: ChannelForm): boolean => JSON.stringify(a) !== JSON.stringify(b);

/**
 * After someone else saved the channel: the saved values, with what this person changed since opening the form put
 * back on them (a value they did not touch takes the other person's), and every secret they typed kept.
 */
export function keepMyChanges(opened: ChannelForm, mine: ChannelForm, saved: ChannelForm): ChannelForm {
  const pick = <K extends keyof ChannelForm>(k: K): ChannelForm[K] => (JSON.stringify(mine[k]) !== JSON.stringify(opened[k]) ? mine[k] : saved[k]);
  const settings = { ...saved.settings };
  for (const [k, v] of Object.entries(mine.settings)) if (v !== opened.settings[k] && k in settings) settings[k] = v;
  const secrets = { ...saved.secrets };
  for (const [k, v] of Object.entries(mine.secrets)) if (v && k in secrets) secrets[k] = v;
  return {
    provider: saved.provider,
    assistantId: pick("assistantId"),
    privacyUrl: pick("privacyUrl"),
    privacyAck: pick("privacyAck"),
    sources: pick("sources"),
    contactForm: pick("contactForm"),
    budget: pick("budget"),
    settings,
    secrets,
  };
}

/** The revision of a widget as read (absent from an older server, which checks nothing). */
export const revisionOf = (w: unknown): number | undefined => {
  const r = (w as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

/**
 * A field shown only with one choice of another (a header for one way of checking calls): whether it shows now. A
 * field without that condition always shows.
 */
export const shownNow = (f: ChannelField, form: ChannelForm): boolean => !f.onlyWith || form.settings[f.onlyWith.field] === f.onlyWith.value;

/**
 * The saved secrets that an address moved to another site would clear unless typed again now (the server's rule,
 * said before saving): each secret sent to that address, by default to every address of the adapter.
 */
export function clearedBy(adapter: ChannelAdapterInfo, c: Pick<ChannelConnection, "secrets"> | null, url: ChannelField): ChannelField[] {
  return adapter.fields.filter((x) => x.kind === "secret" && c?.secrets?.[x.name] && (x.sentTo ? x.sentTo.includes(url.name) : true));
}

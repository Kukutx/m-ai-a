/** A webhook's form (views/webhooks.js webhookForm): what it shows and what a save sends. */
import type { Webhook } from "@m-ai-a/protocol";
import { DEFAULT_EVENTS, EVENTS, type EventCode } from "./webhookWords";

export interface WebhookForm {
  url: string;
  description: string;
  events: EventCode[];
  enabled: boolean;
}

/** The events in the page's order, each once. */
const ordered = (events: Iterable<EventCode>): EventCode[] => {
  const chosen = new Set(events);
  const known = EVENTS.map(([code]) => code).filter((c) => chosen.has(c));
  // An event the page does not know yet keeps its place at the end, so a save does not drop it.
  return [...known, ...[...chosen].filter((c) => !known.includes(c))];
};

export function webhookFormOf(w: Webhook | null): WebhookForm {
  return w
    ? { url: w.url, description: w.description, events: ordered(w.events), enabled: w.enabled }
    : { url: "", description: "", events: [...DEFAULT_EVENTS], enabled: true };
}

export const changed = (a: WebhookForm, b: WebhookForm): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** Turns one event on or off. */
export const withEvent = (form: WebhookForm, code: EventCode, on: boolean): WebhookForm => ({
  ...form,
  events: ordered(on ? [...form.events, code] : form.events.filter((e) => e !== code)),
});

/** What a save sends: the values trimmed. */
export function webhookBody(form: WebhookForm) {
  return { url: form.url.trim(), description: form.description.trim(), events: ordered(form.events), enabled: form.enabled };
}

/**
 * The words of the Webhooks page (views/webhooks.js): each event in plain words (its code stays visible for whoever
 * builds the receiving side), why a delivery to the endpoint failed, and a delivery's state.
 */
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import type { Webhook } from "@m-ai-a/protocol";

type T = I18n["t"];
export type EventCode = Webhook["events"][number];

/** The events a webhook can receive, in the classic page's order, each with its words. */
export const EVENTS: readonly (readonly [EventCode, string])[] = [
  ["conversation.created", msg("A conversation starts")],
  ["message.completed", msg("The assistant finishes an answer")],
  ["feedback.submitted", msg("A visitor rates an answer")],
  ["handoff.requested", msg("A visitor asks for a person")],
  ["handoff.expired", msg("A request for a person ends because nobody joined in time")],
  ["handoff.cancelled", msg("A visitor cancels their request for a person")],
  ["message.received", msg("A visitor writes while a person handles the conversation")],
  ["guardrail.triggered", msg("A guardrail blocks a question or an answer")],
  ["source.synced", msg("A knowledge source is updated")],
  ["insights.digest", msg("The weekly insights digest is ready")],
  ["audit.recorded", msg("A change is recorded in the audit log")],
];

/** What a new webhook receives until other events are chosen: the request for a person, for a helpdesk. */
export const DEFAULT_EVENTS: readonly EventCode[] = ["handoff.requested"];

/** An event in words; an event this page does not know yet, by its code. */
export function eventLabel(t: T, code: string): string {
  const words = EVENTS.find(([c]) => c === code)?.[1];
  return words ? t(words) : code;
}

/**
 * Why a call to the endpoint failed, by the API's code: unreachable, timeout, http_error (with the status), tls,
 * blocked_address, bad_response. Null for a code this page does not know.
 */
export function outboundProblem(t: T, code: string | null | undefined, status?: number | null): string | null {
  switch (code) {
    case "unreachable":
      return t("The address could not be reached: check it, and that the server there is running.");
    case "timeout":
      return t("The server there did not answer in time.");
    case "http_error":
      return status ? t("The server there answered with error {0}.", String(status)) : t("The server there answered with an error.");
    case "tls":
      return t("The secure connection failed: the certificate of the server there is not valid.");
    case "blocked_address":
      return t("This address is on a private or local network, which this server may not call. Ask whoever manages the server to allow it.");
    case "bad_response":
      return t("The answer of the server there could not be read.");
    default:
      return null;
  }
}

export interface TestResult {
  ok: boolean;
  status: number | null;
  error: string | null;
  code: string | null;
}

/** What «Send test» answered, in words: delivered with the endpoint's status, or why not. */
export function testWords(t: T, r: TestResult): string {
  if (r.ok) return t("Test delivered ({0})", String(r.status ?? ""));
  const why =
    r.code === "secret_unreadable"
      ? t("Signing secret not readable: rotate it.")
      : (outboundProblem(t, r.code, r.status) ?? (r.status ? outboundProblem(t, "http_error", r.status) : null) ?? t("The test event could not be delivered."));
  return t("Test not delivered: {0}", why);
}

export type DeliveryStatus = "queued" | "running" | "succeeded" | "failed";

const DELIVERY: Record<DeliveryStatus, { words: string; tone: "success" | "attention" | "warning" }> = {
  queued: { words: msg("queued"), tone: "warning" },
  running: { words: msg("sending"), tone: "warning" },
  succeeded: { words: msg("delivered"), tone: "success" },
  failed: { words: msg("not delivered"), tone: "attention" },
};

/** A delivery's state in words, with its badge's tone. */
export function deliveryStatus(t: T, status: string): { text: string; tone: "success" | "attention" | "warning" | "neutral" } {
  const d = DELIVERY[status as DeliveryStatus] as (typeof DELIVERY)[DeliveryStatus] | undefined;
  return d ? { text: t(d.words), tone: d.tone } : { text: status, tone: "neutral" };
}

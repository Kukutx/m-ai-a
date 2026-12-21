/**
 * The action form as data: what it starts with (a new action, or a saved one), what it sends (POST or PATCH), and
 * whether the visitor is asked before each call.
 *
 * Rule 9 (an action is what really happened): an action that writes asks the visitor by default. What writes is told
 * by the method: anything but GET can change data on the other side. A new action's choice follows the method until
 * the person picks one; an edit keeps the saved choice, and moves it only when the method crosses between reading
 * and writing (a GET made a POST asks first), until the person picks one.
 */
import type { Action } from "@m-ai-a/protocol";
import { msToSeconds, readHeaders, readObject, secondsToMs, type JsonRead } from "./formState";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

/** An action that may change something on the other side: any method but GET. */
export const writes = (method: string): boolean => method.toUpperCase() !== "GET";

export interface ActionForm {
  name: string;
  title: string;
  description: string;
  method: Method;
  url: string;
  /** The arguments' JSON Schema, as typed. */
  parameters: string;
  /** New headers as typed (JSON); empty keeps the saved ones. */
  headers: string;
  /** In seconds, as typed. */
  timeout: string;
  confirm: boolean;
  requireUser: boolean;
  enabled: boolean;
}

/** The example a new action starts with: one argument, the order number. */
export const exampleParameters = (orderNumber: string) => ({ type: "object", properties: { orderId: { type: "string", description: orderNumber } }, required: ["orderId"] });

export function newActionForm(orderNumber: string): ActionForm {
  return {
    name: "",
    title: "",
    description: "",
    method: "POST",
    url: "",
    parameters: JSON.stringify(exampleParameters(orderNumber), null, 2),
    headers: "",
    timeout: msToSeconds(10_000),
    confirm: writes("POST"),
    requireUser: false,
    enabled: true,
  };
}

export function actionFormOf(a: Action): ActionForm {
  return {
    name: a.name,
    title: a.title,
    description: a.description,
    method: (METHODS as readonly string[]).includes(a.method) ? (a.method as Method) : "POST",
    url: a.url,
    parameters: JSON.stringify(a.parameters ?? { type: "object", properties: {} }, null, 2),
    headers: "",
    timeout: msToSeconds(a.timeoutMs),
    confirm: a.confirm,
    requireUser: a.requireUser,
    enabled: a.enabled,
  };
}

/**
 * The form with another method. `picked`: the person chose whether the visitor is asked, in this form; until then the
 * choice follows the method when it crosses between reading (GET) and writing.
 */
export function withMethod(f: ActionForm, method: Method, picked: boolean): ActionForm {
  const crosses = writes(f.method) !== writes(method);
  return { ...f, method, ...(crosses && !picked ? { confirm: writes(method) } : {}) };
}

/** Writes without asking the visitor: the explicit choice the form explains. */
export const writesUnasked = (f: Pick<ActionForm, "method" | "confirm">): boolean => writes(f.method) && !f.confirm;

export type ActionRead = { ok: true; parameters: Record<string, unknown>; headers: Record<string, string> | undefined } | { ok: false; field: "parameters" | "headers"; why: Exclude<JsonRead<unknown>, { ok: true }>["why"] };

/** The two JSON fields read, or the first one that cannot be sent. */
export function readActionJson(f: ActionForm): ActionRead {
  const parameters = readObject(f.parameters.trim() || "{}");
  if (!parameters.ok) return { ok: false, field: "parameters", why: parameters.why };
  const headers = readHeaders(f.headers);
  if (!headers.ok) return { ok: false, field: "headers", why: headers.why };
  return { ok: true, parameters: parameters.value, headers: headers.value };
}

/** The body of POST /actions and of PATCH /actions/{id} (with `revision`, the one read, when the server gives one). */
export function actionBody(f: ActionForm, read: Extract<ActionRead, { ok: true }>, revision?: number) {
  return {
    name: f.name.trim(),
    title: f.title.trim(),
    description: f.description.trim(),
    method: f.method,
    url: f.url.trim(),
    parameters: read.parameters,
    timeoutMs: secondsToMs(f.timeout),
    // Always sent: the person saw the choice, so the server's own default never decides it.
    confirm: f.confirm,
    requireUser: f.requireUser,
    enabled: f.enabled,
    ...(read.headers ? { headers: read.headers } : {}),
    ...(revision !== undefined ? { revision } : {}),
  };
}

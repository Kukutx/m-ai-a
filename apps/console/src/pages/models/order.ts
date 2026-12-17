/**
 * The order in which the models of one type of work are tried (views/models.js aliasChain), as data: which models
 * answer, in what order, which are left out and why, and what a move or a switch saves (PUT /model-orders/{alias}).
 */
import type { ModelAliasInfo, ModelConnection, ModelDeploymentInfo } from "@m-ai-a/protocol";

export type Deployment = ModelDeploymentInfo;

export interface Chain {
  alias: string;
  /** The language models, in the order they are tried. */
  used: Deployment[];
  /** The quotes-only mode, always last. */
  last: Deployment[];
  /** The server's models this organisation left out of the type. */
  unused: Deployment[];
  /** Models of Private not used: outside your network and not approved for confidential data. */
  dropped: Deployment[];
  /** Connected here, for this type, with a key that cannot be read and not listed: they do not answer. */
  keyless: ModelConnection[];
  /** Ids of connections whose key cannot be read (marked where listed). */
  unreadable: ReadonlySet<string>;
  /** Ids of models this server may not call (an address on your network while that is not allowed, or one never called). */
  refused: ReadonlySet<string>;
  /** The models that can answer now: with a key, at an address this server may call. */
  answering: Deployment[];
  /** Notices about the type, by the API's problem codes. */
  notices: Notice[];
  /** This organisation saved an order of its own: «Back to the usual order» is offered. */
  ordered: boolean;
  /** The revision of the saved order, once the server gives one (the revision check). */
  revision: number | undefined;
}

export type Notice = "order_ignored" | "private_outside_only" | "refused_outbound" | "refused_address" | "private_outside_first";

const BUILTIN = "builtin";

export function chainOf(info: ModelAliasInfo, connections: readonly ModelConnection[]): Chain {
  const used = info.deployments.filter((d) => d.provider !== BUILTIN);
  const last = info.deployments.filter((d) => d.provider === BUILTIN);
  const unused = info.unused ?? [];
  const dropped = info.dropped ?? [];
  // Connected here with a key saved under another server key: marked where listed (until the server's next sync),
  // otherwise listed apart, as they do not answer.
  const unreadableConnections = connections.filter((c) => c.enabled && c.apiKeyUnreadable);
  const listed = new Set([...info.deployments, ...unused, ...dropped].map((d) => d.id));
  const keyless = unreadableConnections.filter((c) => c.aliases.includes(info.alias) && !listed.has(c.id));
  const problems = info.problems ?? [];
  const refusedProblems = problems.filter((p) => p.code === "model_unreachable");
  const refused = new Set(refusedProblems.map((p) => p.deployment).filter((d): d is string => Boolean(d)));
  const notices: Notice[] = [];
  if (problems.some((p) => p.code === "model_order_ignored")) notices.push("order_ignored");
  if (problems.some((p) => p.code === "private_outside_only")) notices.push("private_outside_only");
  if (refusedProblems.some((p) => p.fix !== "address")) notices.push("refused_outbound");
  if (refusedProblems.some((p) => p.fix === "address")) notices.push("refused_address");
  if (problems.some((p) => p.code === "private_outside_first")) notices.push("private_outside_first");
  const revision = (info as { revision?: unknown }).revision;
  return {
    alias: info.alias,
    used,
    last,
    unused,
    dropped,
    keyless,
    unreadable: new Set(unreadableConnections.map((c) => c.id)),
    refused,
    answering: used.filter((d) => d.available && !refused.has(d.id)),
    notices,
    ordered: info.ordered === true,
    revision: typeof revision === "number" ? revision : undefined,
  };
}

/** What PUT /model-orders/{alias} takes: the order, the server's models left out, and the revision read. */
export interface OrderBody {
  order: string[];
  unused: string[];
  revision?: number;
}

const body = (c: Chain, order: string[], unused: string[]): OrderBody => ({ order, unused, ...(c.revision !== undefined ? { revision: c.revision } : {}) });

/** The order with the model at `from` moved to `to` (one place up or down). */
export function moveBody(c: Chain, from: number, to: number): OrderBody | null {
  const ids = c.used.map((d) => d.id);
  if (to < 0 || to >= ids.length || from === to) return null;
  const order = ids.map((id, k) => (k === from ? ids[to]! : k === to ? ids[from]! : id));
  return body(c, order, c.unused.map((d) => d.id));
}

/** The order with a server's model left out of the type (`use: false`) or brought back (`use: true`). */
export function useBody(c: Chain, d: Deployment, use: boolean): OrderBody {
  const ids = c.used.map((x) => x.id);
  const left = c.unused.map((x) => x.id);
  return use ? body(c, ids, left.filter((id) => id !== d.id)) : body(c, ids.filter((id) => id !== d.id), [...left, d.id]);
}

/** The last model that can answer now cannot be left out. */
export const lastAnswering = (c: Chain, d: Deployment): boolean => c.answering.length === 1 && c.answering[0]!.id === d.id;

/** The model that answers each type first (GET /models `firstModelKey`), by type. */
export const firstModels = (infos: readonly ModelAliasInfo[]): Map<string, string | null> => new Map(infos.map((m) => [m.alias, m.firstModelKey ?? null]));

/**
 * The assistants whose first model changed between two readings: an alias nobody defines answers with Standard,
 * except Private (quotes only), as the server serves them.
 */
export function servedChanged(before: ReadonlyMap<string, string | null>, now: ReadonlyMap<string, string | null>, assistants: readonly { id: string; modelAlias: string }[]): string[] {
  const firstOf = (map: ReadonlyMap<string, string | null>, alias: string) => (map.has(alias) ? map.get(alias)! : alias === "private" ? null : (map.get("standard") ?? null));
  return assistants.filter((a) => firstOf(before, a.modelAlias) !== firstOf(now, a.modelAlias)).map((a) => a.id);
}

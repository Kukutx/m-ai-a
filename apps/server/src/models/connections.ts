/**
 * AI models connected in the admin console. Each tenant can add its own cloud keys or local
 * model servers (Ollama, vLLM, LM Studio…); they serve model aliases for that tenant ahead of
 * the server's own deployments. Keys are encrypted at rest and never returned.
 *
 * Every replica loads the connections into its ModelRegistry at start, after each change it
 * makes, and every SYNC_MS (so changes made on another replica arrive within that time).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { DataLocation, ModelConnection, ModelConnectionInput, ModelConnectionPatch, ModelConnectionProbe, Region } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { guardedFetch, refusedBeforeLookup } from "../knowledge/safeFetch.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { newId } from "../lib/ids.js";
import { iso } from "../lib/time.js";
import { AnthropicChat } from "./anthropic.js";
import { OpenAICompatibleChat } from "./openaiCompatible.js";
import type { ModelRegistry, TenantDeployment, TenantOrder } from "./registry.js";
import { ModelError, type ChatModel } from "./types.js";
import { modelProblem, type ModelProblemCode } from "./problems.js";
import { ApiError, badRequest, conflictBecause } from "../lib/errors.js";
import { ErrorCode } from "@m-ai-a/protocol";
import { maskSecrets } from "../lib/secrets.js";
import { ANTHROPIC_API_URL, dataLocation } from "./location.js";
import { euSettingUntrue, regionOf, serviceName, storedRegion } from "./region.js";
import { AWS_BEDROCK } from "./endpointRegions.js";
import { isUnreadable, readSecret, SECRET_UNREADABLE, secretMoves, secretOriginChanged } from "../lib/storedSecrets.js";
import { PRIVATE_ALIAS } from "./registry.js";
import { availabilityOf, dayOf } from "./expiry.js";
import { cappedFetch, errorText, readText } from "./limits.js";
import { shownAddress } from "../lib/addresses.js";

export const SYNC_MS = 15_000;

export interface ModelConnectionRow {
  id: string;
  tenant_id: string;
  name: string;
  provider: "anthropic" | "openai-compatible";
  base_url: string | null;
  model: string;
  api_key_enc: string | null;
  api_key_hint: string | null;
  aliases: string[];
  vision: boolean;
  context_tokens: number | null;
  enabled: boolean;
  /** 032: trusted with private data although outside this network. */
  trusted_private: boolean;
  input_price_per_mtok: number | null;
  output_price_per_mtok: number | null;
  /** 037: last day of use, or null. */
  available_until?: Date | string | null;
  /** 037: how its output is marked as AI-generated, or null. */
  output_marking?: string | null;
  /** 048: where it processes the data as an admin set it ('eu', 'non_eu', 'unknown'), or null for the default. */
  region?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ConnectionDeps {
  sql: Sql;
  key: Buffer;
  /** OUTBOUND_ALLOW_PRIVATE_NETWORKS: whether console-entered addresses may be on a private network. */
  allowPrivate: boolean;
  /** MODEL_FIRST_TOKEN_TIMEOUT_MS for the models built here. */
  firstTokenTimeoutMs?: number;
  /** MODEL_STALL_TIMEOUT_MS for the models built here. */
  stallTimeoutMs?: number;
}

/**
 * Where a console connection sends the data. Without OUTBOUND_ALLOW_PRIVATE_NETWORKS this server
 * reaches only public addresses, so every connection is outside, whatever its address says.
 */
export function connectionLocation(t: { provider: string; baseUrl: string | null }, allowPrivate: boolean): DataLocation {
  return dataLocation({ ...t, outside: !allowPrivate });
}

/**
 * `key` reads the stored key, to say when it cannot be read; `warnDays`: MODEL_EXPIRY_WARNING_DAYS; `timeZone`: the viewer's,
 * in which the days to `availableUntil` are counted; `hostingCountry`: the vendor's (models on this network are there);
 * without `whole`, only the base URL's origin (roles without config:write).
 */
export const toModelConnection = (r: ModelConnectionRow, allowPrivate: boolean, key: Buffer, warnDays = 60, timeZone = "UTC", hostingCountry: string | null = null, whole = true): ModelConnection => ({
  id: r.id,
  name: r.name,
  provider: r.provider,
  baseUrl: r.base_url === null ? null : shownAddress(r.base_url, whole),
  model: r.model,
  hasApiKey: r.api_key_enc !== null,
  apiKeyHint: r.api_key_hint,
  apiKeyUnreadable: isUnreadable(key, r.api_key_enc),
  ...withReason(savedAddressProblem(r, key)),
  apiKeyVersion: keyVersion(r.api_key_enc),
  aliases: r.aliases,
  vision: r.vision,
  contextTokens: r.context_tokens,
  enabled: r.enabled,
  trustedPrivate: r.trusted_private,
  location: connectionLocation({ provider: r.provider, baseUrl: r.base_url }, allowPrivate),
  inputPricePerMillion: r.input_price_per_mtok,
  outputPricePerMillion: r.output_price_per_mtok,
  availableUntil: dayOf(r.available_until),
  ...availabilityOf(dayOf(r.available_until), warnDays, new Date(), timeZone),
  outputMarking: r.output_marking ?? null,
  ...regionOf({ provider: r.provider, baseUrl: r.base_url, model: r.model, region: savedRegion(r) }, hostingCountry),
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const hint = (key: string) => (key.length >= 12 ? key.slice(-4) : null);

/**
 * The stored key's version, for a change to say which key it was made with: the random IV its encryption drew (public
 * by design in AES-GCM, drawn anew whenever a key is saved, and nothing of the key); null for none.
 */
export function keyVersion(enc: string | null): string | null {
  if (enc === null) return null;
  const [format, iv] = enc.split(".");
  return format === "v1" && iv ? iv : "unknown";
}

/**
 * Whether a change's `apiKey` is the key stored already (or `null` with none stored): then the key does not change.
 * Compared byte for byte in constant time over the longer of the two (no hash of either); a stored key that cannot be
 * read counts as another.
 */
export function sameKey(key: Buffer, enc: string | null, apiKey: string | null): boolean {
  if (apiKey === null || enc === null) return apiKey === null && enc === null;
  let stored: string;
  try {
    stored = decrypt(key, enc);
  } catch {
    return false;
  }
  const a = Buffer.from(stored, "utf8");
  const b = Buffer.from(apiKey, "utf8");
  const n = Math.max(a.length, b.length);
  const pa = Buffer.alloc(n);
  const pb = Buffer.alloc(n);
  a.copy(pa);
  b.copy(pb);
  return timingSafeEqual(pa, pb) && a.length === b.length;
}

export async function listConnections(sql: Sql, tenantId: string): Promise<ModelConnectionRow[]> {
  return sql<ModelConnectionRow[]>`SELECT * FROM model_connections WHERE tenant_id = ${tenantId} ORDER BY created_at, id`;
}

export async function getConnection(sql: Sql, tenantId: string, id: string): Promise<ModelConnectionRow | null> {
  const [row] = await sql<ModelConnectionRow[]>`SELECT * FROM model_connections WHERE tenant_id = ${tenantId} AND id = ${id}`;
  return row ?? null;
}

export async function createConnection(d: ConnectionDeps, tenantId: string, input: ModelConnectionInput): Promise<ModelConnectionRow> {
  const [row] = await d.sql<ModelConnectionRow[]>`
    INSERT INTO model_connections (id, tenant_id, name, provider, base_url, model, api_key_enc, api_key_hint, aliases, vision, context_tokens, enabled,
      trusted_private, input_price_per_mtok, output_price_per_mtok, available_until, output_marking, region)
    VALUES (${newId("mdl")}, ${tenantId}, ${input.name}, ${input.provider}, ${input.baseUrl}, ${input.model},
      ${input.apiKey ? encrypt(d.key, input.apiKey) : null}, ${input.apiKey ? hint(input.apiKey) : null},
      ${[...new Set(input.aliases)]}, ${input.vision}, ${input.contextTokens}, ${input.enabled},
      ${input.trustedPrivate ?? false}, ${input.inputPricePerMillion ?? null}, ${input.outputPricePerMillion ?? null},
      ${input.availableUntil ?? null}, ${input.outputMarking ?? null}, ${input.region ?? null})
    RETURNING *`;
  return row!;
}

/** The address a connection's calls go to: its own, or the provider's public API. */
const addressOf = (t: { provider: string; baseUrl: string | null }) => t.baseUrl ?? (t.provider === "anthropic" ? ANTHROPIC_API_URL : null);

/**
 * Whether a connection saved with `saved`'s details would call another provider or another origin with `next`'s
 * (an address whose origin cannot be told counts as another). A new path on the same origin does not.
 */
export function destinationMoves(saved: Pick<ModelConnectionRow, "provider" | "base_url">, next: { provider: string; baseUrl: string | null }): boolean {
  const from = { provider: saved.provider, baseUrl: saved.base_url };
  return next.provider !== from.provider || secretMoves(addressOf(from), addressOf(next));
}

/**
 * A saved key is sent only to the provider and origin it was saved for: a probe or a change that points it elsewhere
 * without a new key is refused (400 `secret_origin_changed` at `apiKey`).
 */
function assertKeyStays(saved: Pick<ModelConnectionRow, "provider" | "base_url">, next: { provider: string; baseUrl: string | null }): void {
  if (destinationMoves(saved, next)) throw secretOriginChanged("apiKey", "API key", addressOf({ provider: saved.provider, baseUrl: saved.base_url }), saved.provider);
}

/**
 * The approval for confidential data a change leaves: it was given for one provider and origin, and for the key saved
 * then (another key can be another account, with other terms). A change that moves the connection to another provider
 * or origin, or that sends a key (a new one, or `null` to remove it), drops it, unless the same change approves again
 * (`trustedPrivate: true`). `patch.apiKey` is a key change only: the key stored sent again is left out (sameKey).
 */
export function trustAfter(
  saved: Pick<ModelConnectionRow, "provider" | "base_url" | "trusted_private">,
  patch: Pick<ModelConnectionPatch, "provider" | "baseUrl" | "apiKey" | "trustedPrivate">,
): boolean {
  if (patch.trustedPrivate !== undefined) return patch.trustedPrivate;
  if (patch.apiKey !== undefined) return false;
  return saved.trusted_private && !destinationMoves(saved, { provider: patch.provider ?? saved.provider, baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : saved.base_url });
}

/**
 * A change sent with the destination it was read with (`expectedProvider`, `expectedBaseUrl`) is for that one: 409
 * `destination_changed`, with the current provider and address, when the connection calls another one now. Nothing to
 * check when neither was sent.
 */
export function assertDestinationAsRead(saved: Pick<ModelConnectionRow, "provider" | "base_url">, patch: Pick<ModelConnectionPatch, "expectedProvider" | "expectedBaseUrl">): void {
  const provider = patch.expectedProvider !== undefined && patch.expectedProvider !== saved.provider;
  const address = patch.expectedBaseUrl !== undefined && patch.expectedBaseUrl !== saved.base_url;
  if (provider || address)
    throw conflictBecause("the model connection's provider or server address was changed since it was read: read it again", "destination_changed", {
      provider: saved.provider,
      baseUrl: saved.base_url,
    });
}

/**
 * A change sent with the key it was read with (`expectedApiKeyVersion`) is for that key: 409 `key_changed` once another
 * one, or none, is stored. One that approves (`trustedPrivate: true`) sent with the approval it was read with
 * (`expectedTrustedPrivate`): 409 `approval_changed` once that differs, so an approval taken back meanwhile is not given
 * again by someone who did not see it go. Nothing to check for what was not sent, but for a change that `gives` the
 * approval (one the connection would not keep without it): it says which key and which approval it read, or it is a
 * 400 (an approval it did not read is not its to give).
 */
export function assertKeyAsRead(
  saved: Pick<ModelConnectionRow, "api_key_enc" | "trusted_private">,
  patch: Pick<ModelConnectionPatch, "expectedApiKeyVersion" | "expectedTrustedPrivate" | "trustedPrivate">,
  gives: boolean,
): void {
  const unread = gives
    ? [
        ...(patch.expectedApiKeyVersion === undefined
          ? [{ path: "expectedApiKeyVersion", message: "send the apiKeyVersion read with GET", code: "custom", reason: "key_version_required" }]
          : []),
        ...(patch.expectedTrustedPrivate === undefined
          ? [{ path: "expectedTrustedPrivate", message: "send the trustedPrivate read with GET", code: "custom", reason: "approval_read_required" }]
          : []),
      ]
    : [];
  if (unread.length) throw badRequest("an approval for confidential data is given for the key and the approval read: send them as read with GET", unread);
  if (patch.expectedApiKeyVersion !== undefined && patch.expectedApiKeyVersion !== keyVersion(saved.api_key_enc))
    throw conflictBecause("the model connection's API key was changed or removed since it was read: read it again", "key_changed");
  if (patch.trustedPrivate === true && patch.expectedTrustedPrivate !== undefined && patch.expectedTrustedPrivate !== saved.trusted_private)
    throw conflictBecause("the model connection's approval for confidential data was changed since it was read: read it again", "approval_changed");
}

/** Whether a change gives the approval for confidential data: `trustedPrivate: true` where the connection would not keep it. */
export const givesApproval = (
  saved: Pick<ModelConnectionRow, "provider" | "base_url" | "trusted_private">,
  patch: Pick<ModelConnectionPatch, "provider" | "baseUrl" | "apiKey" | "trustedPrivate">,
): boolean => patch.trustedPrivate === true && !trustAfter(saved, { ...patch, trustedPrivate: undefined });

export async function updateConnection(d: ConnectionDeps, tenantId: string, id: string, patch: ModelConnectionPatch): Promise<ModelConnectionRow | null> {
  const set: Record<string, unknown> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.provider !== undefined) set.provider = patch.provider;
  if (patch.baseUrl !== undefined) set.base_url = patch.baseUrl;
  if (patch.model !== undefined) set.model = patch.model;
  if (patch.aliases !== undefined) set.aliases = [...new Set(patch.aliases)];
  if (patch.vision !== undefined) set.vision = patch.vision;
  if (patch.contextTokens !== undefined) set.context_tokens = patch.contextTokens;
  if (patch.enabled !== undefined) set.enabled = patch.enabled;
  if (patch.trustedPrivate !== undefined) set.trusted_private = patch.trustedPrivate;
  if (patch.inputPricePerMillion !== undefined) set.input_price_per_mtok = patch.inputPricePerMillion;
  if (patch.outputPricePerMillion !== undefined) set.output_price_per_mtok = patch.outputPricePerMillion;
  if (patch.availableUntil !== undefined) set.available_until = patch.availableUntil;
  if (patch.outputMarking !== undefined) set.output_marking = patch.outputMarking;
  // The key check reads the row it writes, under a lock: a save that moved the key meanwhile is seen.
  return d.sql.begin(async (tx) => {
    const [c] = await tx<ModelConnectionRow[]>`SELECT * FROM model_connections WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
    if (!c) return null;
    // Checked first, on the row under the lock: a move saved meanwhile is seen, and nothing of this change is saved.
    assertDestinationAsRead(c, patch);
    // The key stored, sent again (a client that sends the whole connection): no change of key, nothing written for it
    // (its version stays), and the approval is kept.
    const apiKey = patch.apiKey !== undefined && !sameKey(d.key, c.api_key_enc, patch.apiKey) ? patch.apiKey : undefined;
    assertKeyAsRead(c, patch, givesApproval(c, { ...patch, apiKey }));
    if (patch.apiKey === undefined && c.api_key_enc) {
      assertKeyStays(c, { provider: patch.provider ?? c.provider, baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : c.base_url });
    }
    if (apiKey !== undefined) {
      set.api_key_enc = apiKey === null ? null : encrypt(d.key, apiKey);
      set.api_key_hint = apiKey === null ? null : hint(apiKey);
    }
    // Read from the row under the lock, as the key: a move saved meanwhile counts too.
    const trusted = trustAfter(c, { ...patch, apiKey });
    if (trusted !== c.trusted_private) set.trusted_private = trusted;
    // The rules of a whole connection, on the row as it stands under the lock (the route checked the one it read
    // before): what it needs to make calls, and private only inside this network or with the approval. A row saved
    // before the private rule can still be renamed or turned off.
    const next = { provider: patch.provider ?? c.provider, baseUrl: patch.baseUrl !== undefined ? patch.baseUrl : c.base_url };
    const model = patch.model ?? c.model;
    const problem = targetProblem({ ...next, model, apiKey: patch.apiKey !== undefined ? patch.apiKey : c.api_key_enc ? "stored" : null });
    if (problem) throw targetError(problem);
    const placement = patch.provider !== undefined || patch.baseUrl !== undefined || apiKey !== undefined || patch.aliases !== undefined || patch.trustedPrivate !== undefined;
    if (placement && privateProblem({ ...next, aliases: patch.aliases ?? c.aliases, trustedPrivate: trusted }, d.allowPrivate)) throw outsidePrivate();
    // `eu` kept or set where AWS Bedrock's address and model process the data outside the EU by default would be
    // untrue: checked when the change is about where it runs (a row saved before this rule can still be renamed or
    // turned off). The region the update keeps, as the statement below computes it.
    if (patch.provider !== undefined || patch.baseUrl !== undefined || patch.model !== undefined || patch.region !== undefined) {
      const saved = storedRegion(c.region) ?? null;
      const asked = patch.region !== undefined ? patch.region : saved;
      const elsewhere = (patch.baseUrl !== undefined && patch.baseUrl !== c.base_url) || (patch.model !== undefined && patch.model !== c.model);
      if ((elsewhere && asked === saved ? null : asked) === "eu" && euSettingUntrue({ ...next, model })) throw regionOutsideEu();
    }
    // A region set by hand is for one address and model: another one goes back to its default, unless the same request
    // sets another region (the console sends every field, the region it showed included).
    const moved = [
      patch.baseUrl !== undefined ? tx`base_url IS DISTINCT FROM ${patch.baseUrl}::text` : null,
      patch.model !== undefined ? tx`model IS DISTINCT FROM ${patch.model}::text` : null,
    ].filter((x) => x !== null);
    const region = patch.region === undefined ? tx`region` : tx`${patch.region}::text`;
    if (patch.region !== undefined && !moved.length) set.region = patch.region;
    const regionSet = moved.length ? tx`, region = CASE WHEN (${moved.reduce((a, b) => tx`${a} OR ${b}`)}) AND region IS NOT DISTINCT FROM ${region} THEN NULL ELSE ${region} END` : tx``;
    if (!Object.keys(set).length) return c;
    const [row] = await tx<ModelConnectionRow[]>`
      UPDATE model_connections SET ${tx(set)}${regionSet}, updated_at = now()
      WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING *`;
    return row ?? null;
  });
}

export async function deleteConnection(sql: Sql, tenantId: string, id: string): Promise<boolean> {
  const rows = await sql`DELETE FROM model_connections WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`;
  return rows.length > 0;
}

/** What a connection needs to make calls. */
export interface ConnectionTarget {
  id: string;
  provider: "anthropic" | "openai-compatible";
  baseUrl: string | null;
  model: string;
  apiKey: string | null;
  vision?: boolean;
  contextTokens?: number | null;
  /** Trusted with private data although outside this network. */
  trustedPrivate?: boolean;
  /** Where it processes the data as an admin set it; null or unset: the default for its address. */
  region?: Region | null;
}

/** A problem with the details themselves, found before any call: `code` for the connection test, `reason` for a 400's details at `baseUrl`. */
export interface TargetProblem {
  message: string;
  code: Extract<ModelProblemCode, "auth_failed" | "unreachable">;
  reason?: "bedrock_address_required" | "bedrock_address_path" | "bedrock_address_https";
}

// AWS Bedrock's model ids (`anthropic.…` with an optional inference profile, `eu.`, `global.`, `us-gov.`…) and its API keys
// (long-term `ABSK…`, short-term `bedrock-api-key-…`): never for Anthropic's own API.
const BEDROCK_MODEL = /^([a-z]{2,6}(-[a-z]+)?\.)?anthropic\./i;
// Found anywhere in the value, as lib/secrets.ts masks it: also pasted after `Bearer `, a variable's name or a quote.
const BEDROCK_KEY = /(?:^|[^A-Za-z0-9+/_-])(?:ABSK[A-Za-z0-9+/]{20,}|bedrock-api-key-[A-Za-z0-9+/_%-]{20,})/;
// More than the key: a space or line break anywhere (`Bearer …`), a character outside printable ASCII, a quote, or `=`
// before the end (`NAME=…`; base64 padding at the end stays).
const KEY_EXTRA = /[^\x21-\x7e]|["'`]|=(?!=*$)/;

/** A key typed with more than the key (400 `key_format` at `apiKey`): it would be sent and stored as typed. */
export function keyFormatError(apiKey: string | null | undefined): ApiError | null {
  if (typeof apiKey !== "string" || !KEY_EXTRA.test(apiKey)) return null;
  const message = "paste only the key: without spaces or line breaks, quotes, `Bearer ` or a variable's name";
  return badRequest(message, [{ path: "apiKey", message, code: "custom", reason: "key_format" }]);
}

/** The address rule of AWS Bedrock that refuses a saved connection with its key now, or null (also when the key cannot be read). */
export function savedAddressProblem(r: Pick<ModelConnectionRow, "provider" | "base_url" | "model" | "api_key_enc">, key: Buffer): TargetProblem["reason"] | null {
  let apiKey: string | null = null;
  if (r.api_key_enc) {
    try {
      apiKey = decrypt(key, r.api_key_enc);
    } catch {
      return null;
    }
  }
  return targetProblem({ provider: r.provider, baseUrl: r.base_url, model: r.model, apiKey })?.reason ?? null;
}

/** A saved region, where In the EU set before AWS Bedrock's rule that now refuses it reads as the default for its address. */
export function savedRegion(r: Pick<ModelConnectionRow, "provider" | "base_url" | "model" | "region">): Region | null {
  const s = storedRegion(r.region);
  return s === "eu" && euSettingUntrue({ provider: r.provider, baseUrl: r.base_url, model: r.model }) ? null : s;
}

const withReason = (reason: TargetProblem["reason"] | null) => (reason ? { addressRefused: reason } : {});
const BEDROCK_EXAMPLE = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";

export function targetProblem(t: Pick<ConnectionTarget, "provider" | "baseUrl" | "apiKey"> & { model?: string | undefined }): TargetProblem | null {
  const bedrock = serviceName(t) === AWS_BEDROCK;
  const bedrockKey = BEDROCK_KEY.test(t.apiKey ?? "");
  // A Bedrock API key goes only to AWS Bedrock's own address (its host as a URL parses it, anchored), whatever the kind.
  if (bedrockKey && t.baseUrl && !bedrock) {
    return {
      code: "unreachable",
      reason: "bedrock_address_required",
      message: `This is an AWS Bedrock API key: it is sent only to AWS Bedrock's own address in the AWS Region you call (bedrock-runtime.<Region>.amazonaws.com), for example ${BEDROCK_EXAMPLE}`,
    };
  }
  // The key travels as a bearer token: never in clear text.
  if (bedrock && new URL(t.baseUrl!).protocol !== "https:") {
    return { code: "unreachable", reason: "bedrock_address_https", message: `AWS Bedrock's address starts with https://, for example ${BEDROCK_EXAMPLE}` };
  }
  if (t.provider === "openai-compatible" && !t.baseUrl) {
    return { code: "unreachable", message: "an OpenAI-compatible model needs the server's base URL (for example https://api.openai.com/v1 or http://localhost:11434/v1)" };
  }
  if (t.provider !== "anthropic") return null;
  // Without an address the key goes to Anthropic's API: refused for AWS's model ids and keys.
  if (!t.baseUrl && (BEDROCK_MODEL.test(t.model?.trim() ?? "") || bedrockKey)) {
    return {
      code: "unreachable",
      reason: "bedrock_address_required",
      message: `This is a model or key of AWS Bedrock: enter AWS Bedrock's address in the AWS Region you call, for example ${BEDROCK_EXAMPLE}, so that the key is not sent to Anthropic's API`,
    };
  }
  if (!t.apiKey) return { code: "auth_failed", message: bedrock ? "a Claude model on AWS Bedrock needs a Bedrock API key" : "a Claude model needs an Anthropic API key" };
  // AWS serves Claude's Messages API under /anthropic (the SDK adds /v1/messages); the bare endpoint answers another API.
  if (bedrock && !/\/anthropic\/?$/.test(new URL(t.baseUrl!).pathname)) {
    return {
      code: "unreachable",
      reason: "bedrock_address_path",
      message: `Claude on AWS Bedrock answers at the address ending in /anthropic, for example https://${new URL(t.baseUrl!).host.replace(/\.$/, "")}/anthropic`,
    };
  }
  return null;
}

/** A problem with the details as the API answers it: 400, with `reason` at `baseUrl` when the problem has one. */
export const targetError = (p: TargetProblem): ApiError =>
  p.reason ? badRequest(p.message, [{ path: "baseUrl", message: p.message, code: "custom", reason: p.reason }]) : badRequest(p.message);

/** The refusal of `eu` where AWS Bedrock may process the data outside the EU (400 `region_outside_eu` at `region`). */
export const regionOutsideEu = (): ApiError =>
  badRequest("AWS Bedrock may process the data outside the EU with this address and model", [
    {
      path: "region",
      message: "use an AWS Region in the EU in the address (such as eu-south-1) with the model's eu. inference profile, or choose another region than In the EU",
      code: "custom",
      reason: "region_outside_eu",
    },
  ]);

/** A probe's details; `keyUnreadable` when the saved key it would use cannot be read. */
export type ProbeTarget = ConnectionTarget & { keyUnreadable?: boolean };

const KEY_UNREADABLE = "The saved API key cannot be read (it was saved under another SECRET_KEY): enter it again.";

/** The refusal of a model outside this network for `private` without the approval (400 `private_external` at `aliases`). */
export const outsidePrivate = (): ApiError =>
  badRequest("a model outside your network can serve the private alias only when it is trusted with private data", [
    { path: "aliases", message: "remove private, or mark the model as trusted with private data", code: "custom", reason: "private_external" },
  ]);

/** A model outside this network may serve `private` only when trusted with private data. */
export function privateProblem(t: { provider: string; baseUrl: string | null; aliases: string[]; trustedPrivate: boolean }, allowPrivate: boolean): boolean {
  return t.aliases.includes(PRIVATE_ALIAS) && !t.trustedPrivate && connectionLocation(t, allowPrivate) === "external";
}

/** Whether the address guard refuses this address before any lookup (guardedFetch): never, or only while private addresses may not be called. */
function refusedTarget(baseUrl: string | null, allowPrivate: boolean): "outbound" | "address" | undefined {
  // No address of its own: the provider's public API.
  if (!baseUrl) return undefined;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (refusedBeforeLookup(url, true)) return "address";
  return !allowPrivate && refusedBeforeLookup(url, false) ? "outbound" : undefined;
}

export function buildChatModel(t: ConnectionTarget, allowPrivate: boolean, firstTokenTimeoutMs?: number, stallTimeoutMs?: number): ChatModel {
  // Answers capped while read (a line of a stream, or the whole of any other answer).
  const fetch = cappedFetch(guardedFetch(allowPrivate));
  // Where it is: by its address, or outside while private addresses may not be called (connectionLocation).
  // Only an admin's explicit trust lets one outside serve private.
  const privateOverride = t.trustedPrivate ? true : undefined;
  const outside = allowPrivate ? undefined : true;
  const refusedAddress = refusedTarget(t.baseUrl, allowPrivate);
  if (t.provider === "anthropic") {
    return new AnthropicChat({ id: t.id, model: t.model, apiKey: t.apiKey ?? undefined, baseUrl: t.baseUrl ?? undefined, fetch, firstTokenTimeoutMs, stallTimeoutMs, privateOverride, outside, refusedAddress, region: t.region ?? undefined });
  }
  return new OpenAICompatibleChat({
    id: t.id,
    model: t.model,
    baseUrl: t.baseUrl ?? "",
    apiKey: t.apiKey ?? undefined,
    requiresKey: false,
    vision: t.vision ?? false,
    contextTokens: t.contextTokens ?? undefined,
    firstTokenTimeoutMs,
    stallTimeoutMs,
    fetch,
    privateOverride,
    outside,
    refusedAddress,
    region: t.region ?? undefined,
  });
}

/** What the server answered, for the logs (shortened). */
const logDetail = (err: unknown) => maskSecrets(err instanceof ModelError && err.detail ? err.detail : err instanceof Error ? err.message : String(err)).slice(0, 500);

/** Send a one-line prompt and report the reply, the time taken and any error (a stable code and a message for people). */
export async function testConnection(
  t: ProbeTarget,
  allowPrivate: boolean,
  log?: Pick<Logger, "warn">,
): Promise<{ ok: boolean; reply: string; error: string | null; code: ModelProblemCode | typeof SECRET_UNREADABLE | null; status: number | null; durationMs: number }> {
  const started = Date.now();
  if (t.keyUnreadable) return { ok: false, reply: "", error: KEY_UNREADABLE, code: SECRET_UNREADABLE, status: null, durationMs: 0 };
  const problem = targetProblem(t);
  // The address is at fault (AWS Bedrock's rules): the same 400 as on saving, at baseUrl; nothing is sent.
  if (problem?.reason) throw targetError(problem);
  if (problem) return { ok: false, reply: "", error: problem.message, code: problem.code, status: null, durationMs: 0 };
  const model = buildChatModel(t, allowPrivate);
  let reply = "";
  try {
    for await (const chunk of model.stream({
      system: "You are checking that a connection works.",
      messages: [{ role: "user", content: "Reply with the single word: OK" }],
      question: "Reply with the single word: OK",
      sources: [],
      // Reasoning models spend part of the budget before they answer.
      maxOutputTokens: 256,
      signal: AbortSignal.timeout(60_000),
    })) {
      if (chunk.type === "text") reply += chunk.text;
      if (reply.length > 200) break;
    }
    return { ok: true, reply: reply.trim().slice(0, 200), error: null, code: null, status: null, durationMs: Date.now() - started };
  } catch (err) {
    const p = modelProblem(err, allowPrivate, serviceName(t));
    log?.warn({ provider: t.provider, code: p.code, status: p.status, err: logDetail(err) }, "model connection test failed");
    return { ok: false, reply: "", error: p.message, code: p.code, status: p.status, durationMs: Date.now() - started };
  }
}

/** A failed model-list call as a 400 with a stable `details.reason` (and `details.status`). */
export function connectionError(err: unknown, allowPrivate: boolean, log?: Pick<Logger, "warn">): ApiError {
  // Found before any call (a saved key that cannot be read): already in words.
  if (err instanceof ApiError) return err;
  const p = modelProblem(err, allowPrivate);
  log?.warn({ code: p.code, status: p.status, err: logDetail(err) }, "model list failed");
  return new ApiError(ErrorCode.BadRequest, p.message, { reason: p.code, ...(p.status ? { status: p.status } : {}) });
}

/** Model names the server offers (`GET /models`), for picking one; sorted. */
export async function listProviderModels(t: Omit<ProbeTarget, "id" | "model">, allowPrivate: boolean): Promise<string[]> {
  if (t.keyUnreadable) throw new ApiError(ErrorCode.BadRequest, KEY_UNREADABLE, { reason: SECRET_UNREADABLE });
  const problem = targetProblem(t);
  if (problem) throw problem.reason ? targetError(problem) : new ApiError(ErrorCode.BadRequest, problem.message, { reason: problem.code });
  // Its Messages API has no model list: the admin types the inference profile id.
  if (t.provider === "anthropic" && serviceName(t) === AWS_BEDROCK) {
    throw new ApiError(ErrorCode.BadRequest, "AWS Bedrock does not list its models here: type the inference profile id, for example eu.anthropic.claude-haiku-5-5.", { reason: "no_model_list" });
  }
  const base = (t.baseUrl ?? (t.provider === "anthropic" ? ANTHROPIC_API_URL : "")).replace(/\/$/, "");
  const url = t.provider === "anthropic" ? `${base}/v1/models?limit=1000` : `${base}/models`;
  const headers: Record<string, string> =
    t.provider === "anthropic"
      ? { "x-api-key": t.apiKey ?? "", "anthropic-version": "2023-06-01" }
      : t.apiKey
        ? { authorization: `Bearer ${t.apiKey}` }
        : {};
  const res = await guardedFetch(allowPrivate)(url, { headers, signal: AbortSignal.timeout(20_000) });
  const text = res.ok ? await readText(res) : await errorText(res);
  if (!res.ok) throw new ModelError(`${url} answered ${res.status}`, false, res.status, text.slice(0, 300));
  let body: { data?: { id?: unknown }[]; models?: { name?: unknown; model?: unknown }[] };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new ModelError("the answer is not JSON", false, undefined, text.slice(0, 300));
  }
  // OpenAI and Anthropic: { data: [{ id }] }; Ollama's native /api/tags: { models: [{ name }] }.
  const names = [...(body.data ?? []).map((m) => m.id), ...(body.models ?? []).map((m) => m.name ?? m.model)];
  return [...new Set(names.filter((n): n is string => typeof n === "string" && n.length > 0))].sort();
}

/**
 * The connection's details for a probe: the typed key, or the saved one when the key was left out, and then only
 * for the provider and origin it was saved for (400 `secret_origin_changed` otherwise).
 */
export async function probeTarget(d: ConnectionDeps, tenantId: string, p: ModelConnectionProbe, log?: Pick<Logger, "warn">): Promise<ProbeTarget> {
  let apiKey = p.apiKey ?? null;
  let keyUnreadable = false;
  if (p.apiKey === undefined && p.connectionId) {
    const row = await getConnection(d.sql, tenantId, p.connectionId);
    if (row?.api_key_enc) {
      assertKeyStays(row, p);
      apiKey = readSecret(d.key, row.api_key_enc, { kind: "model_connection", id: row.id, tenantId, name: row.name }, log);
      keyUnreadable = apiKey === null;
    }
  }
  return { id: "test", provider: p.provider, baseUrl: p.baseUrl, model: p.model ?? "", apiKey, ...(keyUnreadable ? { keyUnreadable } : {}) };
}

/** Keeps every tenant's connections loaded in the registry. */
export class ConnectionSync {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  /** id -> updated_at of the deployments built last time, to rebuild only what changed. */
  private built = new Map<string, { stamp: number; model: ChatModel; target: string }>();
  /** Connections left out by the address rules, by id and version, logged once. */
  private refusedLogged = new Set<string>();

  constructor(
    private readonly d: ConnectionDeps,
    private readonly models: ModelRegistry,
    private readonly log: Logger,
  ) {}

  start(): void {
    this.timer ??= setInterval(() => void this.refresh().catch((err) => this.log.warn({ err }, "model connections sync failed")), SYNC_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Load every enabled connection now. Concurrent calls share one load that starts after the latest change. */
  async refresh(): Promise<void> {
    const previous = this.running;
    const next = (async () => {
      await previous?.catch(() => {});
      await this.load();
    })();
    this.running = next;
    try {
      await next;
    } finally {
      if (this.running === next) this.running = null;
    }
  }

  private async load(): Promise<void> {
    const rows = await this.d.sql<ModelConnectionRow[]>`SELECT * FROM model_connections WHERE enabled ORDER BY tenant_id, created_at, id`;
    const byTenant = new Map<string, TenantDeployment[]>();
    const built = new Map<string, { stamp: number; model: ChatModel; target: string }>();
    for (const r of rows) {
      const stamp = r.updated_at.getTime();
      let entry = this.built.get(r.id);
      if (!entry || entry.stamp !== stamp) {
        const apiKey = r.api_key_enc ? readSecret(this.d.key, r.api_key_enc, { kind: "model_connection", id: r.id, tenantId: r.tenant_id, name: r.name }, this.log) : null;
        // A key that cannot be read (logged once): the model is left out until it is entered again.
        if (r.api_key_enc && apiKey === null) continue;
        if (r.provider === "anthropic" && !apiKey) continue;
        // Saved before AWS Bedrock's address rules (its key elsewhere, over http): left out, and said once per version.
        const refused = targetProblem({ provider: r.provider, baseUrl: r.base_url, model: r.model, apiKey })?.reason;
        if (refused) {
          if (!this.refusedLogged.has(`${r.id}:${stamp}`)) this.log.warn({ connection: r.id, tenantId: r.tenant_id, reason: refused }, "model connection left out: AWS Bedrock's address rules refuse it");
          this.refusedLogged.add(`${r.id}:${stamp}`);
          continue;
        }
        entry = {
          stamp,
          // What its calls go to: a change forgets its failures (ModelRegistry.setTenantDeployments).
          target: createHash("sha256").update(JSON.stringify([r.provider, r.base_url, r.model, apiKey])).digest("base64url"),
          model: buildChatModel(
            { id: r.id, provider: r.provider, baseUrl: r.base_url, model: r.model, apiKey, vision: r.vision, contextTokens: r.context_tokens, trustedPrivate: r.trusted_private, region: savedRegion(r) },
            this.d.allowPrivate,
            this.d.firstTokenTimeoutMs,
            this.d.stallTimeoutMs,
          ),
        };
      }
      built.set(r.id, entry);
      const list = byTenant.get(r.tenant_id) ?? [];
      list.push({ model: entry.model, aliases: r.aliases, target: entry.target });
      byTenant.set(r.tenant_id, list);
    }
    for (const t of this.models.tenantsWithDeployments()) if (!byTenant.has(t)) this.models.setTenantDeployments(t, []);
    for (const [t, list] of byTenant) this.models.setTenantDeployments(t, list);
    this.built = built;
    await this.loadOrders();
  }

  /** Saved model orders (model_orders), applied after the connections they may name. */
  private async loadOrders(): Promise<void> {
    const rows = await this.d.sql<{ tenant_id: string; alias: string; deployment_ids: string[]; unused_ids: string[] }[]>`
      SELECT tenant_id, alias, deployment_ids, unused_ids FROM model_orders ORDER BY tenant_id, alias`;
    const byTenant = new Map<string, Record<string, TenantOrder>>();
    for (const r of rows) {
      const orders = byTenant.get(r.tenant_id) ?? {};
      orders[r.alias] = { order: r.deployment_ids, unused: r.unused_ids };
      byTenant.set(r.tenant_id, orders);
    }
    for (const t of this.models.tenantsWithOrders()) if (!byTenant.has(t)) this.models.setTenantOrders(t, {});
    for (const [t, orders] of byTenant) this.models.setTenantOrders(t, orders);
  }
}

/**
 * AWS Bedrock's address rules (1.0.55): its API key goes only to AWS Bedrock's own address, over https; its model ids and
 * keys never go to Anthropic's API; Claude answers under /anthropic. Pure: used for the connections saved in the console
 * (save, test, model list, load) and for the models the operator configures (models file, environment).
 */
import { AWS_BEDROCK } from "./endpointRegions.js";
import type { ModelProblemCode } from "./problems.js";
import { serviceName } from "./region.js";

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

const BEDROCK_EXAMPLE = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";

const KEY_ELSEWHERE = `This is an AWS Bedrock API key: it is sent only to AWS Bedrock's own address in the AWS Region you call (bedrock-runtime.<Region>.amazonaws.com), for example ${BEDROCK_EXAMPLE}`;

export function targetProblem(t: { provider: string; baseUrl: string | null; apiKey: string | null; model?: string | undefined }): TargetProblem | null {
  const bedrock = serviceName(t) === AWS_BEDROCK;
  const bedrockKey = BEDROCK_KEY.test(t.apiKey ?? "");
  // A Bedrock API key goes only to AWS Bedrock's own address (its host as a URL parses it, anchored), whatever the kind.
  if (bedrockKey && t.baseUrl && !bedrock) {
    return { code: "unreachable", reason: "bedrock_address_required", message: KEY_ELSEWHERE };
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

/**
 * The address rule a model configured by the operator breaks (a models file's deployment, embeddings or reranker, or one
 * from the environment), or null: the reason and a message, never the key. A Bedrock key on another provider's API too.
 */
export function configuredAddressProblem(d: { provider: string; baseUrl?: string | null | undefined; model?: string | undefined; apiKey?: string | null | undefined }): TargetProblem | null {
  if (d.provider === "anthropic" || d.provider === "openai-compatible") {
    const p = targetProblem({ provider: d.provider, baseUrl: d.baseUrl ?? null, model: d.model, apiKey: d.apiKey ?? null });
    return p?.reason ? p : null;
  }
  return d.apiKey && BEDROCK_KEY.test(d.apiKey) ? { code: "unreachable", reason: "bedrock_address_required", message: KEY_ELSEWHERE } : null;
}

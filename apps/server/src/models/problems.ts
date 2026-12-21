/**
 * Why a call to a model server failed, as a stable code with a short message for people (the
 * console's connection test). The server's own answer stays in ModelError.detail, for the logs.
 */
import { outboundProblem } from "../lib/outbound.js";
import { MODEL_ID_INVALID, ModelError, ON_DEMAND_UNSUPPORTED } from "./types.js";
import { tooLarge } from "./limits.js";
import { AWS_BEDROCK } from "./endpointRegions.js";

export type ModelProblemCode = "auth_failed" | "no_credit" | "model_not_found" | "rate_limited" | "unreachable" | "timeout" | "bad_response" | "upstream_error" | "too_large";

export interface ModelProblem {
  code: ModelProblemCode;
  /** The model server's HTTP status, when it answered. */
  status: number | null;
  message: string;
}

const CREDIT = /credit balance|billing|quota|insufficient[ _](?:funds|credit|balance|quota)|payment required/i;
const NO_MODEL = /model.{0,80}(?:not (?:found|loaded|exist)|does not exist|unknown)|model_not_found|no models? (?:is |are )?loaded/i;

/**
 * What to fix on AWS Bedrock, where a refused call is also a policy or a model not enabled for the account, and a base
 * model id needs its inference profile.
 */
function bedrockProblem(status: number, text: string): ModelProblem | null {
  if (status === 401 || status === 403) {
    return {
      code: "auth_failed",
      status,
      message:
        "AWS refused the call. Check that the Bedrock API key is right, active and not expired; that its permissions allow this inference profile and its model in each Region the profile uses; " +
        "and that the model is enabled for the account (the first call enables it, which takes AWS Marketplace permissions and a valid payment method, and may take a few minutes).",
    };
  }
  if (status === 404) {
    return {
      code: "model_not_found",
      status,
      message:
        "AWS does not find this model here. Check the inference profile id (for example eu.anthropic.claude-haiku-5-5) and the Region in the address; " +
        "Claude models before Claude Opus 4.7 also need Anthropic's use case details, sent once in the Bedrock console.",
    };
  }
  if (status === 400 && ON_DEMAND_UNSUPPORTED.test(text)) {
    return { code: "model_not_found", status, message: "This model is served only through an inference profile: use its id, for example eu.anthropic.claude-haiku-5-5." };
  }
  // A model id typed by hand (Bedrock lists none here): wrong, or not offered in the address's Region.
  if (status === 400 && MODEL_ID_INVALID.test(text)) {
    return {
      code: "model_not_found",
      status,
      message: "AWS does not know this model id here. Check the inference profile id (for example eu.anthropic.claude-haiku-5-5) and that the profile is offered in the Region in the address.",
    };
  }
  return null;
}

/** `service`: the known cloud service at the model's address (serviceName), for advice that fits it. */
export function modelProblem(err: unknown, allowPrivate: boolean, service: string | null = null): ModelProblem {
  // Past MODEL_RESPONSE_MAX_BYTES or MODEL_STREAM_LINE_MAX_BYTES, also when a client library wrapped it.
  if (tooLarge(err)) return { code: "too_large", status: null, message: "The server's answer is larger than this server accepts (MODEL_RESPONSE_MAX_BYTES, MODEL_STREAM_LINE_MAX_BYTES)." };
  if (err instanceof ModelError && err.status) {
    const status = err.status;
    const text = err.detail ?? "";
    const aws = service === AWS_BEDROCK ? bedrockProblem(status, text) : null;
    if (aws) return aws;
    if (status === 402 || CREDIT.test(text)) return { code: "no_credit", status, message: "The account has no credit left or has reached its quota." };
    if (status === 401 || status === 403) return { code: "auth_failed", status, message: "The server refused the API key: check that it is correct and still active." };
    if (status === 404 || NO_MODEL.test(text)) {
      return { code: "model_not_found", status, message: "The server does not offer this model (or the base URL is wrong): check the model name and the address." };
    }
    if (status === 429) return { code: "rate_limited", status, message: "The server is limiting requests: try again in a moment." };
    if (status === 408 || status === 504) return { code: "timeout", status, message: "The server did not answer in time." };
    return { code: "upstream_error", status, message: `The model server answered with an error (HTTP ${status}).` };
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/within \d+ ms/.test(message)) return { code: "timeout", status: null, message: "The model did not answer in time." };
  // A broken stream, or an answer in another format.
  if (err instanceof ModelError && /^(?:stream|the answer)/.test(message)) {
    return { code: "bad_response", status: null, message: "The server's answer could not be read: check that it speaks the chosen protocol." };
  }
  const o = outboundProblem(err, allowPrivate);
  // A refused address or a certificate problem: the server cannot be reached as configured.
  if (o.code === "timeout") return { code: "timeout", status: null, message: o.message };
  if (o.code === "bad_response") return { code: "bad_response", status: null, message: o.message };
  return { code: "unreachable", status: null, message: o.message };
}

/**
 * The AI models page in words (views/models.js): the kinds of model service the form offers, where a model sends and
 * processes the data, what each type of work is for, and why a test failed, in plain sentences.
 */
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { calendarDay } from "../../words";
import type { ModelConnection, Region } from "@m-ai-a/protocol";

type T = I18n["t"];
type Words = Pick<I18n, "t" | "lang">;

export type PresetId = "anthropic" | "bedrock" | "openai" | "ollama" | "vllm" | "other";

/**
 * Ready-made settings for the usual kinds of model service; the API knows two protocols. `example`: a model name, for
 * the hint. `url`: a Claude kind with an address of its own, required (AWS Bedrock); `gateway`: an optional address,
 * for a gateway in front of the API; `noList`: the service lists no models to load; `about`: one line on what it is.
 */
export interface Preset {
  id: PresetId;
  /** A product's name, shown as it is; null for the kind named in words. */
  label: string | null;
  provider: "anthropic" | "openai-compatible";
  baseUrl: string;
  url?: string;
  gateway?: boolean;
  noList?: boolean;
  key: "required" | "optional" | "none";
  local?: boolean;
  models?: readonly string[];
  example: string;
  about: string;
}

export const BEDROCK_EXAMPLE_URL = "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic";

export const PRESETS: readonly Preset[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    provider: "anthropic",
    baseUrl: "",
    gateway: true,
    key: "required",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    example: "claude-sonnet-5-5",
    about: msg("Claude through Anthropic's own service, with an API key from Anthropic."),
  },
  // Claude through AWS Bedrock's Messages API with a Bedrock API key; the model is an inference profile id (eu. keeps it in the EU).
  {
    id: "bedrock",
    label: "AWS Bedrock (Claude)",
    provider: "anthropic",
    baseUrl: "",
    url: BEDROCK_EXAMPLE_URL,
    noList: true,
    key: "required",
    models: ["eu.anthropic.claude-haiku-5-5"],
    example: "eu.anthropic.claude-haiku-5-5",
    about: msg("Claude through Amazon Web Services, in the AWS Region you choose, with a Bedrock API key."),
  },
  {
    id: "openai",
    label: "OpenAI",
    provider: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    key: "required",
    example: "gpt-5-mini",
    about: msg("OpenAI's service, with an API key from OpenAI."),
  },
  {
    id: "ollama",
    label: "Ollama",
    provider: "openai-compatible",
    baseUrl: "http://localhost:11434/v1",
    key: "none",
    local: true,
    example: "llama3.3",
    about: msg("A model server your organisation runs itself."),
  },
  {
    id: "vllm",
    label: "vLLM",
    provider: "openai-compatible",
    baseUrl: "http://localhost:8000/v1",
    key: "optional",
    local: true,
    example: "Qwen/Qwen3-8B",
    about: msg("A model server your organisation runs itself."),
  },
  {
    id: "other",
    label: null,
    provider: "openai-compatible",
    baseUrl: "",
    key: "optional",
    example: "llama3.3",
    about: msg("Any other service or server that answers like OpenAI's API."),
  },
];

export const presetById = (id: PresetId): Preset => PRESETS.find((p) => p.id === id)!;
export const presetLabel = (t: T, p: Preset): string => p.label ?? t("Another OpenAI-compatible server");

/** AWS Bedrock's own endpoints, as the server tells them (ENDPOINT_FAMILIES). */
const BEDROCK_HOST = /^(?:vpce-[a-z0-9-]+\.)?bedrock-(?:runtime(?:-fips)?|mantle)\.[a-z0-9-]+\.(?:amazonaws\.com|vpce\.amazonaws\.com|api\.aws)$/i;
export function onBedrock(url: string | null | undefined): boolean {
  try {
    return BEDROCK_HOST.test(new URL(url ?? "").hostname.replace(/\.$/, ""));
  } catch {
    return false;
  }
}
/** AWS Bedrock's ids of Claude models (`eu.anthropic.…`, `anthropic.…`), as the server tells them. */
const BEDROCK_MODEL = /^([a-z]{2,6}(-[a-z]+)?\.)?anthropic\./i;

/** The kind a saved connection was made with: by its protocol and address. */
export function presetOf(c: Pick<ModelConnection, "provider" | "baseUrl">): Preset {
  if (c.provider === "anthropic") return presetById(c.baseUrl && onBedrock(c.baseUrl) ? "bedrock" : "anthropic");
  const address = c.baseUrl?.replace(/\/$/, "");
  return PRESETS.find((p) => p.provider === c.provider && p.baseUrl && address === p.baseUrl) ?? presetById("other");
}

/** Whether a test's answer is about AWS Bedrock: by the kind chosen, the address or the model id. */
export function aboutBedrock(preset: Preset, baseUrl: string | null | undefined, model: string | null | undefined): boolean {
  return preset.id === "bedrock" || (preset.provider === "anthropic" && (onBedrock(baseUrl) || BEDROCK_MODEL.test((model ?? "").trim())));
}

// ---------------------------------------------------------------- types of work

const ALIAS_NAMES: Record<string, string> = { standard: msg("Standard"), fast: msg("Fast"), private: msg("Private") };
const ALIAS_INFO: Record<string, string> = {
  standard: msg("For answers"),
  fast: msg("For small tasks: summaries, suggestions"),
  private: msg("Only models on your network or approved for confidential data"),
};

/** The usual three types first, then any other already in use. */
export const USUAL_ALIASES = ["standard", "fast", "private"] as const;

/** A type of work by its name in words (Standard, Fast, Private); another one by the name it was given. */
export const aliasName = (t: T, alias: string): string => (ALIAS_NAMES[alias] ? t(ALIAS_NAMES[alias]) : alias);
/** What a usual type is for; null for one made by an organisation. */
export const aliasInfo = (t: T, alias: string): string | null => (ALIAS_INFO[alias] ? t(ALIAS_INFO[alias]) : null);
/** Whether a type is one of the usual three (named in words) or one an organisation made (shown as its code). */
export const usualAlias = (alias: string): boolean => Object.hasOwn(ALIAS_NAMES, alias);

/** A new type's name, as the API takes it. */
export const ALIAS_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

// ---------------------------------------------------------------- where the data goes

export type Tone = "success" | "warning" | "neutral";

export interface PlaceWords {
  /** Where it processes the data, short (a badge), its tone, and the sentence behind it. */
  region: { text: string; tone: Tone; detail: string } | null;
  /** Where it sends the data, short, and the sentence behind it. */
  location: { text: string; detail: string } | null;
}

interface Placed {
  location?: "network" | "external" | undefined;
  trustedPrivate?: boolean | undefined;
  region?: Region | undefined;
  regionAuto?: boolean | undefined;
}

/** Where a model sends and processes the data, from the API's `location`, `trustedPrivate` and `region`. */
export function placeWords(t: T, d: Placed): PlaceWords {
  const at = d.location === "external" && d.trustedPrivate ? "trusted" : d.location;
  const location =
    at === "network"
      ? { text: t("On your network"), detail: t("Its address is on your own network: what this model receives stays there, unless that server passes it on.") }
      : at === "trusted"
        ? {
            text: t("External service, approved for confidential data"),
            detail: t("An outside service approved for confidential data by your data protection officer: it may answer for Private."),
          }
        : at === "external"
          ? { text: t("External service"), detail: t("The questions and the passages from your knowledge go to this outside service.") }
          : null;
  const byHand = d.regionAuto === false ? ` ${t("Set by an administrator.")}` : "";
  const region =
    d.region === "eu"
      ? { text: t("In the EU"), tone: "success" as const, detail: t("Processes the data in the European Union.") + byHand }
      : d.region === "non_eu"
        ? { text: t("Outside the EU"), tone: "warning" as const, detail: t("Processes the data outside the European Union, or may do so.") + byHand }
        : d.region === "unknown"
          ? { text: t("Region not known"), tone: "neutral" as const, detail: t("Its address does not say where it processes the data.") + byHand }
          : null;
  return { region, location };
}

/** A region as a choice in the form ("In the EU"). */
export function regionOption(t: T, r: Region): string {
  return r === "eu" ? t("In the EU") : r === "non_eu" ? t("Outside the EU") : t("Not known");
}

// ---------------------------------------------------------------- facts of a connection

/** How answers can be marked as AI-generated, by the id the server lists; other ids show as they are. */
const MARKINGS: Record<string, string> = {
  upstream: msg("By the model's provider (upstream)"),
  "vllm-gumbel": msg("vLLM watermark (vllm-gumbel)"),
  none: msg("Not marked (none)"),
};
export const markingLabel = (t: T, id: string | null | undefined): string => (id ? (MARKINGS[id] ? t(MARKINGS[id]) : id) : t("Not stated"));

/** A price per million tokens; a dash when not set. */
export const price = (lang: Lang, v: number | null | undefined): string => (v == null ? "—" : Number(v).toLocaleString(lang, { maximumFractionDigits: 6 }));

/** The last day of use in words: plain while far, a warning when near, an error once passed. */
export function endDate({ t, lang }: Words, c: Pick<ModelConnection, "availableUntil" | "availability">): { text: string; tone: "plain" | "warning" | "error" } | null {
  if (!c.availableUntil) return null;
  const day = calendarDay(lang, c.availableUntil);
  if (c.availability === "expired") return { text: t("Was available until {0}: connect another model.", day), tone: "error" };
  if (c.availability === "expiring") return { text: t("Ending soon: available until {0}.", day), tone: "warning" };
  return { text: t("Available until {0}", day), tone: "plain" };
}

/** The state of a connection: in use, off, or not answering because its key cannot be read. */
export function stateOf(c: Pick<ModelConnection, "enabled" | "apiKeyUnreadable">): "on" | "off" | "unreadable" {
  return c.enabled && c.apiKeyUnreadable ? "unreadable" : c.enabled ? "on" : "off";
}

// ---------------------------------------------------------------- a test, in words

/** What to fix on AWS Bedrock, by the API's code; null where the usual words fit. */
function bedrockProblem(t: T, code: string | null | undefined): string | null {
  switch (code) {
    case "auth_failed":
      return t("AWS refused the call: check that the Bedrock API key is right and not expired, that its permissions allow this model, and that the model is enabled for the AWS account.");
    case "model_not_found":
      return t("AWS did not find this model in that Region: check the inference profile id (for example {0}) and the Region in the address.", presetById("bedrock").example);
    case "unreachable":
      return t("AWS Bedrock could not be reached at this address: Claude answers at Bedrock's address in your AWS Region, ending in /anthropic, for example {0}.", BEDROCK_EXAMPLE_URL);
    case "bad_response":
      return t("AWS answered, but not with Claude's API: check that the address ends in /anthropic.");
    default:
      return null;
  }
}

/** Why a model test failed, by the API's code (auth_failed, no_credit…); null for an unknown code. `bedrock`: the model is on AWS Bedrock. */
export function modelProblem(t: T, code: string | null | undefined, status?: number | null, bedrock = false): string | null {
  const aws = bedrock ? bedrockProblem(t, code) : null;
  if (aws) return aws;
  switch (code) {
    case "auth_failed":
      return t("The API key was refused: check that it is right and still active.");
    case "no_credit":
      return t("The account has no credit left: top it up with the provider.");
    case "model_not_found":
      return t("This model was not found on that server: check its name (Load the server's models lists them).");
    case "rate_limited":
      return t("Too many requests, or the quota is used up. Try again later.");
    case "unreachable":
      return t("The server could not be reached: check the address, and that this server can reach it.");
    case "timeout":
      return t("The model did not answer in time.");
    case "bad_response":
      return t("The server answered, but not like a model server: check the address (it usually ends in /v1).");
    case "upstream_error":
      return status ? t("The provider's server returned an error ({0}). Try again later.", status) : t("The provider's server returned an error. Try again later.");
    case "secret_unreadable":
      return t("Key not readable: enter it again.");
    case "too_large":
      return t("The server's answer is larger than this server accepts: check the address, or ask whoever manages the server to raise the limit.");
    case "no_model_list":
      return t("AWS Bedrock does not list its models here: type the inference profile id, for example {0}.", presetById("bedrock").example);
    default:
      return null;
  }
}

/** The answer of POST /model-connections/test (ModelConnectionTestResult). */
export interface TestResult {
  ok: boolean;
  reply: string;
  error: string | null;
  code?: string | null;
  status?: number | null;
  durationMs: number;
}

/**
 * A test's outcome in words: it works (with how long it took and the start of the reply), or what went wrong and
 * what to do, with the server's own message for whoever runs it.
 */
export function testWords({ t, lang }: Words, r: TestResult, bedrock: boolean): { ok: boolean; text: string; technical: string | null } {
  if (r.ok) {
    return { ok: true, text: t("It works: the model replied in {0}: «{1}»", formats(lang).duration(r.durationMs), r.reply.trim() || "…"), technical: null };
  }
  const why = modelProblem(t, r.code, r.status, bedrock) ?? t("The model did not answer.");
  return { ok: false, text: t("It did not work: {0}", why), technical: r.error };
}

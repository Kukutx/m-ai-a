import type { ClientToolDef, HandoffResult, OrganizationSector, RunEvent } from "@m-ai-a/protocol";
import { callAction, writes, type ActionRow } from "../actions/actions.js";
import type { Sql } from "../db/pool.js";
import { cut } from "../mcp/approval.js";
import { piiPlaceholderIn } from "../lib/pii.js";
import type { ToolDef } from "../models/types.js";
import { answerInPhrase, type AnswerIn } from "./answerIn.js";
import { digestOf } from "./inputs.js";
import { unknownOutcome } from "./outcome.js";
import { SOURCE_PAGE_TOOL } from "./pageTools.js";

/** Result content handed back to the model. */
export interface ToolOutput {
  content: string;
  isError: boolean;
  /** Sent, but no clear answer came back: it may have been done (runs/outcome.ts). */
  unknown?: true;
}

export interface RunTool {
  def: ToolDef;
  /** Label shown to the visitor while it runs. */
  title: string;
  kind: "builtin" | "action" | "client" | "mcp";
  /** Ask the visitor before running. */
  confirm: boolean;
  /**
   * It only reads, so a call that failed may be made again: an action with GET, or an MCP tool its server marks read-only
   * that a person let run without asking. Its failure is never an unknown outcome.
   */
  reads?: boolean;
  /** Where it comes from and at which revision, for an action or an MCP server: saved again, it is another version. */
  source?: string;
  /**
   * For an action or an MCP tool: still attached to the assistant, on, and as it was (the same revision; for an MCP tool,
   * still approved as it was). A confirmation does not carry over to another version.
   */
  stillCurrent?: () => Promise<boolean>;
  /** Server-side implementation (absent for client tools). */
  run?: (input: Record<string, unknown>, signal: AbortSignal) => Promise<ToolOutput>;
}

/** The longest argument title a confirmation shows. */
export const LABEL_MAX = 80;

/**
 * The titles a tool's own schema gives the arguments of a call (`properties.<name>.title`), as written, for the
 * visitor's confirmation card; undefined when it gives none. An argument without one is shown by its name. A title
 * shown twice (two arguments, or an argument's title and another's name) adds its argument's name, so the visitor
 * tells them apart; a long one is cut whole characters only (a half emoji would not store as JSON).
 */
export function argumentLabels(def: Pick<ToolDef, "parameters">, input: Record<string, unknown>): Record<string, string> | undefined {
  const props = def.parameters?.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return undefined;
  const labels: Record<string, string> = {};
  for (const name of Object.keys(input)) {
    const p = Object.hasOwn(props, name) ? (props as Record<string, unknown>)[name] : undefined;
    const title = p && typeof p === "object" ? (p as { title?: unknown }).title : undefined;
    if (typeof title === "string" && title.trim()) labels[name] = cut(title.trim(), LABEL_MAX);
  }
  const shown = new Map<string, number>();
  for (const name of Object.keys(input)) {
    const s = Object.hasOwn(labels, name) ? labels[name]! : name;
    shown.set(s, (shown.get(s) ?? 0) + 1);
  }
  for (const [name, title] of Object.entries(labels)) if (shown.get(title)! > 1) labels[name] = `${title} (${name})`;
  return Object.keys(labels).length ? labels : undefined;
}

/** The version a question to the visitor is bound to: the tool's source and revision, and what the model was told it does. */
export function toolVersion(tool: Pick<RunTool, "kind" | "source" | "def">): string {
  return `${tool.source ?? tool.kind}#${digestOf(tool.def)}`;
}

/**
 * An action, MCP or page tool called with a masked detail ([email], [phone]...) in its arguments:
 * the real value is not known here, so the call must not run. The result tells the model why.
 * Only when text given to the model may hold placeholders (`placeholders`: masking ran, or text
 * masked earlier is in the conversation); otherwise such text is ordinary data.
 */
export function maskedArgumentRefusal(tool: Pick<RunTool, "kind">, input: Record<string, unknown>, placeholders: boolean): ToolOutput | null {
  if (!placeholders || tool.kind === "builtin") return null;
  const placeholder = piiPlaceholderIn(input ?? {});
  if (!placeholder) return null;
  return {
    content:
      `Not done: the arguments contain ${placeholder}, a placeholder for a personal detail that was hidden for privacy, so its real value is not known here. ` +
      "Do not call a tool with it again, and do not ask the user to type the detail in this chat. Tell the user that, for privacy, this cannot be " +
      "completed from the chat, and point them to the official form or contact channel for it (from the sources, when they name one).",
    isError: true,
  };
}

export const SEARCH_TOOL = "search_knowledge";
export const HANDOFF_TOOL = "handoff_to_human";
/** Tool calls run in one step of an answer at most: a model that goes round in circles can write hundreds at once. */
export const STEP_CALLS = 16;
/** What the model reads for each call past them. */
export const PAST_STEP_CALLS = `Not run: at most ${STEP_CALLS} tool calls run at once. Answer with the results you have, or call again only what you still need.`;

/** Built-in tools that look in the assistant's own sources: calling one counts as searching for the "unanswered" rule. */
const LOOKING_TOOLS: ReadonlySet<string> = new Set([SEARCH_TOOL, SOURCE_PAGE_TOOL]);

/**
 * What the tools an answer called say about it, for the "unanswered" rule (insights/unanswered.ts): it searched (the
 * search, or a page opened), or it had material beside the sources (any other tool but the handoff). So a "not found"
 * after opening a page is still a question without an answer. Names are the built-in tools' own; a tool of an
 * integration that took a built-in's name is passed under another name (see the executor).
 */
export function toolFacts(names: readonly string[]): { searched: boolean; otherMaterial: boolean } {
  return { searched: names.some((n) => LOOKING_TOOLS.has(n)), otherMaterial: names.some((n) => !LOOKING_TOOLS.has(n) && n !== HANDOFF_TOOL) };
}

const DAY = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };

export const searchToolDef: ToolDef = {
  name: SEARCH_TOOL,
  description:
    "Search the knowledge base (documentation, help articles) and return numbered passages you can cite. " +
    "Use it when the sources already provided do not answer the question: try different keywords, synonyms, " +
    "the product's own terms, or look up a related topic. Do not repeat a search with the same query. " +
    "For events on a date or in a period (today, this weekend, the next 30 days, a month, a year), also give `from` and `to`: " +
    "the result then lists every event dated in that period, in date order, with how many there are in all.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", minLength: 2, maxLength: 300, description: "Search terms or a question." },
      from: { ...DAY, description: "First day of the period, YYYY-MM-DD (from the current date in the user's message)." },
      to: { ...DAY, description: "Last day of the period, YYYY-MM-DD; the same as `from` for one day." },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

/** The handoff tool's one required argument. */
const REASON = { type: "string", maxLength: 500, description: "One sentence: what the user needs help with." };

export const handoffToolDef: ToolDef = {
  name: HANDOFF_TOOL,
  description:
    "Pass the user's request to the team. Use it right away when the user explicitly asks for a person. " +
    "When they ask for an office, or you cannot solve their problem and the team could, offer it first and use it only if they accept. " +
    "A request passed on reaches the team with the transcript; the user sees in the chat what became of it (and the office's contacts when nobody from the team can answer now): do not repeat or paraphrase it. " +
    "Afterwards, answer only what else the user asked, if anything, in the language of their question.",
  parameters: {
    type: "object",
    properties: { reason: REASON },
    required: ["reason"],
    additionalProperties: false,
  },
};

/** A text with each phrase replaced; a phrase it no longer has is an error, so a changed text is never left half neutral. */
function neutral(text: string, swaps: [string, string][]): string {
  return swaps.reduce((t, [from, to]) => {
    if (!t.includes(from)) throw new Error(`neutral wording: "${from}" is not in the text`);
    return t.replace(from, to);
  }, text);
}

/** handoffToolDef in neutral words (1.0.55): for an organization whose sector is not `public`. */
export const handoffToolDefGeneral: ToolDef = {
  ...handoffToolDef,
  description: neutral(handoffToolDef.description, [
    ["When they ask for an office, or you cannot solve", "When they ask for the organization, or one of its offices or services, or you cannot solve"],
    ["(and the office's contacts when", "(and the organization's contacts when"],
  ]),
};

/**
 * The handoff tool of an assistant that asks the visitor first (1.0.47, `handoff.confirm`): it only offers a person,
 * on a card where the visitor chooses (see proposalResult). Same name and input as handoffToolDef.
 */
export const proposeToolDef: ToolDef = {
  name: HANDOFF_TOOL,
  description:
    "Offer the user a person from the team, or, when nobody from the team can answer now, show them that with the office's contacts: the chat shows them a card where they choose, and nothing reaches the team unless they accept. " +
    "Use it right away when the user asks for a person, and when they ask to talk to or write to an office or you cannot solve their problem and the team could. " +
    "Do not ask them yourself whether they want a person, and do not write the card's text. " +
    "Afterwards, answer only what else the user asked, if anything, in the language of their question.",
  parameters: handoffToolDef.parameters,
};

/** proposeToolDef in neutral words (1.0.55): for an organization whose sector is not `public`. */
export const proposeToolDefGeneral: ToolDef = {
  ...proposeToolDef,
  description: neutral(proposeToolDef.description, [
    ["when they ask to talk to or write to an office or you cannot solve", "when they ask to talk to or write to the organization, or one of its offices or services, or you cannot solve"],
    ["with the office's contacts", "with the organization's contacts"],
  ]),
};

/** How many of a group's topics the model reads (1.0.56): the first ones, in the administrator's order. */
const TOPICS_TOLD = 10;

/** The model's answer when no group clearly handles the request, or when it cannot tell (1.0.56): then the visitor is asked. */
export const NO_TEAM = "None of them";

/**
 * The handoff tool for an assistant: offering a person when it asks the visitor first, else handing over. With groups
 * (1.0.55, asking first or, 1.0.56, when a request finds its group by itself) it names the group that handles the request,
 * from each group's sentence and topics, or NO_TEAM. It never decides alone (teamFit.ts): only when the visitor's own words
 * show the same group does the card propose it, or the request go there. `sector` (1.0.55): `general` in neutral words; `public`, or absent, as before.
 */
export function handoffToolFor(confirm: boolean, groups: { name: string; description: string; topics?: string[] }[] = [], sector?: OrganizationSector): ToolDef {
  const general = sector === "general";
  const def = confirm ? (general ? proposeToolDefGeneral : proposeToolDef) : general ? handoffToolDefGeneral : handoffToolDef;
  if (!groups.length) return def;
  const list = groups
    .map((g) => {
      const what = [g.description.trim(), g.topics?.length ? `(${g.topics.slice(0, TOPICS_TOLD).join(", ")})` : ""].filter(Boolean).join(" ");
      return what ? `${g.name}: ${what}` : g.name;
    })
    .join("; ");
  return {
    ...def,
    parameters: {
      type: "object",
      properties: {
        reason: REASON,
        team: {
          type: "string",
          enum: [...groups.map((g) => g.name), NO_TEAM],
          description: `The group of the team that handles what the user needs, only when one clearly fits; "${NO_TEAM}" when unsure. The groups: ${list}.`,
        },
      },
      // A model that leaves the group out is not refused: the visitor is asked.
      required: ["reason"],
      additionalProperties: false,
    },
  };
}

/**
 * The result of proposeToolDef: the user sees the card (its question and buttons, in their language); nothing was sent
 * to the team, so the model must not say so, nor repeat the question. Anything else it writes is in the question's
 * language (`answerIn`, when known). `away` (1.0.54): nobody from the team can answer now, and the card says so.
 * `sector` (1.0.55): `general` names the organization's contacts; `public`, or absent, the office's.
 */
export function proposalResult(answerIn: AnswerIn | undefined, away = false, sector?: OrganizationSector): string {
  const language = answerInPhrase(answerIn);
  return (
    (away
      ? `The user now sees a card in the chat saying that nobody from the team is available right now, with ${sector === "general" ? "the organization's" : "the office's"} contacts and a button to leave their request to the team. Nothing has been sent to the team: ` +
        "do not say that the team was notified or that someone will reply, do not offer a person yourself, and do not repeat the card's text or contacts. "
      : "The user now sees a card in the chat asking whether they want to talk to a person from the team. Nothing has been sent to the team: " +
        "do not say that the team was notified or that someone will reply, and do not repeat the card's question. ") +
    `If the user asked only for a person, write nothing more. If they also asked something else, answer only that, ${language}.`
  );
}

/** What the handoff tool's result reads of a request for a person (see HandoffResult). */
export type HandoffOutcome = Pick<HandoffResult, "message" | "url" | "available" | "recorded" | "opensAt"> & {
  /** Whom the organization serves (1.0.55): `general` names the organization's contacts, `public` or absent the office's. */
  sector?: OrganizationSector | undefined;
};

/**
 * The handoff tool's result. The user already sees `message` (and the link) in the chat, so the model
 * must not say it again; anything else it writes is in the question's language (`answerIn`, when known).
 * `foreign`: the message is in another language than the user's (see handoffForeign), so the model tells them once in
 * theirs only that the team has been notified, promising nothing the message does not say.
 * Outside operator hours (1.0.49): not `recorded`, nothing reached the team, so the model must not say it did; recorded
 * while nobody is `available`, it must not promise a quick reply. The form with a message and a link is the same as
 * `{ message, url }`.
 */
export function handoffResult(r: HandoffOutcome, answerIn: AnswerIn | undefined, foreign?: boolean): string;
export function handoffResult(message: string, url: string | null, answerIn: AnswerIn | undefined, foreign?: boolean): string;
export function handoffResult(...args: [HandoffOutcome, AnswerIn | undefined, boolean?] | [string, string | null, AnswerIn | undefined, boolean?]): string {
  const [r, answerIn, foreign = false] =
    typeof args[0] === "string" ? [{ message: args[0], url: args[1] ?? null }, args[2] as AnswerIn | undefined, args[3]] : [args[0], args[1] as AnswerIn | undefined, args[2] as boolean | undefined];
  const { message, url } = r;
  const language = answerInPhrase(answerIn);
  if (r.recorded === false)
    return (
      `Nobody from the team is available now (outside the organization's hours), so the request was NOT passed on. The user already sees this in the chat: "${message}"${url ? `, with a link to ${url}` : ""}. ` +
      `Do not say that the team was notified or that someone will reply, and do not repeat, paraphrase or translate it${url ? " or the link" : ""}. ` +
      (r.sector === "general"
        ? `If the sources give the contacts or opening hours of the organization, or of the office or service concerned, give them, ${language}. `
        : `If the sources give the office's own contacts or opening hours, give them, ${language}. `) +
      `If the user also asked something else, answer only that, ${language}.`
    );
  // Outside the hours, the message says when the team is back; within them, nobody is online now (1.0.54).
  const later =
    r.recorded && r.available === false
      ? r.opensAt
        ? "Nobody can reply before the team is back (the message says when): do not promise a quick reply. "
        : "Nobody from the team is online right now: do not promise a reply or say when one will come. "
      : "";
  return (
    later +
    `The team has been notified. The user already sees this confirmation in the chat: "${message}"${url ? `, with a link to ${url}` : ""}. ` +
    (foreign
      ? `It is in another language than the user's: tell them once, in one short sentence ${language}, only that the team has been notified. Add nothing it does not say (no reply, time or channel of your own), do not translate the rest of it${url ? " and do not repeat the link" : ""}. `
      : `Do not repeat, paraphrase or translate it${url ? ", and do not repeat the link" : ""}. `) +
    (foreign ? "If the user asked only for a person, write nothing more than that sentence. " : "If the user asked only for a person, write nothing more. ") +
    `If they also asked something else, answer only that, ${language}.`
  );
}

/** The `handoff.requested` run event's data for a request for a person: what the widget shows, and the hours' fields only when set. */
export function handoffEventData(r: HandoffResult): Extract<RunEvent, { type: "handoff.requested" }>["data"] {
  return {
    message: r.message,
    url: r.url,
    ...(r.lang ? { lang: r.lang } : {}),
    ...(r.lead ? { lead: r.lead } : {}),
    ...(r.available !== undefined ? { available: r.available } : {}),
    ...(r.recorded !== undefined ? { recorded: r.recorded } : {}),
    ...(r.opensAt !== undefined ? { opensAt: r.opensAt } : {}),
    // A group request's own contacts (1.0.55), as the visitor's own request answers: shown at the end of its wait.
    ...(r.contacts ? { contacts: r.contacts } : {}),
    // Gone to a group by itself (1.0.56): which, and the card to change it.
    ...(r.team ? { team: r.team } : {}),
    ...(r.change ? { change: r.change } : {}),
  };
}

/** Server-side HTTP action as a tool. With `current`, a confirmed call checks first that the action was not changed meanwhile. */
export function actionTool(a: ActionRow, o: Parameters<typeof callAction>[2], current?: { sql: Sql; assistantId: string }): RunTool {
  const revision = a.revision ?? 0;
  const sql = current?.sql;
  return {
    def: { name: a.name, description: a.description, parameters: a.parameters },
    title: a.title,
    kind: "action",
    confirm: a.confirm,
    reads: !writes(a.method),
    source: `action/${a.id}@${revision}`,
    ...(sql
      ? {
          stillCurrent: async () =>
            (
              await sql`
                SELECT 1 FROM actions WHERE id = ${a.id} AND tenant_id = ${a.tenant_id} AND enabled AND revision = ${revision}
                  AND EXISTS (SELECT 1 FROM assistants WHERE id = ${current!.assistantId} AND ${a.id} = ANY(action_ids))`
            ).length > 0,
        }
      : {}),
    run: async (input) => {
      const r = await callAction(a, input, o);
      if (r.unknown) return { content: unknownOutcome(r.output), isError: true, unknown: true };
      return { content: r.output || (r.isError ? "error" : "(no content)"), isError: r.isError };
    },
  };
}

/** Tool registered by the host page; executed in the visitor's browser. */
export function clientTool(t: ClientToolDef): RunTool {
  return {
    def: { name: t.name, description: t.description, parameters: t.parameters },
    title: t.name.replace(/[_-]+/g, " "),
    kind: "client",
    confirm: false,
  };
}

/** Turn whatever the page returned into text for the model. */
export function stringifyOutput(v: unknown, max = 16_000): string {
  let s: string;
  if (v === undefined || v === null) s = "";
  else if (typeof v === "string") s = v;
  else {
    try {
      s = JSON.stringify(v);
    } catch {
      s = String(v);
    }
  }
  return s.length > max ? `${s.slice(0, max)}… (truncated)` : s;
}

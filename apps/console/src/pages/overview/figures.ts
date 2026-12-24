/**
 * The Overview's figures as data (the classic console's views/overview.js): shares, the change against the previous
 * period, and what needs a person, one line per kind of problem (plan §21 C18).
 */
import type { CapacityAlert, McpServer, McpServerErrorCode, Overview, OverviewPeriod, WidgetReadiness } from "@m-ai-a/protocol";
import type { I18n } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { isOne } from "../../words";

type Words = Pick<I18n, "t" | "lang">;

export const rate = (n: number, d: number): number | null => (d ? n / d : null);

/** "3 of 5 conversations with an answer": the noun in the number the total takes ("0 of 1 conversation"); in words when there is none, never "0 of 0". */
export const withAnswerText = ({ t, lang }: Words, f: Formats, resolved: number, engaged: number): string =>
  !engaged ? t("No conversations with an answer yet.") : isOne(lang, engaged) ? t("{0} of 1 conversation with an answer", f.num(resolved)) : t("{0} of {1} conversations with an answer", f.num(resolved), f.num(engaged));

/** "2 of 10 questions without an answer", likewise. */
export const unansweredText = ({ t, lang }: Words, f: Formats, unanswered: number, questions: number): string =>
  !questions ? t("No questions in this period.") : isOne(lang, questions) ? t("{0} of 1 question without an answer", f.num(unanswered)) : t("{0} of {1} questions without an answer", f.num(unanswered), f.num(questions));

type Ratings = Pick<OverviewPeriod, "feedbackUp" | "feedbackDown">;

/** Fewer ratings than these are said as counts: one more or one less would move a percentage by ten points and over. */
export const FEW_RATINGS = 10;
const rated = (p: Ratings): number => p.feedbackUp + p.feedbackDown;

/** The share of helpful ratings; null when there are too few for a share to say anything. */
export const helpful = (p: Ratings): number | null => (rated(p) < FEW_RATINGS ? null : rate(p.feedbackUp, rated(p)));

/** The ratings as a figure, the same on Overview and Insights: a share, "3 of 4" for a few, a dash for none. */
export function helpfulText({ t }: Pick<Words, "t">, f: Formats, p: Ratings): string {
  const share = helpful(p);
  if (share !== null) return f.share(share, 1);
  return rated(p) ? t("{0} of {1}", f.num(p.feedbackUp), f.num(rated(p))) : "—";
}

export interface Delta {
  /** The change itself ("+5 pts", "−20%"); null when there is nothing to compare with. */
  change: string | null;
  /** What it is compared with, or why there is no change to show. */
  text: string;
  /** Better or worse for the organisation; neutral when it did not move or has no direction. */
  tone: "better" | "worse" | "neutral";
  /** Up, down or level; null when there is nothing to compare with. */
  arrow: "up" | "down" | "level" | null;
}

/** Change against the previous period: relative for counts, in points for shares. `better`: 1 up is good, -1 down is good, 0 neither. */
export function delta({ t, lang }: Words, now: number | null, before: number | null, days: number, { points = false, better = 0 } = {}): Delta {
  if (now === null || before === null) return { change: null, text: t("no data for the previous {0} days", days), tone: "neutral", arrow: null };
  let d: number;
  let label: string;
  const sign = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : "±"}${Math.abs(x)}`;
  if (points) {
    d = Math.round((now - before) * 100);
    label = isOne(lang, Math.abs(d)) ? t("{0} pt", sign(d)) : t("{0} pts", sign(d));
  } else if (before === 0) {
    return { change: null, text: now === 0 ? t("same as the previous {0} days", days) : t("none in the previous {0} days", days), tone: "neutral", arrow: null };
  } else {
    d = Math.round(((now - before) / before) * 100);
    label = `${sign(d)}%`;
  }
  const tone = !d || !better ? "neutral" : d * better > 0 ? "better" : "worse";
  return {
    change: label,
    // Said in the words too: the badge's colour alone would not tell a rise that is good from one that is not.
    text: tone === "better" ? t("better than the previous {0} days", days) : tone === "worse" ? t("worse than the previous {0} days", days) : t("vs previous {0} days", days),
    tone,
    arrow: d > 0 ? "up" : d < 0 ? "down" : "level",
  };
}

/** The ratings against the previous period: no better and no worse out of a few of them, now or then. */
export function helpfulDelta(w: Words, now: Ratings, before: Ratings, days: number): Delta {
  const few = [now, before].some((p) => rated(p) > 0 && rated(p) < FEW_RATINGS);
  if (few) return { change: null, text: w.t("too few ratings to compare"), tone: "neutral", arrow: null };
  return delta(w, helpful(now), helpful(before), days, { points: true, better: 1 });
}

/** Why an MCP server does not connect, by the server's code, in the classic console's words (views/mcp.js connectProblem); without a code (an older server), what is known. */
export function mcpProblem(t: Words["t"], code: McpServerErrorCode | null | undefined): string {
  switch (code) {
    case "unreachable":
      return t("The address could not be reached: check it, and that the server there is running.");
    case "timeout":
      return t("The server there did not answer in time.");
    case "http_error":
      return t("The server there answered with an error.");
    case "tls":
      return t("The secure connection failed: the certificate of the server there is not valid.");
    case "blocked_address":
      return t("This address is on a private or local network, which this server may not call. Ask whoever manages the server to allow it.");
    case "bad_response":
      return t("The answer of the server there could not be read.");
    case "secret_unreadable":
      return t("Headers not readable: enter them again.");
    default:
      return t("The server could not be reached, or it did not answer as an MCP server.");
  }
}

/** One line of "Needs attention": how many ("!" for a state nothing counts), what, where it is dealt with, and a detail for one thing. */
export interface AttentionLine {
  kind: string;
  count: number | "!";
  text: string;
  link: { pageId: string; open?: string; query?: Record<string, string | number> } | null;
  /** For a single thing: what the server said (folded as technical) or a line under it. */
  detail?: string | null;
  technical?: string | null;
  /** The widgets (or the channels) not ready: the line opens their readiness lists. */
  readiness?: WidgetReadiness[];
}

/** Whether a list of readiness reports is of channels only (Messaging; their own words). */
export const channelsOnly = (list: readonly WidgetReadiness[]): boolean => list.length > 0 && list.every((r) => r.widgetKind === "channel");

export interface AttentionInput {
  attention: Overview["attention"];
  /** Nobody who manages the organization has signed in with an account of their own, and no first step says it any more. */
  noAccount?: boolean;
  notReady: WidgetReadiness[];
  toApprove: McpServer[];
  /** The health report's alerts: a source they already name is not listed again here. */
  alerts: CapacityAlert[] | null;
  can: (perm: string) => boolean;
  days: number;
  /** The provider's support access: what is done on a page it does not open is said as the customer's own people's. */
  support?: boolean;
}

/** Names in a line: up to three, then how many more. */
function names({ t, lang }: Words, list: readonly string[]): string {
  if (list.length <= 3) return new Intl.ListFormat(lang, { type: "conjunction" }).format(list);
  return t("{0} and {1} more", list.slice(0, 3).join(", "), list.length - 3);
}

/**
 * What needs a person, one line per kind of problem: a kind with several things names them in one line, and a
 * failed source the health report already explains is not listed again (C18).
 */
type Pause = { at: string; by: string | null; mode: string };

export function attentionLines(w: Words & { pauseText: (p: Pause) => string; channelOffText: (p: Pause) => string; day: (iso: string) => string }, f: Formats, input: AttentionInput): AttentionLine[] {
  const { t, lang } = w;
  const { attention: a, noAccount, notReady, toApprove, alerts, can, days, support } = input;
  const theirs = (text: string) => (support ? t("For the customer's own people: {0}", text) : text);
  const reads = can("conversations:read");
  const lines: AttentionLine[] = [];
  const one = (n: number) => isOne(lang, n);

  if (a.waitingHandoffs && reads)
    lines.push({
      kind: "waiting",
      count: a.waitingHandoffs,
      text: one(a.waitingHandoffs) ? t("1 visitor waiting for a person") : t("{0} visitors waiting for a person", f.num(a.waitingHandoffs)),
      link: { pageId: "inbox" },
    });
  // The questions and answers themselves are in Insights only for roles that read conversations: others get the count.
  if (a.knowledgeGaps)
    lines.push({
      kind: "gaps",
      count: a.knowledgeGaps,
      text: reads
        ? one(a.knowledgeGaps)
          ? t("1 question without an answer: write the answer")
          : t("{0} questions without an answer: write the answers", f.num(a.knowledgeGaps))
        : one(a.knowledgeGaps)
          ? t("1 question without an answer")
          : t("{0} questions without an answer", f.num(a.knowledgeGaps)),
      link: reads ? { pageId: "insights", query: { days } } : null,
    });
  if (a.downvoted)
    lines.push({
      kind: "downvoted",
      count: a.downvoted,
      text: reads
        ? one(a.downvoted)
          ? t("1 answer rated not helpful: correct it")
          : t("{0} answers rated not helpful: correct them", f.num(a.downvoted))
        : one(a.downvoted)
          ? t("1 answer rated not helpful")
          : t("{0} answers rated not helpful", f.num(a.downvoted)),
      link: reads ? { pageId: "insights", query: { days } } : null,
    });
  if (a.failedAnswers)
    lines.push({
      kind: "failed",
      count: a.failedAnswers,
      text: one(a.failedAnswers) ? t("1 answer failed with an error") : t("{0} answers failed with an error", f.num(a.failedAnswers)),
      link: reads ? { pageId: "conversations" } : null,
    });

  if (noAccount && can("security:manage"))
    lines.push({
      kind: "account",
      count: "!",
      text: t("Create your account"),
      link: { pageId: "team" },
      detail: t("Sign in with your own e-mail; the admin key stays for emergencies."),
    });
  if (a.nobodyAlerted)
    lines.push({
      kind: "alerts",
      count: "!",
      text: t("With the console closed, nobody gets alerts of new requests"),
      link: { pageId: "team" },
      detail: theirs(t("Those who answer can turn them on from their device; or check the office e-mail in Operator hours.")),
    });

  // A source the health report explains (what it means, what to do) is not listed twice on the page.
  const explained = new Set((alerts ?? []).filter((x) => x.code === "source_sync_failed" && x.target).map((x) => x.target!.id));
  const sources = a.failedSources.filter((s) => !explained.has(s.id));
  if (sources.length)
    lines.push({
      kind: "sources",
      count: sources.length,
      text: t("Knowledge sync failed: {0}", names(w, sources.map((s) => s.name))),
      link: { pageId: "knowledge", open: sources.length === 1 ? sources[0]!.id : undefined },
      technical: sources.length === 1 ? sources[0]!.error : null,
    });
  if (a.failedMcpServers.length)
    lines.push({
      kind: "mcp",
      count: a.failedMcpServers.length,
      text: t("MCP server not reachable: {0}", names(w, a.failedMcpServers.map((s) => s.name))),
      link: { pageId: "mcp" },
      detail: a.failedMcpServers.length === 1 ? theirs(mcpProblem(t, a.failedMcpServers[0]!.code)) : null,
      technical: a.failedMcpServers.length === 1 ? a.failedMcpServers[0]!.error : null,
    });
  // New or changed tools are off until an Owner or Admin approves them as listed now.
  const pending = toApprove.reduce((n, x) => n + (x.pendingTools ?? 0), 0);
  if (pending)
    lines.push({
      kind: "tools",
      count: pending,
      text: one(pending)
        ? t("1 tool to approve on {0}", names(w, toApprove.map((x) => x.title)))
        : t("{0} tools to approve on {1}", f.num(pending), names(w, toApprove.map((x) => x.title))),
      link: toApprove.length === 1 ? { pageId: "mcp", query: { tools: toApprove[0]!.id } } : { pageId: "mcp" },
      detail: one(pending) ? t("The assistant does not use it until an Owner or Admin approves it.") : t("The assistant does not use them until an Owner or Admin approves them."),
    });
  // A model that retires or a key that expires: connect the next one before the day.
  const expiring = a.expiringModels ?? [];
  if (expiring.length) {
    const first = expiring[0]!;
    lines.push({
      kind: "models",
      count: expiring.length,
      text:
        expiring.length === 1
          ? first.availability === "expired"
            ? t("AI model past its end date: {0} ({1})", first.name, w.day(first.availableUntil))
            : t("AI model available until {1}: {0}", first.name, w.day(first.availableUntil))
          : t("AI models near or past their end date: {0}", names(w, expiring.map((m) => m.name))),
      link: { pageId: "models" },
      detail: theirs(t("Connect the next model before that date, then run the quality tests.")),
    });
  }
  // Paused widgets answer nobody until someone resumes them. A channel is paused while it is off: it has a page of its
  // own (Messaging) and its own line; older servers say no kind (a website widget).
  const paused = (a.pausedWidgets ?? []).filter((p) => p.kind !== "channel");
  if (paused.length) {
    const first = paused[0]!;
    lines.push({
      kind: "paused",
      count: paused.length,
      text: paused.length === 1 ? t("Widget paused: {0}", first.name) : t("Widgets paused: {0}", names(w, paused.map((p) => p.name))),
      link: { pageId: "widgets", open: paused.length === 1 ? first.id : undefined },
      detail: paused.length === 1 ? w.pauseText({ at: first.pausedAt, by: first.pausedBy, mode: first.mode }) : null,
    });
  }
  const off = (a.pausedWidgets ?? []).filter((p) => p.kind === "channel");
  if (off.length) {
    const first = off[0]!;
    lines.push({
      kind: "channels-off",
      count: off.length,
      text: off.length === 1 ? t("Channel off: {0}", first.name) : t("Channels off: {0}", names(w, off.map((p) => p.name))),
      link: { pageId: "channels", open: off.length === 1 ? first.id : undefined },
      detail: off.length === 1 ? w.channelOffText({ at: first.pausedAt, by: first.pausedBy, mode: first.mode }) : null,
    });
  }
  // One line for every widget not ready, opening their readiness lists (C18); the channels in a line of their own.
  const sites = notReady.filter((r) => r.widgetKind !== "channel");
  if (sites.length) {
    const items = sites.reduce((n, r) => n + r.open.blocking, 0);
    lines.push({
      kind: "readiness",
      count: sites.length,
      text: one(sites.length)
        ? one(items)
          ? t("1 widget not ready (1 item to complete)")
          : t("1 widget not ready ({0} items to complete)", f.num(items))
        : one(items)
          ? t("{0} widgets not ready (1 item to complete)", f.num(sites.length))
          : t("{0} widgets not ready ({1} items to complete)", f.num(sites.length), f.num(items)),
      link: null,
      readiness: sites,
    });
  }
  const channels = notReady.filter((r) => r.widgetKind === "channel");
  if (channels.length) {
    const items = channels.reduce((n, r) => n + r.open.blocking, 0);
    lines.push({
      kind: "channels-readiness",
      count: channels.length,
      text: one(channels.length)
        ? one(items)
          ? t("1 channel not ready (1 item to complete)")
          : t("1 channel not ready ({0} items to complete)", f.num(items))
        : one(items)
          ? t("{0} channels not ready (1 item to complete)", f.num(channels.length))
          : t("{0} channels not ready ({1} items to complete)", f.num(channels.length), f.num(items)),
      link: null,
      readiness: channels,
    });
  }
  return lines;
}

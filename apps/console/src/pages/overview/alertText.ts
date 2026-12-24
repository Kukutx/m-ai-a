/**
 * The health report's alerts in words (the classic console's views/overview.js, alertText): what happened, what it
 * means, what to do, and the page where it is done. The server sends stable codes and values; only the console words
 * them, in the person's language.
 */
import type { CapacityAlert } from "@m-ai-a/protocol";
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { listWords, partialRead } from "../../knowledge/syncWords";
import { closedToSupport, findPage } from "../../shell/nav";
import { isOne, modelTypeName, sentences } from "../../words";

type Words = Pick<I18n, "t" | "plural" | "lang">;

export interface AlertWords {
  title: string;
  meaning: string;
  /** The server's own words, or the setting whoever manages it looks for: folded under Technical details. */
  technical?: string | null;
  action: string;
  /** The page where it is done (its id, label and the permission to see it); null when it is done outside the console. */
  link: { pageId: string; label: string; perm: string } | null;
}

/**
 * Whether what an alert asks for is the customer's own people's, for the provider's support access: it is done on a page
 * that access does not open, on a widget, which this console only shows, or it is a secret of theirs.
 */
export function theirsToDo(code: CapacityAlert["code"], link: AlertWords["link"]): boolean {
  // Its sentence sends to Settings, without a link.
  const place = link?.pageId ?? (code === "storage_high" ? "settings" : null);
  const page = place ? findPage(place)?.page : null;
  return code === "secret_unreadable" || place === "widgets" || Boolean(page && closedToSupport(page));
}

const CAUSE: Record<string, string> = {
  key: msg("its API key was refused"),
  credit: msg("the account has no credit left"),
  rate_limit: msg("too many requests, or the quota is used up"),
  not_found: msg("the model was not found on the server"),
  timeout: msg("it did not answer in time"),
  server: msg("the provider's server returned errors"),
  other: msg("it could not be reached"),
};

const MODELS = { pageId: "models", label: msg("AI models"), perm: "config:read" };
const WIDGETS = { pageId: "widgets", label: msg("Widgets"), perm: "config:read" };
const KNOWLEDGE = { pageId: "knowledge", label: msg("Knowledge"), perm: "config:read" };
const CONVERSATIONS = { pageId: "conversations", label: msg("Conversations"), perm: "conversations:read" };
const TEAM = { pageId: "team", label: msg("Team and sign-in"), perm: "security:manage" };

/**
 * Stored secrets that cannot be read (saved with another SECRET_KEY), by what holds them: the alert's title with
 * their names, what to do (without its final stop), and the page where it is done.
 */
const UNREADABLE: Record<string, (t: I18n["t"], names: string) => [string, string, AlertWords["link"]]> = {
  model_connection: (t, names) => [t("AI models whose saved key cannot be read (they do not answer): {0}", names), t("Open AI models and enter each key again"), MODELS],
  widget: (t, names) => [
    t("Widgets whose identity secret cannot be read (signed-in users are refused, actions are not called): {0}", names),
    t("Rotate the identity secret of each in Widgets and give the new one to your site"),
    WIDGETS,
  ],
  action: (t, names) => [
    t("Actions whose saved headers cannot be read (their calls fail): {0}", names),
    t("Open Actions and enter the headers of each again"),
    { pageId: "actions", label: msg("Actions"), perm: "config:read" },
  ],
  mcp_server: (t, names) => [
    t("MCP servers whose saved headers cannot be read (their tools fail): {0}", names),
    t("Open MCP servers and enter the headers of each again"),
    { pageId: "mcp", label: msg("MCP servers"), perm: "config:read" },
  ],
  source: (t, names) => [t("Knowledge sources whose saved headers cannot be read (they are not updated): {0}", names), t("Open Knowledge and enter the headers of each again"), KNOWLEDGE],
  webhook: (t, names) => [
    t("Webhooks whose signing secret cannot be read (nothing is delivered): {0}", names),
    t("Rotate the signing secret of each in Webhooks and give the new one to the receiving side"),
    { pageId: "webhooks", label: msg("Webhooks"), perm: "config:read" },
  ],
  sso: (t) => [t("The client secret of single sign-on cannot be read (nobody can sign in with it)"), t("Enter the client secret again in Team and sign-in"), TEAM],
  console_user: (t, names) => [
    t("People whose authenticator app cannot be checked (they sign in with a recovery code): {0}", names),
    t("Reset the two-step verification of each in Team and sign-in"),
    TEAM,
  ],
};

export function alertText(w: Words, f: Formats, a: CapacityAlert, days: number): AlertWords {
  const { t, plural, lang } = w;
  const p = a.params as Record<string, string | number | null>;
  const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const n = (v: unknown) => Number(v ?? 0);
  switch (a.code) {
    case "model_fallbacks":
      return {
        title: t("{0}% of answers needed a backup ({1} of {2})", p.percent, f.num(n(p.count)), f.num(n(p.total))),
        meaning: p.deployment
          ? t(
              "The model \"{0}\" often failed ({1}), so another model or the quotes-only mode answered. The main model may have a problem with its key or its credit.",
              p.deployment,
              t(CAUSE[s(p.cause)] ?? CAUSE.other!),
            )
          : t("The main model often failed, so another model or the quotes-only mode answered. It may have a problem with its key or its credit."),
        action: t("Open AI models and use Test on that model; check the key and the remaining credit with the provider."),
        link: MODELS,
      };
    case "search_keyword_only":
      return {
        title: p.lastAt
          ? isOne(lang, n(p.failures))
            ? t("Search by meaning failed once in the last hour, at {0}", f.clock(s(p.lastAt)))
            : t("Search by meaning failed {0} times in the last hour, the last at {1}", f.num(n(p.failures)), f.clock(s(p.lastAt)))
          : isOne(lang, n(p.failures))
            ? t("Search by meaning failed once in the last hour")
            : t("Search by meaning failed {0} times in the last hour", f.num(n(p.failures))),
        meaning: t("Answers found passages in your knowledge by key words only, so they may be less precise."),
        // The search (embeddings) model is set in the server's configuration, not on a console page: no link.
        action: a.target?.name
          ? t("Ask whoever manages the server to check the search model \"{0}\" in the server's configuration: it may be stopped or unreachable.", a.target.name)
          : t("Ask whoever manages the server to check the search model (embeddings) in the server's configuration: it may be stopped or unreachable."),
        link: null,
      };
    case "vector_index_invalid":
      return {
        title: t("Search by meaning runs without its index"),
        meaning: t("An earlier build of the index failed, so searching your knowledge is slower, more so as it grows."),
        technical: s(p.indexes) || null,
        action: t("Ask whoever manages the server to restart it, which builds the index again; if this comes back, the server's log says why the build failed."),
        link: null,
      };
    case "failed_answers":
      return {
        title: t("{0}% of answers failed ({1} of {2})", p.percent, f.num(n(p.count)), f.num(n(p.total))),
        meaning:
          p.previousPercent === null || p.previousPercent === undefined
            ? t("Visitors got an error message instead of an answer.")
            : t("Visitors got an error message instead of an answer. In the previous {0} days: {1}%.", days, p.previousPercent),
        action: t("Look at the failed answers in Conversations; if the share keeps growing, tell whoever runs the server."),
        link: CONVERSATIONS,
      };
    case "slow_first_token":
      return {
        title: t("Answers are slow to start: the slowest ones wait {0} for the first words", f.duration(n(p.p95Ms))),
        meaning: t("This alert starts above {0}. Visitors may think the chat is stuck.", f.duration(n(p.thresholdMs))),
        action: t("The usual cause is a busy or small model: choose a faster model, or ask whoever runs the server to add capacity."),
        link: MODELS,
      };
    case "ceiling_used_up":
      return {
        title: t("Your organization used up today's token limit"),
        meaning: t("Until {0} the answers of every site are quotes from your knowledge, not written answers.", f.when(s(p.resetsAt))),
        action: t("Your provider sets this limit: ask for a higher one if this happens often."),
        link: null,
      };
    case "ceiling_runs_out_today":
      return {
        title: t("At this pace, your organization reaches today's token limit at about {0}", f.clock(s(p.runsOutAt))),
        meaning: t("{0} of {1} tokens used so far today. From then until {2}, answers are quotes only.", f.num(n(p.used)), f.num(n(p.ceiling)), f.when(s(p.resetsAt))),
        action: t("Your provider sets this limit: ask for a higher one, or let your colleagues know that for the rest of the day answers will be quotes only."),
        link: null,
      };
    case "budget_used_up":
      return {
        title: t("\"{0}\" used up today's token budget", p.widget),
        meaning: t("Until {0} its answers are quotes from your knowledge, not written answers.", f.when(s(p.resetsAt))),
        action: t("If this happens often, raise the widget's daily token budget."),
        link: WIDGETS,
      };
    case "budget_runs_out_today":
      return {
        title: t("At this pace, \"{0}\" runs out of today's token budget at about {1}", p.widget, f.clock(s(p.runsOutAt))),
        meaning: t("{0} of {1} tokens used so far today. From then until {2}, answers are quotes only.", f.num(n(p.used)), f.num(n(p.budget)), f.when(s(p.resetsAt))),
        action: t("Raise the daily budget, or let your colleagues know that for the rest of the day answers will be quotes only."),
        link: WIDGETS,
      };
    case "budget_average_high":
      return {
        title: t("\"{0}\" uses on average {1}% of its daily token budget", p.widget, p.percent),
        meaning: t("Average of the last 7 days: {0} tokens a day out of {1}. On a busier day the budget may run out.", f.num(n(p.average)), f.num(n(p.budget))),
        action: t("Consider raising the daily budget."),
        link: WIDGETS,
      };
    case "budget_trend":
      return {
        title:
          n(p.days) === 1
            ? t("\"{0}\" uses more tokens every day: at this pace the daily budget is reached from tomorrow", p.widget)
            : t("\"{0}\" uses more tokens every day: at this pace the daily budget is reached in about {1} days", p.widget, p.days),
        meaning: t("Average of the last 7 days: {0} tokens a day out of {1}.", f.num(n(p.average)), f.num(n(p.budget))),
        action: t("Plan a higher budget before then, or look at why questions are growing."),
        link: WIDGETS,
      };
    case "storage_high":
      return {
        title: n(p.percent) >= 100 ? t("Attachment storage is full: visitors cannot attach files") : t("Attachment storage is {0}% full", p.percent),
        meaning: t("{0} used out of {1}.", f.bytes(n(p.used)), f.bytes(n(p.cap))),
        action: t("Ask whoever manages the server to raise the storage limit for attachments, or keep conversations for a shorter time in Settings."),
        link: null,
      };
    case "private_alias_missing":
      return {
        title: t("Assistants with the model type \"{0}\" have no model that keeps the data in-house", modelTypeName(t, p.alias)),
        meaning: t("They answer with quotes from your knowledge only, so nothing leaves your network."),
        action: t("Connect a model on your network for this type, or ask whoever manages the server to configure one."),
        link: MODELS,
      };
    case "alias_missing":
      return {
        title: t("No model serves the type \"{0}\": its assistants use the models of the type \"{1}\"", modelTypeName(t, p.alias), modelTypeName(t, "standard")),
        meaning: n(p.count) > 5 ? t("Used by {0} and {1} more.", p.assistants, f.num(n(p.count) - 5)) : t("Used by {0}.", p.assistants),
        action: t("Connect a model for this type, or give these assistants another type. Only the type \"{0}\" keeps the data on your network.", modelTypeName(t, "private")),
        link: MODELS,
      };
    case "private_outside_only":
      return {
        title: t("No model on your network is left to answer the type \"{0}\"", modelTypeName(t, p.alias)),
        meaning: t("Its questions go to the outside services trusted with private data."),
        action: t("Connect a model on your network for this type, or check its order in AI models."),
        link: MODELS,
      };
    case "private_outside_first":
      return {
        title: t("A model outside your network answers the type \"{0}\" first", modelTypeName(t, p.alias)),
        meaning: t("By the saved order, its questions go first to an outside service trusted with private data."),
        action: t("To have a model on your network answer first, move it to the top of the order in AI models."),
        link: MODELS,
      };
    case "model_unreachable":
      return {
        title: t("The model \"{0}\" cannot be called from this server", p.deployment ?? a.target?.name ?? ""),
        meaning: t("This server refuses its address, so it never answers, whatever type it is used for."),
        action:
          p.fix === "address"
            ? t("This server never calls this address (for example a cloud metadata service): give the model another address in AI models.")
            : t("This server does not call addresses on your network: ask whoever manages the server to allow it."),
        technical: p.fix === "address" ? null : "OUTBOUND_ALLOW_PRIVATE_NETWORKS=true",
        link: MODELS,
      };
    case "private_model_dropped":
      return {
        title: t("The model \"{0}\" is not used for the type \"{1}\"", p.deployment ?? a.target?.name ?? "", modelTypeName(t, p.alias)),
        meaning: t("It is outside your network and not marked as trusted with private data, so it never gets the questions of this type."),
        action:
          p.source === "server"
            ? t(
                "It is set in the server's configuration: ask whoever manages the server to take it off this type or, if this provider may receive private data, to mark it as trusted with private data.",
              )
            : t("Take this type off the model or, if this provider may receive private data, mark it as trusted with private data."),
        link: MODELS,
      };
    case "model_order_ignored":
      return {
        title: t("The saved order of the type \"{0}\" is not used", modelTypeName(t, p.alias)),
        meaning: t("It leaves no model that can answer now (one may have lost its key), so the usual order answers."),
        action: t("Open AI models and check the order of this type."),
        link: MODELS,
      };
    case "origin_public_suffix":
      return {
        title: t("\"{0}\" allows {1}, which lets no site in", p.widget, p.entry),
        meaning: t("A * on a shared ending such as .co.uk or .github.io would cover anyone's site, so it is ignored."),
        action: t("Replace it with your own domain, such as https://*.example.co.uk."),
        link: WIDGETS,
      };
    case "secret_unreadable": {
      const names = n(p.count) > 5 ? t("{0} and {1} more", p.names, f.num(n(p.count) - 5)) : s(p.names);
      const [title, action, link] = UNREADABLE[s(p.kind)]?.(t, names) ?? [t("Saved keys or secrets cannot be read: {0}", names), t("Enter them again where they are set"), null];
      return {
        title,
        meaning: t("Saved with another server key, for example in a restored backup."),
        action: t("First ask whoever manages the server: after an upgrade or a restored backup they may make them readable again. If they cannot: {0}.", action),
        technical: "SECRET_KEY, SECRET_KEY_PREVIOUS",
        link,
      };
    }
    case "source_sync_failed":
      return {
        title: t("The knowledge source \"{0}\" could not be updated", p.source),
        // documents: what the source still holds (servers before 1.0.44 leave it out).
        meaning: p.documents === 0 ? t("No page has been read: the assistant has no content from this source.") : t("Answers use the last copy that was read."),
        technical: s(p.error) || null,
        action: t("Open Knowledge and sync it again; if it fails again, check that the site or API is reachable."),
        link: KNOWLEDGE,
      };
    case "source_list_refused":
      return {
        title: t("The knowledge source \"{0}\" lists much less than before", p.source),
        meaning: listWords(w, { listedBy: s(p.listedBy) || null, items: n(p.items), lastComplete: n(p.lastComplete), held: p.measure === "held" }).lists(),
        action: t("Accept the shorter list only if the source really lists less now, for example after pages were taken down on purpose; otherwise there is nothing to do."),
        link: KNOWLEDGE,
      };
    case "source_sync_partial": {
      const r = partialRead(w, s(p.reason), s(p.type), p, Boolean(p.goneRemoved));
      // The pages found gone that the read removed come first, as under the source's status.
      const gone = p.goneRemoved ? partialRead(w, "gone_removed", s(p.type), { count: p.goneRemoved })!.said : "";
      return {
        title: t("The knowledge source \"{0}\" was read only in part", p.source),
        meaning: sentences(lang, gone, r?.said ?? ""),
        action: r?.todo ?? t("Open Knowledge and check the source."),
        link: KNOWLEDGE,
      };
    }
    default:
      void plural;
      return { title: a.code, meaning: "", action: "", link: null };
  }
}

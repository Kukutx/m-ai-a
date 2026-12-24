// ------------------------------------------------------------------ AI models
// Models this tenant connects itself (a cloud API key or its own model server), and which model
// serves each alias. Models from the server's configuration are listed but changed there.
import { LANG, plural, tx } from "../lib/i18n.js";
import { address, api, busy, busySubmit, confirmAction, deleteItem, errorNotice, explainPattern, fmtDuration, guardUnsaved, h, headRow, markField, modal, NOT_SIGN_IN, notice, present, safely, secretInput, showError, technicalDetails, unmarkField, viewerZone, helpLine, typeName, formActions, ask, rowAction } from "../lib/ui.js";
import { titleActions } from "../lib/filters.js";
import { advanced, check, field, follow, note, row, setHint, unit } from "../lib/form.js";
import { clock, toast } from "../lib/saving.js";
import { allowed } from "../lib/auth.js";
import { route } from "../lib/nav.js";
import { fmtDay } from "../lib/readiness.js";
import { offerQualityRuns } from "./evals.js";

/**
 * Models the console knows by name, with the provider's list price per million tokens, to fill in a new connection:
 * one table, so a model is named and priced the same everywhere. A model not listed is named by its id and gets no
 * price. Anthropic's list prices in USD for the standard tier (Claude Haiku 5.5: prompts up to 100,000 tokens; longer
 * prompts cost 0.50 / 2.50), checked on 2026-12-17 at https://platform.claude.com/docs/en/about-claude/pricing.
 * No other provider's prices are listed: none was checked on the provider's own page.
 */
const KNOWN_MODELS = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", input: 4, output: 20, currency: "USD" },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", input: 2, output: 10, currency: "USD" },
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", input: 0.1, output: 0.5, currency: "USD" },
};
/** AWS Bedrock's ids of Claude models: an inference profile (`eu.`, `global.`…) or none, `anthropic.`, then Claude's own id. */
const BEDROCK_MODEL = /^(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\.(.+)$/i;
/**
 * A model's name as people read it: the provider's own when the console knows the model, a Claude model on AWS Bedrock
 * by its name there (without a list price: AWS sets its own), else its id.
 */
const modelTitle = (id) => {
  if (KNOWN_MODELS[id]) return KNOWN_MODELS[id].name;
  const claude = KNOWN_MODELS[BEDROCK_MODEL.exec(id ?? "")?.[1]];
  return claude ? tx("{0} on AWS Bedrock", claude.name) : id;
};

/**
 * Ready-made settings for the usual kinds of model server; the API only knows two protocols. `models`: the ones to
 * offer before the server's own list is loaded; `recommended`: the one chosen for a new connection (Claude Opus 5.5:
 * the server's own default for answers, ANTHROPIC_MODEL, and the provider's advice to start with); `example`: a model
 * name, as the placeholder of a name typed.
 */
const PRESETS = [
  { id: "anthropic", label: "Anthropic (Claude)", provider: "anthropic", baseUrl: "", key: "required", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], recommended: "claude-opus-5-5" },
  // Claude through AWS Bedrock's Messages API with a Bedrock API key (`address: "required"`: without its address the key
  // would go to Anthropic's API). The models are EU inference profiles, which keep the data in the EU from an EU Region;
  // Bedrock lists no models here (`noList`).
  {
    id: "bedrock",
    label: "AWS Bedrock (Claude)",
    provider: "anthropic",
    baseUrl: "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic",
    address: "required",
    noList: true,
    key: "required",
    models: ["eu.anthropic.claude-opus-5-5", "eu.anthropic.claude-sonnet-5-5", "eu.anthropic.claude-haiku-5-5"],
    recommended: "eu.anthropic.claude-opus-5-5",
    example: "eu.anthropic.claude-haiku-5-5",
  },
  { id: "openai", label: "OpenAI", provider: "openai-compatible", baseUrl: "https://api.openai.com/v1", key: "required", example: "gpt-5-mini" },
  { id: "ollama", label: "Ollama", provider: "openai-compatible", baseUrl: "http://localhost:11434/v1", key: "none", local: true, example: "llama3.3" },
  { id: "vllm", label: "vLLM", provider: "openai-compatible", baseUrl: "http://localhost:8000/v1", key: "optional", local: true, example: "Qwen/Qwen3-8B" },
  { id: "other", label: "", provider: "openai-compatible", baseUrl: "", key: "optional", example: "llama3.3" },
];
const presetLabel = (p) => p.label || tx("Another OpenAI-compatible server");
/** Claude's own API: where a Claude connection without an address of its own sends its calls (the server's ANTHROPIC_API_URL). */
const ANTHROPIC_API = "https://api.anthropic.com";
/** AWS Bedrock's own endpoints, as the server tells them (ENDPOINT_FAMILIES). */
const BEDROCK_HOST = /^(?:vpce-[a-z0-9-]+\.)?bedrock-(?:runtime(?:-fips)?|mantle)\.[a-z0-9-]+\.(?:amazonaws\.com|vpce\.amazonaws\.com|api\.aws)$/i;
const onBedrock = (url) => {
  try {
    return BEDROCK_HOST.test(new URL(url).hostname.replace(/\.$/, ""));
  } catch {
    return false;
  }
};
const presetOf = (x) =>
  x.provider === "anthropic"
    ? PRESETS.find((p) => p.id === (x.baseUrl && onBedrock(x.baseUrl) ? "bedrock" : "anthropic"))
    : (PRESETS.find((p) => p.provider === x.provider && p.baseUrl && x.baseUrl?.replace(/\/$/, "") === p.baseUrl) ?? PRESETS.at(-1));
/** Whether a test's answer is about AWS Bedrock: by the kind chosen, the address or the model id. */
const aboutBedrock = (preset, baseUrl, model) => preset?.id === "bedrock" || (preset?.provider === "anthropic" && (onBedrock(baseUrl ?? "") || BEDROCK_MODEL.test((model ?? "").trim())));

/** What the usual aliases are for; the names themselves are fixed (assistants refer to them). */
const ALIAS_INFO = () => ({
  standard: tx("For answers"),
  fast: tx("For small tasks: summaries, suggestions"),
  private: tx("Only models on your network or approved for confidential data"),
});
export const aliasName = (alias) => [ALIAS_INFO()[alias] ? h("span", { text: typeName(alias) }) : h("code", { text: alias }), ALIAS_INFO()[alias] ? h("span", { class: "small muted", text: ` ${ALIAS_INFO()[alias]}` }) : null];

/** Limits of the API (ModelConnectionInput). */
const MAX_PRICE = 1_000_000;
const MIN_CONTEXT = 1024;
const MAX_CONTEXT = 10_000_000;

/** How answers can be marked as AI-generated, by the id the server lists (GET /model-connections/output-markings); other ids show as they are. */
const MARKING_LABELS = () => ({
  upstream: tx("By the model's provider (upstream)"),
  "vllm-gumbel": tx("vLLM watermark (vllm-gumbel)"),
  none: tx("Not marked (none)"),
});
const markingLabel = (id) => (id ? (MARKING_LABELS()[id] ?? id) : tx("Not stated"));

export async function models(main) {
  const [list, aliases, markings] = await Promise.all([
    api("GET", `/model-connections?tz=${encodeURIComponent(viewerZone())}`),
    api("GET", "/models"),
    api("GET", "/model-connections/output-markings").then((r) => r.items),
  ]);
  // Connecting, changing and testing models needs config:write; other roles see the list.
  const write = allowed("config:write");
  const names = aliasNames(aliases);
  // Which model answers each alias first, as shown: after a change, the assistants whose model changed.
  const first = firstModels(aliases);
  main.append(
    h("p", { class: "muted", text: tx("The models that write the answers. If one does not answer, the next one takes over.") }),
    write ? titleActions(main, h("button", { class: "btn primary", type: "button", onclick: () => modelForm(null, names, markings, first, list.map((c) => c.name)), text: tx("Connect a model") })) : "",
    h(
      "div",
      { class: "card" },
      h("h2", { text: tx("Connected here") }),
      list.length
        ? h(
            "table",
            { class: "stacked" },
            headRow(tx("Name"), tx("Model"), tx("Used for"), tx("Status"), ""),
            h(
              "tbody",
              {},
              list.map((x) =>
                h(
                  "tr",
                  { "data-id": x.id },
                  h("td", {}, h("strong", { dir: "auto", text: x.name }), x.name === presetLabel(presetOf(x)) ? null : h("div", { class: "small muted", text: presetLabel(presetOf(x)) })),
                  h("td", { "data-label": tx("Model") }, h("code", { text: x.model }), " ", placeBadge(x), regionResetNote(x), x.baseUrl ? h("div", { class: "small muted mono" }, address(x.baseUrl)) : null),
                  h("td", { "data-label": tx("Used for") }, x.aliases.map((a) => h("span", { class: "badge", title: ALIAS_INFO()[a] ?? "", text: typeName(a) })), " "),
                  h(
                    "td",
                    { class: "small", "data-label": tx("Status") },
                    // A key saved with another server key (SECRET_KEY): the model does not answer, whatever its switch says.
                    x.enabled && x.apiKeyUnreadable
                      ? h("span", { class: "badge bad", text: tx("Key not readable") })
                      : x.enabled && (x.addressRefused || x.loadFailed)
                        ? h("span", { class: "badge bad", text: tx("Needs attention") })
                        : h("span", { class: `badge ${x.enabled ? "ok" : ""}`, text: x.enabled ? tx("On") : tx("Off") }),
                    x.vision ? h("span", { class: "badge", text: tx("sees images") }) : null,
                    x.apiKeyUnreadable
                      ? h("div", { class: "bad", text: x.enabled ? tx("Enter it again with Edit.") : tx("Key not readable: enter it again.") })
                      : h("div", { class: "muted", text: x.hasApiKey ? tx("API key …{0}", x.apiKeyHint ?? "••••") : tx("No API key") }),
                    // Saved before AWS Bedrock's address rules (its key elsewhere, or over http): it answers no calls.
                    x.addressRefused ? h("div", { class: "bad", text: tx("Not used: an AWS Bedrock key goes only to AWS Bedrock's own address, over https. Correct the address or the key with Edit.") }) : null,
                    x.loadFailed ? h("div", { class: "bad", text: tx("Not used: the server cannot load it. Check its details with Edit, or disconnect it and connect it again.") }) : null,
                    x.inputPricePerMillion != null || x.outputPricePerMillion != null
                      ? h("div", { class: "muted", text: tx("Price per million tokens: {0} in, {1} out", price(x.inputPricePerMillion), price(x.outputPricePerMillion)) })
                      : null,
                    endDate(x),
                    h("div", { class: "muted", text: tx("AI marking: {0}", markingLabel(x.outputMarking)) }),
                  ),
                  h(
                    "td",
                    { class: "row keep-line" },
                    write ? rowAction("play", tx("Test"), { onclick: () => testDialog(x) }) : null,
                    write ? rowAction("edit", tx("Edit"), { onclick: () => modelForm(x, names, markings, first, list.map((c) => c.name)) }) : null,
                    write
                      ? rowAction("unlink", tx("Disconnect"), {
                          danger: true,
                          onclick: safely(async () => {
                            if (!(await confirmAction(ask(tx("Disconnect \"{0}\"? Assistants that use it switch to the next model in the list."), x.name), tx("Disconnect")))) return;
                            await deleteItem(`/model-connections/${x.id}`);
                            route();
                            offerRunsAfter(first).catch(showError);
                          }),
                        })
                      : null,
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: tx("No models connected here. The ones below come from the server.") }),
    ),
    h(
      "div",
      { class: "card" },
      h("h2", { text: tx("Model order") }),
      helpLine(
        tx("The order in which models are tried."),
        tx("Use the arrows to change the order. Quotes only answers with passages from your knowledge, without a model, and always comes last."),
      ),
      h("table", { class: "stacked" }, headRow(tx("Type"), tx("Order")), h("tbody", {}, aliases.map((m) => h("tr", {}, h("td", {}, aliasName(m.alias)), aliasChain(m, write, list, first))))),
    ),
  );
}

/** Where a model sends the data, from the API's `location` and `trustedPrivate`. */
const LOCATION = () => ({
  external: { text: tx("external service"), title: tx("The questions and the passages from your knowledge go to this outside service.") },
  trusted: {
    text: tx("external service, approved for confidential data"),
    title: tx("An outside service approved for confidential data: it may answer for Private."),
  },
  network: { text: tx("on your network"), title: tx("Its address is on your own network: what this model receives stays there, unless that server passes it on.") },
});
/** Where a model processes the data, from the API's `region` (1.0.45): the admin's setting or the default for its address. */
const REGION = () => ({
  eu: { text: tx("EU"), title: tx("Processes the data in the European Union."), option: tx("In the EU") },
  non_eu: { text: tx("outside the EU"), title: tx("Processes the data outside the European Union, or may do so."), option: tx("Outside the EU") },
  unknown: { text: tx("region not known"), title: tx("Its address does not say where it processes the data."), option: tx("Not known") },
});
/** Connections whose region set by hand the server set back to automatic in the last save (a new address or model). */
const regionReset = new Set();
/** Says so once, next to the region, in the list shown after that save. */
const regionResetNote = (x) => (regionReset.delete(x.id) ? h("div", { class: "small muted cell-note", text: tx("Region back to Automatic: the address or model changed.") }) : null);
const placeBadge = (d) => {
  const at = LOCATION()[d.trustedPrivate && d.location === "external" ? "trusted" : d.location];
  const region = REGION()[d.region];
  // One node for both badges, so callers that nest it in a list of children need not flatten it.
  const both = document.createDocumentFragment();
  both.append(
    ...present(
      at ? h("span", { class: "badge", title: at.title, text: at.text }) : null,
      region ? h("span", { class: "badge", title: d.regionAuto === false ? `${region.title} ${tx("Set by an administrator.")}` : region.title, text: region.text }) : null,
    ),
  );
  return both;
};

/** The search models one alias uses: where they send the text, and whether this alias leaves them out. */
function searchModels(s) {
  if (!s || (!s.embeddings && !s.reranker)) return null;
  const item = (m, kind) =>
    m
      ? h(
          "li",
          {},
          h("span", { text: kind }),
          " ",
          h("code", { text: m.model }),
          " ",
          placeBadge(m),
          m.used ? null : h("span", { class: "badge warn", title: tx("Private uses only models on your network or approved for confidential data, so search goes without this one."), text: tx("not used for this type") }),
        )
      : null;
  return h("div", { class: "small" }, h("span", { class: "muted", text: tx("Search models") }), h("ul", { class: "chain" }, ...present(item(s.embeddings, tx("Search by meaning")), item(s.reranker, tx("Reranking")))));
}

/**
 * The models of one alias in the order they are tried. With config:write, arrows move a model and a
 * box leaves a model of the server's configuration out of the alias; each change is saved at once.
 * `connections` (those connected here) adds the ones left out because their key cannot be read; `first`: the
 * page's firstModels, to offer the quality tests again when another model answers first.
 */
function aliasChain(m, write, connections, first) {
  const cell = h("td", { "data-label": tx("Order") });
  const show = (info, focus) => {
    const used = info.deployments.filter((d) => d.provider !== "builtin");
    const last = info.deployments.filter((d) => d.provider === "builtin");
    const unused = info.unused ?? [];
    // Connected here with a key saved with another server key (SECRET_KEY): marked where listed (until the
    // server's next sync), otherwise listed apart, as they do not answer.
    const unreadable = connections.filter((x) => x.enabled && x.apiKeyUnreadable);
    const listed = new Set([...info.deployments, ...unused, ...(info.dropped ?? [])].map((d) => d.id));
    const keyless = unreadable.filter((x) => x.aliases.includes(info.alias) && !listed.has(x.id));
    const ids = used.map((d) => d.id);
    // The list is shown again from the server, also when saving failed (the error is shown too).
    const save = async (order, left, again) => {
      try {
        await api("PUT", `/model-orders/${encodeURIComponent(info.alias)}`, { order, unused: left });
      } finally {
        await reload(again).catch(() => {});
      }
      offerRunsAfter(first).catch(showError);
    };
    const reload = async (again) => {
      const next = (await api("GET", "/models")).find((x) => x.alias === info.alias);
      if (next) show(next, again);
    };
    const swap = (i, j) => ids.map((id, k) => (k === i ? ids[j] : k === j ? ids[i] : id));
    const name = (d) => (d.provider === "builtin" ? tx("Quotes only") : d.model);
    // Models this server may not call (an address on your network while that is not allowed).
    const refused = (info.problems ?? []).filter((p) => p.code === "model_unreachable");
    const cut = new Set(refused.map((p) => p.deployment));
    const label = (d) => [
      h("span", { class: d.available && !cut.has(d.id) ? "" : "muted", text: name(d) }),
      " ",
      h("span", { class: "badge", text: d.connected ? tx("connected here") : tx("server configuration") }),
      d.provider !== "builtin" ? placeBadge(d) : null,
      d.available ? null : h("span", { class: "badge warn", text: tx("not configured") }),
      cut.has(d.id) ? h("span", { class: "badge warn", text: tx("cannot be called") }) : null,
      unreadable.some((x) => x.id === d.id) ? h("span", { class: "badge warn", text: tx("key not readable") }) : null,
    ];
    // The last model that can answer now (with its key, at an address this server may call) cannot be left out.
    const answering = used.filter((d) => d.available && !cut.has(d.id));
    const useBox = (d, on) => {
      const alone = on && answering.length === 1 && answering[0] === d;
      return h(
        "label",
        { class: "check small", style: "display:inline-flex", title: alone ? tx("At least one model must answer for this type.") : null },
        h("input", {
          type: "checkbox",
          checked: on,
          disabled: alone,
          "aria-label": tx("Use {0} for this type", name(d)),
          "data-focus": `${d.id}:use`,
          onchange: safely(() =>
            on ? save(ids.filter((id) => id !== d.id), [...unused.map((u) => u.id), d.id], `${d.id}:use`) : save(ids, unused.map((u) => u.id).filter((id) => id !== d.id), `${d.id}:use`),
          ),
        }),
        tx("Use for this type"),
      );
    };
    const arrow = (d, i, to, text, hint) =>
      h("button", {
        class: "btn ghost",
        type: "button",
        text,
        title: hint,
        "aria-label": hint,
        disabled: to < 0 || to >= ids.length,
        "data-focus": `${d.id}:${text}`,
        onclick: safely(() => save(swap(i, to), unused.map((u) => u.id), `${d.id}:${text}`)),
      });
    // Each row: the model on the left, its controls in a column on the right, so they line up whatever the name's length.
    const row = (d, tools) => h("div", { class: "chain-row" }, h("span", { class: "chain-name" }, label(d)), write && tools ? h("span", { class: "chain-tools" }, tools) : null);
    // The arrows keep their place (empty when the model cannot move), so the boxes before them line up too.
    const moves = (d, i) =>
      h("span", { class: "chain-move" }, i !== null && used.length > 1 ? [arrow(d, i, i - 1, "↑", tx("Move {0} up", name(d))), arrow(d, i, i + 1, "↓", tx("Move {0} down", name(d)))] : null);
    cell.replaceChildren(
      ...present(
        h(
          "ol",
          { class: "chain" },
          used.map((d, i) =>
            h("li", {}, row(d, [d.connected ? null : useBox(d, true), moves(d, i)])),
          ),
          last.map((d) => h("li", {}, label(d))),
        ),
        unused.length
          ? h("div", { class: "small" }, h("span", { class: "muted", text: tx("Not used for this type") }), h("ul", { class: "chain" }, unused.map((d) => h("li", {}, row(d, [useBox(d, false), moves(d, null)])))))
          : null,
        info.dropped?.length
          ? h("div", { class: "small" }, h("span", { class: "muted", text: tx("Not used: outside your network and not approved for confidential data") }), h("ul", { class: "chain" }, info.dropped.map((d) => h("li", {}, label(d)))))
          : null,
        keyless.length
          ? h(
              "div",
              { class: "small" },
              h("span", { class: "muted", text: tx("Not used until its key is entered again") }),
              h(
                "ul",
                { class: "chain" },
                keyless.map((x) =>
                  h("li", {}, h("span", { class: "muted", text: x.model }), " ", h("span", { class: "badge", text: tx("connected here") }), placeBadge(x), h("span", { class: "badge warn", text: tx("key not readable") })),
                ),
              ),
            )
          : null,
        info.problems?.some((p) => p.code === "model_order_ignored")
          ? h("p", { class: "small notice", role: "status", text: tx("The saved order leaves no model that can answer now, so the usual order is used.") })
          : null,
        info.problems?.some((p) => p.code === "private_outside_only")
          ? h("p", { class: "small notice", role: "status", text: tx("No model on your network is left for this type: its data goes to the outside services approved for confidential data.") })
          : null,
        refused.some((p) => p.fix !== "address")
          ? h("div", { class: "small notice", role: "status" }, tx("This server does not call addresses on your network: ask whoever manages the server to allow it. Until then the models marked \"cannot be called\" never answer."), technicalDetails("OUTBOUND_ALLOW_PRIVATE_NETWORKS=true"))
          : null,
        refused.some((p) => p.fix === "address")
          ? h("p", { class: "small notice", role: "status", text: tx("This server never calls the address of a model marked \"cannot be called\" (for example a cloud metadata service): give it another address.") })
          : null,
        info.problems?.some((p) => p.code === "private_outside_first")
          ? h("p", { class: "small notice", role: "status", text: tx("By the saved order an outside service approved for confidential data answers this type first. To have a model on your network answer first, move it to the top.") })
          : null,
        searchModels(info.search),
        write && info.ordered
          ? h("button", {
              class: "btn ghost",
              type: "button",
              text: tx("Back to the usual order"),
              "data-focus": "reset",
              onclick: safely(async () => {
                await api("DELETE", `/model-orders/${encodeURIComponent(info.alias)}`);
                await reload("reset");
                offerRunsAfter(first).catch(showError);
              }),
            })
          : null,
      ),
    );
    if (!focus) return;
    // Keep the keyboard where it was; a disabled arrow (top or bottom) hands over to the other one.
    const target = [...cell.querySelectorAll("[data-focus]")].find((el) => el.dataset.focus === focus);
    const usable = target && !target.disabled ? target : target?.parentElement?.querySelector("button:not(:disabled)");
    (usable ?? cell.querySelector("button:not(:disabled), input:not(:disabled)"))?.focus();
  };
  show(m);
  return cell;
}

const price = (v) => (v == null ? "—" : Number(v).toLocaleString(LANG, { maximumFractionDigits: 6 }));

/** Alias names to offer: the usual three, then any other alias already in use. */
function aliasNames(aliases) {
  return [...new Set(["standard", "fast", "private", ...aliases.map((m) => m.alias)])];
}

/**
 * What to fix on AWS Bedrock, by the API's code; null where the usual words fit. A refusal and a model not found are
 * AWS's words only when AWS answered (`status`): a key missing is found before any call.
 */
function bedrockProblem(code, status) {
  const bedrock = PRESETS.find((p) => p.id === "bedrock");
  switch (code) {
    case "auth_failed":
      return status == null ? null : tx("AWS refused the call: check that the Bedrock API key is right and not expired, that its permissions allow this model, and that the model is enabled for the AWS account.");
    case "model_not_found":
      return status == null ? null : tx("AWS did not find this model in that Region: check the inference profile id (for example {0}) and the Region in the address.", bedrock.example);
    case "unreachable":
      return tx("AWS Bedrock could not be reached at this address: Claude answers at Bedrock's address in your AWS Region, ending in /anthropic, for example {0}.", bedrock.baseUrl);
    case "bad_response":
      return tx("AWS answered, but not with Claude's API: check that the address ends in /anthropic.");
    default:
      return null;
  }
}

/** Why a model test failed, by the API's code (auth_failed, no_credit…); null for an unknown code. `bedrock`: the model is on AWS Bedrock. */
function modelProblem(code, status, bedrock = false) {
  const aws = bedrock ? bedrockProblem(code, status) : null;
  if (aws) return aws;
  switch (code) {
    case "auth_failed":
      // Without an answer of the server, no key was sent.
      return status == null ? tx("The API key is missing: enter it.") : tx("The API key was refused: check that it is right and still active.");
    case "no_credit":
      return tx("The account has no credit left: top it up with the provider.");
    case "model_not_found":
      return tx("This model was not found on that server: check its name, or pick it from the Model list.");
    case "rate_limited":
      return tx("Too many requests, or the quota is used up. Try again later.");
    case "unreachable":
      return tx("The server could not be reached: check the address, and that this server can reach it.");
    case "timeout":
      return tx("The model did not answer in time.");
    case "bad_response":
      return tx("The server answered, but not like a model server: check the address (it usually ends in /v1).");
    case "upstream_error":
      return status ? tx("The provider's server returned an error ({0}). Try again later.", status) : tx("The provider's server returned an error. Try again later.");
    case "secret_unreadable":
      return tx("Key not readable: enter it again.");
    case "too_large":
      return tx("The server's answer is larger than this server accepts: check the address, or ask whoever manages the server to raise the limit.");
    default:
      return null;
  }
}

function testResult(r, bedrock = false) {
  if (r.ok) return h("div", { class: "notice", role: "status" }, h("span", { class: "badge ok", text: tx("Works") }), " ", tx("Replied in {0}: {1}", fmtDuration(r.durationMs), r.reply || "…"));
  const why = modelProblem(r.code, r.status, bedrock) ?? tx("The model did not answer.");
  return h("div", { class: "notice error", role: "alert" }, tx("It did not work: {0}", why), technicalDetails(r.error));
}

/** A failed request about a model (listing its models), with the API's code in words when it gives one. `bedrock`: the model is on AWS Bedrock. */
function requestProblem(err, form, bedrock = false) {
  const d = err.details && !Array.isArray(err.details) ? err.details : null;
  // The API's stable code is details.reason (older servers: code).
  const why = modelProblem(d?.reason ?? d?.code, d?.status, bedrock);
  return why ? h("div", { class: "notice error", role: "alert" }, why, technicalDetails(err.message)) : errorNotice(err, form);
}

/** The "available until" date: plain while far, a warning when near, an error once passed. */
function endDate(x) {
  if (!x.availableUntil) return null;
  if (x.availability === "expired") return h("div", { class: "bad", text: tx("Was available until {0}: connect another model.", fmtDay(x.availableUntil)) });
  if (x.availability === "expiring") return h("div", {}, h("span", { class: "badge warn", text: tx("ending soon") }), " ", tx("Available until {0}", fmtDay(x.availableUntil)));
  return h("div", { class: "muted", text: tx("Available until {0}", fmtDay(x.availableUntil)) });
}

/** The model that answers each alias first (GET /models `firstModelKey`), by alias. */
const firstModels = (aliases) => new Map(aliases.map((m) => [m.alias, m.firstModelKey ?? null]));

/**
 * After a change of models (a connection added, changed, turned off or disconnected, an order saved or reset):
 * when another model now answers an alias first, the quality tests of the assistants on that alias, to run again.
 * `before` is the page's firstModels, brought up to date here. Nothing runs without a click.
 */
async function offerRunsAfter(before) {
  const [now, assistants] = await Promise.all([api("GET", "/models").then(firstModels), api("GET", "/assistants")]);
  // As the server serves them: an alias nobody defines answers with standard, except private (quotes only).
  const firstOf = (map, alias) => (map.has(alias) ? map.get(alias) : alias === "private" ? null : (map.get("standard") ?? null));
  const served = assistants.filter((a) => firstOf(before, a.modelAlias) !== firstOf(now, a.modelAlias)).map((a) => a.id);
  before.clear();
  for (const [alias, key] of now) before.set(alias, key);
  if (served.length) await offerQualityRuns(served, tx("The model that answers these assistants changed, so their answers may change too. Run their quality tests to compare with the last results."));
}

/** The "Other…" choice of the model list: the model's name is typed instead. */
const OTHER = "";

function modelForm(x, names, markings, first, taken = []) {
  let preset = x ? presetOf(x) : PRESETS[0];
  // Names of the other connections: a filled-in name that is taken gets a number, so saving does not fail on it.
  const others = new Set(taken.filter((n) => n !== x?.name));
  const unique = (name) => {
    if (!name || !others.has(name)) return name;
    let n = 2;
    while (others.has(`${name} (${n})`)) n++;
    return `${name} (${n})`;
  };
  const f = {
    preset: h("select", { name: "provider" }, PRESETS.map((p) => h("option", { value: p.id, text: presetLabel(p), selected: p === preset }))),
    // The models the console knows for this provider, or the server's list once loaded; "Other…" types one.
    pick: h("select", {}),
    model: h("input", { ...NOT_SIGN_IN, name: "model", value: "", maxlength: 200, spellcheck: "false", autocapitalize: "off" }),
    name: h("input", { ...NOT_SIGN_IN, name: "name", value: x?.name ?? "", required: true, maxlength: 100 }),
    baseUrl: h("input", { ...NOT_SIGN_IN, name: "baseUrl", value: x?.baseUrl ?? "", type: "url", maxlength: 2048, placeholder: tx("e.g. {0}", "https://…/v1") }),
    apiKey: secretInput({ name: "apiKey", maxlength: 4096, value: "" }),
    // Takes out the key saved for this server on purpose, where the server may go without one (a form's «Clear» box).
    removeKey: h("input", { type: "checkbox", name: "removeKey" }),
    vision: h("input", { type: "checkbox", checked: x?.vision ?? false }),
    contextTokens: h("input", { name: "contextTokens", type: "number", min: MIN_CONTEXT, max: MAX_CONTEXT, step: 1, value: x?.contextTokens ?? "" }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
    trusted: h("input", { type: "checkbox", checked: x?.trustedPrivate ?? false }),
    inPrice: h("input", { name: "inputPricePerMillion", type: "number", min: 0, max: MAX_PRICE, step: "any", inputmode: "decimal", value: x?.inputPricePerMillion ?? "" }),
    outPrice: h("input", { name: "outputPricePerMillion", type: "number", min: 0, max: MAX_PRICE, step: "any", inputmode: "decimal", value: x?.outputPricePerMillion ?? "" }),
    availableUntil: h("input", { name: "availableUntil", type: "date", value: x?.availableUntil ?? "" }),
    // Automatic: the server's default for the address (asked below); or a value an admin knows from the provider.
    region: h("select", { name: "region" }, h("option", { value: "", text: tx("Automatic") }), ["eu", "non_eu", "unknown"].map((r) => h("option", { value: r, text: REGION()[r].option, selected: x?.regionAuto === false && x.region === r }))),
    // The server's list (OUTPUT_MARKINGS in the protocol), and the saved value should this console not know it.
    outputMarking: h(
      "select",
      { name: "outputMarking" },
      h("option", { value: "", text: markingLabel(null) }),
      [...new Set([...markings.map((m) => m.id), ...(x?.outputMarking ? [x.outputMarking] : [])])].map((id) => h("option", { value: id, text: markingLabel(id), selected: id === x?.outputMarking })),
    ),
  };

  // ---- the model: a list to pick from when one is known, else its name typed
  let choices = [...(preset.models ?? [])];
  const typed = () => !choices.length || f.pick.value === OTHER;
  const modelValue = () => (typed() ? f.model.value.trim() : f.pick.value);
  const modelField = field(tx("Model"), f.pick);
  modelField.insertBefore(f.model, f.pick.nextSibling);
  const modelName = modelField.querySelector(".fm-label > span");
  f.model.id = `${modelName.id}-typed`;
  f.model.dataset.label = tx("Model");
  /** Shows the list, the typed name or both ("Other…" chosen), and names the field that is the model. */
  const showModel = () => {
    f.pick.hidden = !choices.length;
    f.model.hidden = !typed();
    f.model.required = typed();
    f.model.placeholder = preset.example ? tx("e.g. {0}", preset.example) : "";
    modelField.htmlFor = choices.length ? f.pick.id : f.model.id;
    if (choices.length) {
      f.model.removeAttribute("aria-labelledby");
      f.model.setAttribute("aria-label", tx("Model name"));
    } else {
      f.model.removeAttribute("aria-label");
      f.model.setAttribute("aria-labelledby", modelName.id);
    }
  };
  /** Fills the list with `ids` and chooses `wanted` (else the recommended model, else the first); a name not listed is typed. */
  const offer = (ids, wanted) => {
    choices = [...new Set(ids)];
    f.pick.replaceChildren(
      ...choices.map((id) => h("option", { value: id, text: id === preset.recommended ? tx("{0} (recommended)", modelTitle(id)) : modelTitle(id) })),
      h("option", { value: OTHER, text: tx("Other…") }),
    );
    if (wanted && !choices.includes(wanted)) {
      f.pick.value = OTHER;
      f.model.value = wanted;
    } else {
      f.pick.value = wanted || (choices.includes(preset.recommended) ? preset.recommended : (choices[0] ?? OTHER));
      if (!wanted) f.model.value = "";
    }
    showModel();
  };

  // ---- what follows the model while the person has not changed it: the name and the list price
  const listed = (model) => KNOWN_MODELS[model] ?? null;
  const priceIs = (model, input, output) => !!listed(model) && listed(model).input === input && listed(model).output === output;
  const nameFollows = follow(f.name, !x || x.name === unique(modelTitle(x.model)));
  // A saved connection keeps its prices, unless it has none or they are the list price of its model: then they are
  // filled in from the list, as for a new one, and follow a new model.
  const pricesFollow = !x || (x.inputPricePerMillion == null && x.outputPricePerMillion == null) || priceIs(x.model, x.inputPricePerMillion, x.outputPricePerMillion);
  const inFollows = follow(f.inPrice, pricesFollow);
  const outFollows = follow(f.outPrice, pricesFollow);
  f.inPrice.dataset.label = tx("Price per million input tokens");
  f.outPrice.dataset.label = tx("Price per million output tokens");
  const inBox = unit(f.inPrice, null);
  const outBox = unit(f.outPrice, null);
  // One hint for the pair, read by both.
  const priceHint = h("span", { class: "hint", id: `${modelName.id}-prices` });
  for (const input of [f.inPrice, f.outPrice]) input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), priceHint.id].filter(Boolean).join(" "));
  const prices = h(
    "fieldset",
    { class: "fm-group" },
    h("legend", { text: tx("Price per million tokens (optional)") }),
    row(field(tx("Input"), inBox), field(tx("Output"), outBox)),
    priceHint,
  );
  // The currency is said only with the list price the console fills in (Stripe's amounts show theirs in the field): a
  // price of the person's (a contract's, saved or typed) has a currency the console does not know.
  const showPrice = () => {
    const known = listed(modelValue());
    const list = !!known && f.inPrice.value === String(known.input) && f.outPrice.value === String(known.output);
    inBox.setUnit(list ? known.currency : null);
    outBox.setUnit(list ? known.currency : null);
    priceHint.textContent = list ? tx("The provider's list price: change it if your contract says otherwise.") : tx("Only to estimate costs.");
  };
  f.inPrice.addEventListener("input", showPrice);
  f.outPrice.addEventListener("input", showPrice);
  // A field the person emptied follows the model again once the person changes the model, never when the server's
  // list, answering later by itself, does: it stays empty until then.
  const emptiedByHand = new Set();
  for (const input of [f.name, f.inPrice, f.outPrice])
    input.addEventListener("input", () => (input.value.trim() === "" ? emptiedByHand.add(input) : emptiedByHand.delete(input)));
  /** The name and the list price follow the model: `byList` when the server's list changed it, not the person. */
  const modelChanged = (byList = false) => {
    const model = modelValue();
    const known = listed(model);
    const fill = (follows, input, value) => (byList && emptiedByHand.has(input) ? undefined : follows.set(value));
    fill(nameFollows, f.name, model ? unique(modelTitle(model)) : "");
    // Only the filled-in prices follow: a price typed by the person stays, and a model without a list price gets none.
    if (pricesFollow) {
      fill(inFollows, f.inPrice, known ? String(known.input) : "");
      fill(outFollows, f.outPrice, known ? String(known.output) : "");
    }
    if (!byList) emptiedByHand.clear();
    showPrice();
    placeSoon();
  };

  // ---- where the model is and where it processes the data, by the server's own rule (it also checks on save)
  let place = x?.location ?? "external";
  let autoRegion = x?.regionAuto ? x.region : null;
  let asked = "";
  let placeTimer = 0;
  const outside = () => place !== "network";
  // The automatic region, by the same answer: the first option names it.
  const showRegion = () => {
    f.region.options[0].textContent = autoRegion ? tx("Automatic: {0}", REGION()[autoRegion]?.option ?? autoRegion) : tx("Automatic");
    regionNote.hidden = (f.region.value || autoRegion) !== "non_eu";
  };
  const regionNote = note(
    tx("Processes the data outside the EU. Remember to say so in your privacy notice."),
    tx("Where it processes the data is under Advanced settings: Automatic works it out from the model's address. Choose another value when the provider's contract says otherwise."),
    { plain: true },
  );
  const askPlace = async () => {
    const q = new URLSearchParams({ provider: preset.provider });
    if (shownAddress()) q.set("baseUrl", shownAddress());
    if (modelValue()) q.set("model", modelValue());
    const at = q.toString();
    if (at === asked) return;
    asked = at;
    let next = { location: "external" };
    try {
      next = await api("GET", `/model-connections/location?${at}`);
    } catch {}
    if (asked !== at) return;
    place = next.location;
    autoRegion = next.region ?? null;
    showRegion();
    syncPrivate();
  };
  const placeSoon = () => {
    clearTimeout(placeTimer);
    placeTimer = setTimeout(askPlace, 250);
  };

  // ---- model types; Private only for a model on your network or one approved for confidential data
  const aliasBoxes = [...new Set([...names, ...(x?.aliases ?? [])])].map((n) => h("input", { type: "checkbox", value: n, checked: x ? x.aliases.includes(n) : n === "standard" }));
  // A new alias, for assistants that should use this model only; its rule shows when it is broken.
  const otherAlias = explainPattern(
    h("input", { name: "aliases", pattern: "[a-z][a-z0-9_\\-]{0,31}", maxlength: 32, placeholder: tx("e.g. help-desk"), spellcheck: "false", autocapitalize: "off" }),
    tx("Lowercase letters, digits, - and _, starting with a letter (up to 32)."),
  );
  const privateBox = aliasBoxes.find((b) => b.value === "private");
  // Each type as a tick box, its name on one line and what it is for under it (GitHub's settings lists).
  const typeChecks = aliasBoxes.map((b) => check(b, ALIAS_INFO()[b.value] ? typeName(b.value) : h("code", { text: b.value }), ALIAS_INFO()[b.value] ?? null));
  // Private's line says why it cannot be ticked, in place of what it is for, while it cannot.
  const privateHint = privateBox ? typeChecks[aliasBoxes.indexOf(privateBox)].querySelector(".check-hint") : null;
  const trusted = check(
    f.trusted,
    tx("Approved for confidential data"),
    tx("Lets this outside service answer for Private too."),
    tx("If ticked, this service may also receive the conversations of assistants on Private (questions, attachments, page address) and the passages from their knowledge. The change is recorded in the audit log."),
  );
  const syncPrivate = () => {
    const out = outside();
    trusted.hidden = !out;
    const blocked = out && !f.trusted.checked;
    if (!privateBox) return;
    privateHint.textContent = blocked ? tx("Tick \"Approved for confidential data\" first.") : ALIAS_INFO().private;
    privateHint.classList.toggle("fm-reason", blocked);
    privateBox.disabled = blocked;
    if (blocked) privateBox.checked = false;
  };

  // ---- the key, the address and what depends on the kind of server
  const keyField = field(tx("API key"), f.apiKey);
  const urlHelp = () => tx("Where the server answers the OpenAI-style API, usually ending in /v1. Addresses on a private network (such as 192.168.… or localhost) work only if whoever manages the server has allowed them.");
  // A Claude address is a relay's or a gateway's, which passes the calls on to Anthropic's API: its own paths follow it.
  const relayHelp = () => tx("A relay or gateway that passes the calls on to Anthropic's API: its address without the API version at the end (no /v1). Addresses on a private network (such as 192.168.… or localhost) work only if whoever manages the server has allowed them.");
  // AWS Bedrock's address names the AWS Region that processes the calls: an EU Region with an eu. profile keeps the data in the EU.
  const bedrockHelp = () => tx("AWS Bedrock's address in the AWS Region you call, ending in /anthropic, for example {0}. Use the Region your Bedrock API key was made for.", PRESETS.find((q) => q.id === "bedrock").baseUrl);
  /** The model field's line for a server that lists no models (AWS Bedrock): which ids it takes. */
  const modelLine = () => (preset.noList ? tx("Bedrock lists no models here: pick one, or Other… for another inference profile id. A profile starting with eu. keeps the data in the EU.") : null);
  const urlField = field(tx("Server address"), f.baseUrl, null, urlHelp());
  const ctxField = field(tx("Context window (optional)"), f.contextTokens, tx("In tokens; only for small local models."));
  const vision = check(f.vision, tx("The model can see images"), tx("Visitors may attach screenshots."));
  // ---- where the calls go. A typed key, the approval for confidential data and Private hold for the provider and the
  // server they were given for, as a saved key does on the server: another provider or another server origin needs
  // them given again
  /** scheme://host:port of an address, or null when it is none (yet). */
  const originOf = (url) => {
    try {
      const o = new URL(url).origin;
      return o === "null" ? null : o;
    } catch {
      return null;
    }
  };
  /**
   * Where the calls go, as the dialog decides it (never read back from what the page shows): "own" for Anthropic's own
   * API (Claude without a relay), "address" for the address in its field. The field is shown and on exactly while it
   * is "address" (applyPreset).
   */
  let endpoint = "address";
  /** The server's address, the one place every request and the save read it from: none for Anthropic's own API. */
  const shownAddress = () => (endpoint === "own" ? "" : f.baseUrl.value.trim());
  /**
   * Whether the address the calls go to can be seen: one hidden by other means than the dialog's (a style, a script)
   * is where nothing goes; the test and saving say so, and the model list is not asked for.
   */
  const addressInView = () => endpoint === "own" || (!urlField.hidden && (f.baseUrl.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true));
  // A problem of the address while none is on screen (Claude's own API, as with a Bedrock key or model id): said at the
  // provider, where AWS Bedrock (Claude) is chosen, not on the hidden address field.
  const atShown = (err) => {
    if (endpoint === "own" && Array.isArray(err?.details)) for (const d of err.details) if (d?.path === "baseUrl") d.path = "provider";
    return err;
  };
  const addressHidden = () => notice(tx("The server's address is not on screen, so nothing was sent. Close this window and open it again."), true);
  /** The address the calls go to: the one shown, else Claude's own API; "" for no address yet. */
  const addressNow = () => shownAddress() || (preset.provider === "anthropic" ? ANTHROPIC_API : "");
  // The address and the model each provider had in this dialog: going back to one gives them back (a Claude relay's
  // included).
  const hadFor = new Map();
  const destination = () => ({ preset: preset.id, provider: preset.provider, origin: originOf(addressNow()) });
  /** Whether the calls no longer go to `d` (given before any address, `d` goes nowhere: see bindTo). */
  const movedFrom = (d) => {
    const now = destination();
    return d.preset !== now.preset || d.origin === null || d.origin !== now.origin;
  };
  /** Gives `d`, given before any address, the address the person has just left in its field. */
  const bindTo = (d) => {
    if (d.origin === null && d.preset === preset.id) d.origin = destination().origin;
  };
  // The saved key goes only where it was saved (the server checks it too): elsewhere a new one is needed.
  const savedAt = x ? { provider: x.provider, origin: originOf(x.baseUrl || (x.provider === "anthropic" ? ANTHROPIC_API : "")) } : null;
  const savedKeyHere = () => !!x?.hasApiKey && preset.provider === savedAt.provider && savedAt.origin !== null && destination().origin === savedAt.origin;
  const keyHint = () =>
    savedKeyHere()
      ? removing()
        ? tx("The saved key (…{0}) is removed on saving.", x.apiKeyHint ?? "••••")
        : // A key saved with another server key (SECRET_KEY) counts as missing until it is entered again.
          x.apiKeyUnreadable
          ? h("span", { class: "bad", text: tx("Key not readable: enter it again.") })
          : tx("A key is saved (…{0}). Leave empty to keep it.", x.apiKeyHint ?? "••••")
      : x?.hasApiKey
        ? preset.key === "required"
          ? tx("The saved key stays with the server it was saved for: enter the key for this one.")
          : tx("The saved key stays with the server it was saved for and is removed on saving: enter one if this server asks for one.")
        : preset.key === "required"
          ? tx("Not shown again after saving.")
          : tx("Only if the server asks for one. Stored encrypted.");
  /** The key field as the provider and the saved key make it: shown, needed, its label and its hint. */
  const keyRules = () => {
    const usable = savedKeyHere();
    // A server that needs no key asks for none, unless one saved for it is kept.
    keyField.hidden = preset.key === "none" && !usable;
    // Removing the saved key on purpose: offered for it here, where the server may go without one; hidden, it is not ticked.
    removeBox.hidden = !usable || preset.key === "required";
    f.removeKey.disabled = removeBox.hidden;
    if (removeBox.hidden) f.removeKey.checked = false;
    // While the saved key is to go, no key is typed in its place: unticking gives the field back.
    f.apiKey.disabled = keyField.hidden || removing();
    f.apiKey.required = preset.key === "required" && !usable;
    // Optional where the provider needs none or a key is saved already: its label says so (form pattern rule 5).
    keyField.fmParts.name.textContent = f.apiKey.required ? tx("API key") : tx("API key (optional)");
    setHint(keyField, keyHint());
    // Its hint says when saving removes the saved key; with the field hidden, a line in its place says it.
    if (keyField.hidden && x?.hasApiKey && !usable) keyField.after(keyGone);
    else keyGone.remove();
  };
  const keyGone = note(tx("The saved key stays with the server it was saved for: saving removes it, as this server needs none."));
  const removeBox = check(f.removeKey, tx("Remove the saved key"), tx("On saving. Until then the test and the model list go without it."));
  /** Whether the saved key is to be removed on saving: its box ticked, while it is offered. */
  const removing = () => !removeBox.hidden && f.removeKey.checked;
  // The key typed and where it was typed for. It is sent only there, once that has an address the person has left in
  // its field, only while the field still holds it, and never from a hidden field.
  let keyFor = null;
  const typedKey = () => (keyField.hidden || !keyFor || movedFrom(keyFor) || f.apiKey.value.trim() !== keyFor.key ? "" : keyFor.key);
  /**
   * Whether the field shows a key that cannot be sent: put there without typing (an input event), typed for other
   * details, or before the address was left in its field. Nothing goes with it, and the saved key does not stand in:
   * discovery waits, and the test and saving ask for it again (keyAgain).
   */
  const keyUnbound = () => !keyField.hidden && f.apiKey.value.trim() !== "" && !typedKey();
  // On saving the field is focused; a test leaves the focus where it is (an address still being typed is not left).
  const keyAgain = (focus = true) => {
    markField(f.apiKey, tx("Enter the key again for the server shown above."), keyField.fmParts.hint ?? f.apiKey);
    if (focus) f.apiKey.focus();
  };
  /** Drops the model list asked for, or on its way: its answer is for other details. */
  const forgetList = () => {
    clearTimeout(listTimer);
    listRun++;
  };
  /** Takes out the typed key, with the model list asked for or on its way; says whether there was a key. */
  const dropKey = () => {
    forgetList();
    found.replaceChildren();
    const had = f.apiKey.value !== "";
    f.apiKey.value = "";
    keyFor = null;
    unmarkField(f.apiKey);
    return had;
  };
  /** Said in the key's hint after its rules (keyRules), with what becomes of a saved key. */
  const keyDropped = () =>
    setHint(keyField, h("span", {}, tx("The key typed was removed: the provider or the server changed. Enter it again."), ...(x?.hasApiKey ? [" ", keyHint()] : [])));
  /**
   * The key a saved connection's calls use, for its approval: the saved one, one typed for this server, or none (to be
   * removed). Another key can be another account, with other terms. A new connection's approval is given with it.
   */
  const keyNow = () => (!x ? "" : removing() ? "removed" : typedKey() ? `typed:${typedKey()}` : "saved");
  // A saved connection's approval and Private are for its own provider and server, and its approval for its key.
  let approvedFor = { ...destination(), key: keyNow() };
  // Said under the provider while they are unticked that way (they are under Advanced settings, closed).
  const approvalNote = note(tx("The provider or the server changed: \"Approved for confidential data\" and {0} are no longer ticked. Tick them again under Advanced settings if they apply to this one too.", typeName("private")));
  // Said under the key while the approval is unticked for another key.
  const keyApprovalNote = note(tx("The key changed: \"Approved for confidential data\" is no longer ticked, nor {0} with it. Tick them again under Advanced settings if they apply with this key too.", typeName("private")));
  // Taken back for another key as its field was left by pressing Save (whose click comes after the field's change) or
  // by Enter, so not read yet: that Save waits for a second one.
  let keyApprovalUnread = false;
  // What another key took back, as it was ticked for the key it was given with: given back once that key is back (the
  // field cleared, the removal unticked), as nothing then changes; a tick given meanwhile was for the other key, gone
  // with it. Not on another server: what was given for this one stays there.
  let keyTook = null;
  /** Unticks what was given for other details; says whether anything ticked was taken back. */
  const approvalsFollow = () => {
    bindTo(approvedFor);
    const moved = movedFrom(approvedFor);
    if (!moved && approvedFor.key === keyNow()) return false;
    if (!moved && keyTook?.key === keyNow()) {
      f.trusted.checked = keyTook.trusted;
      syncPrivate();
      if (privateBox) privateBox.checked = keyTook.private;
      approved();
      keyTook = null;
      return false;
    }
    // Another server: the approval and Private. Another key: the approval, and Private where it needs it (syncPrivate).
    const had = moved ? f.trusted.checked || !!privateBox?.checked : outside() && f.trusted.checked;
    if (moved) keyTook = null;
    else if (had && !keyTook) keyTook = { key: approvedFor.key, trusted: true, private: !!privateBox?.checked };
    f.trusted.checked = false;
    if (moved && privateBox) privateBox.checked = false;
    approvedFor = { ...destination(), key: keyNow() };
    syncPrivate();
    if (had) (moved ? regionNote : removeBox).after(moved ? approvalNote : keyApprovalNote);
    return had;
  };
  const approved = () => {
    approvedFor = { ...destination(), key: keyNow() };
    approvalNote.remove();
    keyApprovalNote.remove();
    keyApprovalUnread = false;
  };
  /**
   * After the server's address was changed and left: what was given or found for another server goes, a key typed
   * before any address is now for this one, and the model list is the provider's again until this server's loads.
   */
  const serverChanged = () => {
    forgetList();
    found.replaceChildren();
    if (keyFor) bindTo(keyFor);
    const dropped = !!keyFor && movedFrom(keyFor) && dropKey();
    // A key typed before any address can go now: it is asked for no more.
    if (typedKey()) unmarkField(f.apiKey);
    approvalsFollow();
    keyRules();
    if (dropped) keyDropped();
    // A model picked from the old server's list stays, typed.
    offer(preset.models ?? [], modelValue() || null);
    setHint(modelField, modelLine());
    ruled();
  };
  // Where the calls went when the dialog's lines about the key and the approval were last drawn (serverChanged, a
  // provider picked): saving checks it first (reconcile).
  let ruledFor = "";
  const ruled = () => (ruledFor = JSON.stringify(destination()));
  /** What the dialog says about the key and the approval, to tell whether their rules changed it. */
  const saying = () =>
    JSON.stringify([f.apiKey.value, keyField.hidden, keyField.fmParts.hint?.textContent ?? "", keyGone.isConnected, f.trusted.checked, !!privateBox?.checked, approvalNote.isConnected, keyApprovalNote.isConnected]);
  /**
   * Saving reads the details as they are now: an address changed without its change event (a form filler, Enter in its
   * field) gets its rules first. Whether that changed what the dialog says, which the person then reads before saving again.
   */
  const reconcile = () => {
    if (JSON.stringify(destination()) === ruledFor) return false;
    const before = saying();
    serverChanged();
    return saying() !== before;
  };

  const applyPreset = (fromUser) => {
    const p = preset;
    const claude = p.provider === "anthropic";
    // Another provider processes the data where it does: the region found for the last one, and its note, go until this
    // one's answer (an answer still on its way for the last one is dropped).
    if (fromUser) {
      autoRegion = null;
      asked = "";
      showRegion();
    }
    // The address and the model this provider had in the dialog (a hidden address counts as none), else its usual ones.
    const had = fromUser ? hadFor.get(p.id) : null;
    if (fromUser) f.baseUrl.value = had?.address ?? p.baseUrl;
    // Claude answers at its own API: an address shows only for a Claude connection with one (a relay), which stays its
    // address until the person clears it.
    // A preset whose address is required (AWS Bedrock) always calls its address.
    endpoint = claude && !p.address && !f.baseUrl.value.trim() ? "own" : "address";
    urlField.hidden = endpoint === "own";
    // A field that does not apply is off as well as hidden: kept for when it applies again, and not checked on saving.
    f.baseUrl.disabled = endpoint === "own";
    f.baseUrl.placeholder = p.address ? tx("e.g. {0}", p.baseUrl) : claude ? tx("e.g. {0}", "https://…") : tx("e.g. {0}", "https://…/v1");
    urlField.fmParts.help.replaceChildren(p.address ? bedrockHelp() : claude ? relayHelp() : urlHelp());
    // An OpenAI-style model needs its server's address, and so does Claude on AWS Bedrock (the server refuses either without it).
    f.baseUrl.required = !claude || !!p.address;
    ctxField.hidden = claude;
    f.contextTokens.disabled = claude;
    // Claude models always see images.
    vision.hidden = claude;
    f.vision.disabled = claude;
    // A local server's address is reached from this server, not from the browser: the usual mistake, said where it is typed.
    setHint(
      urlField,
      p.address ? tx("Ends in /anthropic.") : claude ? tx("Empty: Anthropic's own API.") : p.local ? tx("Reachable from this server, not from your browser: in Docker, localhost is the container itself.") : null,
    );
    keyRules();
    const saved = x && presetOf(x) === p ? x.model : null;
    offer(p.models ?? [], fromUser ? had?.model || null : saved);
    setHint(modelField, modelLine());
  };

  // ---- trying the details before saving: the server's model list (by itself, once a key or an address is given) and a test
  // The test's result, and apart from it what loading the model list found wrong (under the key): the list loads by
  // itself, so it never takes the place of a test the person asked for.
  const result = h("div", { "aria-live": "polite" });
  const found = h("div", { "aria-live": "polite" });
  const probe = () => {
    const body = { provider: preset.provider, baseUrl: shownAddress() || null, model: modelValue() || undefined };
    const key = typedKey();
    if (key) body.apiKey = key;
    // The saved key stands in only for an empty field, never for a key shown there (keyUnbound), nor once it is to go.
    else if (savedKeyHere() && !removing() && !f.apiKey.value.trim()) body.connectionId = x.id;
    return body;
  };
  /** What a request was about, but the model: its answer no longer applies once this changes. */
  const target = () => JSON.stringify({ ...probe(), model: undefined });
  let listTimer = 0;
  // The model list asked for last: an answer to an earlier one, or to one taken back with the key, is dropped.
  let listRun = 0;
  const loadModels = async () => {
    const body = probe();
    // AWS Bedrock lists no models here (the server says so with no_model_list): its ids are offered instead.
    if (preset.noList) return;
    if (preset.provider !== "anthropic" && !body.baseUrl) return;
    if (preset.key === "required" && !body.apiKey && !body.connectionId) return;
    // A key that cannot be sent (typed before any address, say), or an address out of view, waits: nothing is asked
    // meanwhile.
    if (keyUnbound() || !addressInView()) return;
    const run = ++listRun;
    const at = target();
    // Dropped when the kind of server, its address or the key changed meanwhile.
    const current = () => run === listRun && target() === at;
    try {
      const r = await api("POST", "/model-connections/models", body);
      if (!current()) return;
      found.replaceChildren();
      if (!r.models.length) return setHint(modelField, tx("The server lists no models: type the model's name."));
      // The model chosen stays; a listed one the console knows keeps its name in the list.
      offer(r.models, modelValue() || null);
      setHint(modelField, plural(r.models.length, tx("{0} model on the server.", r.models.length), tx("{0} models on the server.", r.models.length)));
      modelChanged(true);
    } catch (err) {
      if (current()) found.replaceChildren(requestProblem(atShown(err), form, aboutBedrock(preset, shownAddress(), modelValue())));
    }
  };
  const loadSoon = () => {
    clearTimeout(listTimer);
    listTimer = setTimeout(() => loadModels().catch(showError), 400);
  };
  // The test asked for last: its result goes once the address, the key or the model changes.
  let testRun = 0;
  const forgetTest = () => {
    testRun++;
    result.replaceChildren();
  };
  const testButton = h("button", {
    class: "btn",
    type: "button",
    text: tx("Test the connection"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        // AWS Bedrock's address first: without it nothing is asked (the key would be for Anthropic's API). Then the key and the model.
        if (preset.address && !f.baseUrl.checkValidity()) return f.baseUrl.reportValidity();
        if (f.apiKey.required && !f.apiKey.checkValidity()) return f.apiKey.reportValidity();
        if (!modelValue()) return f.model.reportValidity();
        if (keyUnbound()) return keyAgain(false);
        if (!addressInView()) return result.replaceChildren(addressHidden());
        const run = ++testRun;
        result.replaceChildren(notice(tx("Asking the model for a one-word reply…")));
        const at = JSON.stringify(probe());
        // Shown only while the details are the ones tested (forgetTest).
        const current = () => run === testRun && JSON.stringify(probe()) === at;
        // AWS's own words for what to fix, for the kind chosen or a Bedrock address or model id.
        const aws = aboutBedrock(preset, shownAddress(), modelValue());
        try {
          const r = await api("POST", "/model-connections/test", probe());
          if (current()) result.replaceChildren(testResult(r, aws));
        } catch (err) {
          if (current()) result.replaceChildren(requestProblem(atShown(err), form, aws));
        }
      }),
  });

  f.preset.addEventListener("change", () => {
    hadFor.set(preset.id, { address: shownAddress(), model: modelValue() });
    preset = PRESETS.find((p) => p.id === f.preset.value);
    const dropped = dropKey();
    forgetTest();
    applyPreset(true);
    if (dropped) keyDropped();
    approvalsFollow();
    modelChanged();
    ruled();
  });
  f.pick.addEventListener("change", () => {
    if (f.pick.value === OTHER) f.model.value = "";
    showModel();
    if (f.pick.value === OTHER) f.model.focus();
    forgetTest();
    modelChanged();
  });
  f.model.addEventListener("input", () => {
    forgetTest();
    modelChanged();
  });
  // While the address is typed, nothing goes to it: the list asked for is dropped, and asked again once it is left.
  f.baseUrl.addEventListener("input", () => {
    forgetList();
    forgetTest();
    placeSoon();
  });
  f.baseUrl.addEventListener("change", () => {
    serverChanged();
    loadSoon();
  });
  // The key is for where the calls go when it is typed (or, typed before any address, for the first one given).
  f.apiKey.addEventListener("input", () => {
    keyFor = f.apiKey.value.trim() ? { ...destination(), key: f.apiKey.value.trim() } : null;
    forgetTest();
    setHint(keyField, keyHint());
  });
  // A key pasted is complete: its list loads at once; a key typed, when the field is left.
  f.apiKey.addEventListener("paste", () => setTimeout(loadSoon));
  // The approval follows the key once its field is left. Left for another field (Tab), the line under the key is read
  // before saving; left by pressing Save, or where the focus cannot be told (a browser that does not focus a button it
  // clicks), or by Enter (no focus moves at all), it is not yet.
  let takenOnLeaving = false;
  f.apiKey.addEventListener("change", () => {
    takenOnLeaving = approvalsFollow();
    loadSoon();
  });
  f.apiKey.addEventListener("focusout", (e) => {
    if (takenOnLeaving && (!e.relatedTarget || e.relatedTarget.type === "submit")) keyApprovalUnread = true;
    takenOnLeaving = false;
  });
  // The saved key to go, or kept after all: what was tried or listed with it, or without it, is for other details.
  f.removeKey.addEventListener("change", () => {
    if (f.removeKey.checked) dropKey();
    forgetTest();
    found.replaceChildren();
    keyRules();
    approvalsFollow();
    loadSoon();
  });
  f.trusted.addEventListener("change", syncPrivate);
  f.trusted.addEventListener("change", approved);
  privateBox?.addEventListener("change", approved);
  f.region.addEventListener("change", showRegion);

  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          // The rules first, on the details as they are now; what they changed is read before saving again.
          if (reconcile()) return msg.replaceChildren(notice(tx("The server's address changed: read what that changes above, then save again."), true));
          // A key in the field not tied to the server shown is asked again: it is neither sent elsewhere nor dropped
          // with the saved one.
          if (keyUnbound()) return keyAgain();
          // Another key: the approval given for the saved one, taken back, is read before saving.
          if (approvalsFollow() || keyApprovalUnread || takenOnLeaving) {
            keyApprovalUnread = takenOnLeaving = false;
            return msg.replaceChildren(notice(tx("The key changed: read what that changes above, then save again."), true));
          }
          if (!addressInView()) return msg.replaceChildren(addressHidden());
          if (!otherAlias.reportValidity()) return;
          const chosen = [...new Set([...aliasBoxes.filter((b) => b.checked).map((b) => b.value), ...(otherAlias.value.trim() ? [otherAlias.value.trim()] : [])])];
          if (!chosen.length) {
            more.open = true;
            return msg.replaceChildren(notice(tx("Choose at least one type for this model."), true));
          }
          const body = {
            name: f.name.value.trim(),
            provider: preset.provider,
            baseUrl: shownAddress() || null,
            model: modelValue(),
            aliases: chosen,
            vision: preset.provider === "anthropic" || f.vision.checked,
            contextTokens: preset.provider !== "anthropic" && f.contextTokens.value ? Number(f.contextTokens.value) : null,
            enabled: f.enabled.checked,
            trustedPrivate: outside() && f.trusted.checked,
            inputPricePerMillion: f.inPrice.value === "" ? null : Number(f.inPrice.value),
            outputPricePerMillion: f.outPrice.value === "" ? null : Number(f.outPrice.value),
            availableUntil: f.availableUntil.value || null,
            outputMarking: f.outputMarking.value || null,
            region: f.region.value || null,
          };
          if (typedKey()) body.apiKey = typedKey();
          // A saved key that cannot go to the new server (the field said so): removed, rather than refused on saving.
          else if (x?.hasApiKey && (!savedKeyHere() || removing())) body.apiKey = null;
          // Leaving the key field by pressing Save asks for the model list a moment later: saving wins, nothing is asked.
          forgetList();
          msg.replaceChildren();
          // For what it was opened with: saved only while the model still has its provider and address (a key above
          // all), its key and, to approve, the approval it was read with.
          const asRead = x
            ? { expectedProvider: x.provider, expectedBaseUrl: x.baseUrl, expectedTrustedPrivate: x.trustedPrivate, ...(x.apiKeyVersion !== undefined && { expectedApiKeyVersion: x.apiKeyVersion }) }
            : {};
          try {
            const saved = await api(x ? "PATCH" : "POST", x ? `/model-connections/${x.id}` : "/model-connections", { ...body, ...asRead });
            // The admin's region stayed in the form, but the new address or model set it back to automatic.
            if (x?.regionAuto === false && body.region === x.region && saved?.regionAuto) regionReset.add(x.id);
            dlg.close();
            route();
            toast(x ? tx("Saved at {0}", clock()) : tx("Model connected"));
            offerRunsAfter(first).catch(showError);
          } catch (err) {
            if (err?.code === "conflict" && err.details?.reason === "destination_changed")
              return msg.replaceChildren(notice(tx("Someone changed this model's provider or server address while this window was open, so nothing was saved. Close it and open the model again."), true));
            if (err?.code === "conflict" && ["key_changed", "approval_changed"].includes(err.details?.reason))
              return msg.replaceChildren(notice(tx("Someone changed this model's API key or its approval for confidential data while this window was open, so nothing was saved. Close it and open the model again."), true));
            msg.replaceChildren(errorNotice(atShown(err), form));
          }
        }),
    },
  );
  const more = advanced(
    field(tx("Name"), f.name),
    // The approval first: Private depends on it.
    trusted,
    h("fieldset", { class: "fm-group fm-types" }, h("legend", { text: tx("Used for") }), typeChecks),
    field(tx("Another type (optional)"), otherAlias, tx("For assistants that should use only this model.")),
    field(
      tx("Where it processes the data"),
      f.region,
      null,
      tx("Automatic works it out from the model's address. A model on your network handles data where this server is (Settings → Vendor details). Choose a value when the provider's contract says otherwise."),
    ),
    prices,
    row(
      field(
        tx("AI marking"),
        f.outputMarking,
        null,
        tx("How the provider marks the answers as AI-generated. The AI Act (art. 50(2)) asks for a machine-readable mark on generated answers: the readiness check tells you when it is missing."),
      ),
      field(
        tx("Available until (optional)"),
        f.availableUntil,
        tx("You are warned before that day."),
        tx("The last day the model or its key can be used, when the provider retires the model or the key expires. The Overview and the readiness check warn ahead of it."),
      ),
    ),
    ctxField,
    vision,
    check(f.enabled, tx("Use this model"), tx("When off, the next model in the order answers.")),
  );
  form.append(
    row(field(tx("Provider"), f.preset), modelField),
    regionNote,
    urlField,
    keyField,
    removeBox,
    found,
    h("div", { class: "row" }, testButton),
    result,
    more,
    formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Connect") }), { msg }),
  );

  applyPreset(false);
  ruled();
  if (!x) f.name.value = unique(modelTitle(modelValue()));
  modelChanged();
  // What the form shows now is how it was drawn: the filled-in values are no change of the person's.
  clearTimeout(placeTimer);
  showRegion();
  syncPrivate();
  askPlace();
  guardUnsaved(form);
  const dlg = modal(x ? tx("Edit {0}", x.name) : tx("Connect a model"), form, { wide: true });
  // Closed, saved or not: a model list still to be asked for is for nobody.
  dlg.addEventListener("close", forgetList);
}

async function testDialog(x) {
  const out = h("div", { "aria-live": "polite" }, notice(tx("Asking the model for a one-word reply…")));
  modal(tx("Test {0}", x.name), out);
  const aws = aboutBedrock(presetOf(x), x.baseUrl, x.model);
  try {
    out.replaceChildren(testResult(await api("POST", "/model-connections/test", { provider: x.provider, baseUrl: x.baseUrl, model: x.model, connectionId: x.id }), aws));
  } catch (err) {
    out.replaceChildren(requestProblem(err, undefined, aws));
  }
}

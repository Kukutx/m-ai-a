// ------------------------------------------------------------------ AI models
// Models this tenant connects itself (a cloud API key or its own model server), and which model
// serves each alias. Models from the server's configuration are listed but changed there.
import { LANG, plural, tx } from "../lib/i18n.js";
import { address, api, busy, busySubmit, confirmAction, deleteItem, errorNotice, explainPattern, field, fmtDuration, guardUnsaved, h, headRow, modal, NOT_SIGN_IN, notice, present, safely, secretInput, showError, technicalDetails, viewerZone, helpLine, typeName, formActions, ask } from "../lib/ui.js";
import { allowed } from "../lib/auth.js";
import { route } from "../lib/nav.js";
import { fmtDay } from "../lib/readiness.js";
import { offerQualityRuns } from "./evals.js";

/**
 * Ready-made settings for the usual kinds of model server; the API only knows two protocols. `example`: a model name, for the hint.
 * `url`: a Claude preset with an address of its own (required); `gateway`: an optional address, for a gateway in front of the API;
 * `noList`: the server lists no models to load.
 */
const PRESETS = [
  { id: "anthropic", label: "Anthropic (Claude)", provider: "anthropic", baseUrl: "", gateway: true, key: "required", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], example: "claude-sonnet-5-5" },
  // Claude through AWS Bedrock's Messages API with a Bedrock API key; the model is an inference profile id (eu. keeps it in the EU).
  { id: "bedrock", label: "AWS Bedrock (Claude)", provider: "anthropic", baseUrl: "", url: "https://bedrock-runtime.eu-south-1.amazonaws.com/anthropic", noList: true, key: "required", models: ["eu.anthropic.claude-haiku-5-5"], example: "eu.anthropic.claude-haiku-5-5" },
  { id: "openai", label: "OpenAI", provider: "openai-compatible", baseUrl: "https://api.openai.com/v1", key: "required", example: "gpt-5-mini" },
  { id: "ollama", label: "Ollama", provider: "openai-compatible", baseUrl: "http://localhost:11434/v1", key: "none", local: true, example: "llama3.3" },
  { id: "vllm", label: "vLLM", provider: "openai-compatible", baseUrl: "http://localhost:8000/v1", key: "optional", local: true, example: "Qwen/Qwen3-8B" },
  { id: "other", label: "", provider: "openai-compatible", baseUrl: "", key: "optional", example: "llama3.3" },
];
const presetLabel = (p) => p.label || tx("Another OpenAI-compatible server");
/** AWS Bedrock's own endpoints, as the server tells them (ENDPOINT_FAMILIES). */
const BEDROCK_HOST = /^(?:vpce-[a-z0-9-]+\.)?bedrock-(?:runtime(?:-fips)?|mantle)\.[a-z0-9-]+\.(?:amazonaws\.com|vpce\.amazonaws\.com|api\.aws)$/i;
const onBedrock = (url) => {
  try {
    return BEDROCK_HOST.test(new URL(url).hostname.replace(/\.$/, ""));
  } catch {
    return false;
  }
};
/** AWS Bedrock's ids of Claude models (`eu.anthropic.…`, `anthropic.…`), as the server tells them. */
const BEDROCK_MODEL = /^([a-z]{2,6}(-[a-z]+)?\.)?anthropic\./i;
const BEDROCK_EXAMPLE = PRESETS.find((p) => p.id === "bedrock");
/** Whether a test's answer is about AWS Bedrock: by the kind chosen, the address or the model id. */
const aboutBedrock = (preset, baseUrl, model) => preset?.id === "bedrock" || (preset?.provider === "anthropic" && (onBedrock(baseUrl ?? "") || BEDROCK_MODEL.test((model ?? "").trim())));
const presetOf = (x) =>
  x.provider === "anthropic"
    ? PRESETS.find((p) => p.id === (x.baseUrl && onBedrock(x.baseUrl) ? "bedrock" : "anthropic"))
    : (PRESETS.find((p) => p.provider === x.provider && p.baseUrl && x.baseUrl?.replace(/\/$/, "") === p.baseUrl) ?? PRESETS.at(-1));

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
    write ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", type: "button", onclick: () => modelForm(null, names, markings, first), text: tx("Connect a model") })) : "",
    h(
      "div",
      { class: "card" },
      h("h2", { text: tx("Connected here") }),
      list.length
        ? h(
            "table",
            {},
            headRow(tx("Name"), tx("Model"), tx("Used for"), tx("Status"), ""),
            h(
              "tbody",
              {},
              list.map((x) =>
                h(
                  "tr",
                  {},
                  h("td", {}, h("strong", { dir: "auto", text: x.name }), h("div", { class: "small muted", text: presetLabel(presetOf(x)) })),
                  h("td", {}, h("code", { text: x.model }), " ", placeBadge(x), regionResetNote(x), x.baseUrl ? h("div", { class: "small muted mono" }, address(x.baseUrl)) : null),
                  h("td", {}, x.aliases.map((a) => h("span", { class: "badge", title: ALIAS_INFO()[a] ?? "", text: typeName(a) })), " "),
                  h(
                    "td",
                    { class: "small" },
                    // A key saved with another server key (SECRET_KEY): the model does not answer, whatever its switch says.
                    x.enabled && x.apiKeyUnreadable
                      ? h("span", { class: "badge bad", text: tx("Key not readable") })
                      : h("span", { class: `badge ${x.enabled ? "ok" : ""}`, text: x.enabled ? tx("On") : tx("Off") }),
                    x.vision ? h("span", { class: "badge", text: tx("sees images") }) : null,
                    x.apiKeyUnreadable
                      ? h("div", { class: "bad", text: x.enabled ? tx("Enter it again with Edit.") : tx("Key not readable: enter it again.") })
                      : h("div", { class: "muted", text: x.hasApiKey ? tx("API key …{0}", x.apiKeyHint ?? "••••") : tx("No API key") }),
                    x.inputPricePerMillion != null || x.outputPricePerMillion != null
                      ? h("div", { class: "muted", text: tx("Price per million tokens: {0} in, {1} out", price(x.inputPricePerMillion), price(x.outputPricePerMillion)) })
                      : null,
                    endDate(x),
                    h("div", { class: "muted", text: tx("AI marking: {0}", markingLabel(x.outputMarking)) }),
                  ),
                  h(
                    "td",
                    { class: "row" },
                    write ? h("button", { class: "btn", type: "button", onclick: () => testDialog(x), text: tx("Test") }) : null,
                    write ? h("button", { class: "btn", type: "button", onclick: () => modelForm(x, names, markings, first), text: tx("Edit") }) : null,
                    write
                      ? h("button", {
                          class: "btn danger",
                          type: "button",
                          text: tx("Disconnect"),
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
      h("table", {}, headRow(tx("Type"), tx("Order")), h("tbody", {}, aliases.map((m) => h("tr", {}, h("td", {}, aliasName(m.alias)), aliasChain(m, write, list, first))))),
    ),
  );
}

/** Where a model sends the data, from the API's `location` and `trustedPrivate`. */
const LOCATION = () => ({
  external: { text: tx("external service"), title: tx("The questions and the passages from your knowledge go to this outside service.") },
  trusted: {
    text: tx("external service, approved for confidential data"),
    title: tx("An outside service approved for confidential data by your data protection officer: it may answer for Private."),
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
  const cell = h("td", {});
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
          ? h("p", { class: "small notice", role: "status", text: tx("This server does not call addresses on your network: ask whoever manages the server to set OUTBOUND_ALLOW_PRIVATE_NETWORKS=true. Until then the models marked \"cannot be called\" never answer.") })
          : null,
        refused.some((p) => p.fix === "address")
          ? h("p", { class: "small notice", role: "status", text: tx("This server never calls the address of a model marked \"cannot be called\" (for example a cloud metadata service): give it another address.") })
          : null,
        info.problems?.some((p) => p.code === "private_outside_first")
          ? h("p", { class: "small notice", role: "status", text: tx("By the saved order an outside service approved for confidential data answers this type first. Put a model on your network first, unless your data protection officer wants otherwise.") })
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

/** What to fix on AWS Bedrock, by the API's code; null where the usual words fit. */
function bedrockProblem(code) {
  switch (code) {
    case "auth_failed":
      return tx("AWS refused the call: check that the Bedrock API key is right and not expired, that its permissions allow this model, and that the model is enabled for the AWS account.");
    case "model_not_found":
      return tx("AWS did not find this model in that Region: check the inference profile id (for example {0}) and the Region in the address.", BEDROCK_EXAMPLE.example);
    case "unreachable":
      return tx("AWS Bedrock could not be reached at this address: Claude answers at Bedrock's address in your AWS Region, ending in /anthropic, for example {0}.", BEDROCK_EXAMPLE.url);
    case "bad_response":
      return tx("AWS answered, but not with Claude's API: check that the address ends in /anthropic.");
    default:
      return null;
  }
}

/** Why a model test failed, by the API's code (auth_failed, no_credit…); null for an unknown code. `bedrock`: the model is on AWS Bedrock. */
function modelProblem(code, status, bedrock = false) {
  const aws = bedrock ? bedrockProblem(code) : null;
  if (aws) return aws;
  switch (code) {
    case "auth_failed":
      return tx("The API key was refused: check that it is right and still active.");
    case "no_credit":
      return tx("The account has no credit left: top it up with the provider.");
    case "model_not_found":
      return tx("This model was not found on that server: check its name (Load the server's models lists them).");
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

/** A failed request about a model (listing its models), with the API's code in words when it gives one. */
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

function modelForm(x, names, markings, first) {
  let preset = x ? presetOf(x) : PRESETS[0];
  const f = {
    preset: h("select", { name: "provider" }, PRESETS.map((p) => h("option", { value: p.id, text: presetLabel(p), selected: p === preset }))),
    name: h("input", { ...NOT_SIGN_IN, name: "name", value: x?.name ?? "", required: true, maxlength: 100 }),
    baseUrl: h("input", { ...NOT_SIGN_IN, name: "baseUrl", value: x?.baseUrl ?? "", type: "url", maxlength: 2048, placeholder: "https://…/v1" }),
    apiKey: secretInput({ name: "apiKey", maxlength: 4096, value: "" }),
    model: h("input", { ...NOT_SIGN_IN, name: "model", value: x?.model ?? "", required: true, list: "ga-model-names", maxlength: 200 }),
    vision: h("input", { type: "checkbox", checked: x?.vision ?? false }),
    contextTokens: h("input", { name: "contextTokens", type: "number", min: MIN_CONTEXT, max: MAX_CONTEXT, step: 1, value: x?.contextTokens ?? "" }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
    trusted: h("input", { type: "checkbox", checked: x?.trustedPrivate ?? false }),
    inPrice: h("input", { name: "inputPricePerMillion", type: "number", min: 0, max: MAX_PRICE, step: "any", inputmode: "decimal", value: x?.inputPricePerMillion ?? "" }),
    outPrice: h("input", { name: "outputPricePerMillion", type: "number", min: 0, max: MAX_PRICE, step: "any", inputmode: "decimal", value: x?.outputPricePerMillion ?? "" }),
    availableUntil: h("input", { name: "availableUntil", type: "date", value: x?.availableUntil ?? "" }),
    // The server's list (OUTPUT_MARKINGS in the protocol), and the saved value should this console not know it.
    // Automatic: the server's default for the address (asked below); or a value an admin knows from the provider.
    region: h("select", { name: "region" }, h("option", { value: "", text: tx("Automatic") }), ["eu", "non_eu", "unknown"].map((r) => h("option", { value: r, text: REGION()[r].option, selected: x?.regionAuto === false && x.region === r }))),
    outputMarking: h(
      "select",
      { name: "outputMarking" },
      h("option", { value: "", text: markingLabel(null) }),
      [...new Set([...markings.map((m) => m.id), ...(x?.outputMarking ? [x.outputMarking] : [])])].map((id) => h("option", { value: id, text: markingLabel(id), selected: id === x?.outputMarking })),
    ),
  };
  const options = h("datalist", { id: "ga-model-names" });
  const aliasBoxes = [...new Set([...names, ...(x?.aliases ?? [])])].map((n) => h("input", { type: "checkbox", value: n, checked: x ? x.aliases.includes(n) : n === "standard" }));
  // A new alias, for assistants that should use this model only (for example "support").
  const aliasRule = tx("Lowercase letters, digits, - and _, starting with a letter (up to 32), for example support.");
  const otherAlias = explainPattern(h("input", { name: "aliases", pattern: "[a-z][a-z0-9_\\-]{0,31}", maxlength: 32, placeholder: "support", "aria-describedby": "other-alias-rule" }), aliasRule);
  const keyHint = h("span", { class: "hint" });
  const modelHint = h("span", { class: "hint" });
  f.model.dataset.label = tx("Model");
  const urlHint = h("span");
  const urlField = field(tx("Server address (base URL)"), f.baseUrl, urlHint);
  const bedrock = () => aboutBedrock(preset, f.baseUrl.value.trim(), f.model.value);
  const localNote = h("p", { class: "small muted" });
  const ctxField = field(tx("Context window (tokens)"), f.contextTokens, tx("Only for small local models: long files are cut to fit. Leave empty otherwise (from 1,024 tokens)."));
  // Claude models always see images.
  const visionLabel = h("label", { class: "check" }, f.vision, tx("The model can see images (visitors may attach screenshots)"));
  const result = h("div", { "aria-live": "polite" });
  const msg = h("div");
  // A service outside your network may answer private only when trusted with private data. Where a
  // model is, the server says by its own rule (it also checks on save); the last answer holds meanwhile.
  let place = x?.location ?? "external";
  let asked = "";
  let placeTimer = 0;
  const outside = () => place !== "network";
  // The automatic region, by the same answer: the first option names it.
  const autoRegion = (region) => (f.region.options[0].textContent = region ? tx("Automatic: {0}", REGION()[region]?.option ?? region) : tx("Automatic"));
  autoRegion(x?.regionAuto ? x.region : null);
  const askPlace = async () => {
    const q = new URLSearchParams({ provider: preset.provider });
    if (f.baseUrl.value.trim()) q.set("baseUrl", f.baseUrl.value.trim());
    if (f.model.value.trim()) q.set("model", f.model.value.trim());
    const at = q.toString();
    if (at === asked) return;
    asked = at;
    let next = { location: "external" };
    try {
      next = await api("GET", `/model-connections/location?${at}`);
    } catch {}
    if (asked !== at) return;
    place = next.location;
    autoRegion(next.region);
    syncPrivate();
  };
  const placeSoon = () => {
    clearTimeout(placeTimer);
    placeTimer = setTimeout(askPlace, 250);
  };
  const privateBox = aliasBoxes.find((b) => b.value === "private");
  const privateNote = h("p", { class: "small muted", style: "margin:0;flex-basis:100%", text: tx("Private: a service outside your network answers only when it is approved for confidential data (below).") });
  const trustedLabel = h(
    "div",
    {},
    h("label", { class: "check" }, f.trusted, tx("Approved for confidential data")),
    helpLine(tx("Only with your data protection officer's approval."), tx("For services outside your network: it lets this model answer for Private. The change is recorded in the audit log."), "small muted"),
  );
  const syncPrivate = () => {
    const out = outside();
    trustedLabel.hidden = !out;
    const blocked = out && !f.trusted.checked;
    privateNote.hidden = !blocked;
    if (!privateBox) return;
    privateBox.disabled = blocked;
    if (blocked) privateBox.checked = false;
  };

  const applyPreset = (fromUser) => {
    const p = preset;
    const claude = p.provider === "anthropic";
    // Bedrock's address is required: without it the key would go to Anthropic's API.
    f.baseUrl.required = Boolean(p.url);
    f.baseUrl.placeholder = p.url ?? (p.gateway ? "https://api.anthropic.com" : "https://…/v1");
    urlHint.textContent = p.url
      ? tx("AWS Bedrock's address in the AWS Region you call, ending in /anthropic, for example {0}.", p.url)
      : p.gateway
        ? tx("Leave empty for Anthropic's API. Only for a gateway or proxy in front of it.")
        : tx("Where the server answers the OpenAI-style API, usually ending in /v1.");
    loadButton.hidden = Boolean(p.noList);
    ctxField.hidden = claude;
    visionLabel.hidden = claude;
    localNote.hidden = !p.local;
    if (fromUser) {
      f.baseUrl.value = p.baseUrl;
      if (!f.name.value || PRESETS.some((q) => presetLabel(q) === f.name.value)) f.name.value = presetLabel(p);
    }
    options.replaceChildren(...(p.models ?? []).map((m) => h("option", { value: m })));
    modelHint.textContent = p.url
      ? tx("The inference profile id, for example {0}. A profile starting with eu. keeps the data in the EU.", p.example)
      : tx("The model's name on that server, for example {0}.", p.example);
    // A key saved with another server key (SECRET_KEY) counts as missing until it is entered again.
    keyHint.replaceChildren(
      x?.apiKeyUnreadable
        ? h("span", { class: "bad", text: tx("Key not readable: enter it again.") })
        : x?.hasApiKey
          ? tx("A key is saved (…{0}). Leave empty to keep it.", x.apiKeyHint ?? "••••")
          : p.key === "none"
            ? tx("Not needed for this server.")
            : p.key === "required"
              ? tx("Not shown again after saving.")
              : tx("Only if the server asks for one. Stored encrypted."),
    );
    localNote.textContent = p.local
      ? tx("The address must be reachable from the server, not from your browser. If the server runs in Docker, localhost is the container itself: use the host's address or the service name. Addresses on a private network (such as 192.168.… or localhost) work only if whoever manages the server has allowed them.")
      : "";
  };
  f.preset.addEventListener("change", () => {
    preset = PRESETS.find((p) => p.id === f.preset.value);
    applyPreset(true);
    placeSoon();
  });
  f.baseUrl.addEventListener("input", placeSoon);
  f.model.addEventListener("input", placeSoon);
  f.trusted.addEventListener("change", syncPrivate);
  const probe = () => {
    const body = { provider: preset.provider, baseUrl: f.baseUrl.value.trim() || null, model: f.model.value.trim() || undefined };
    if (f.apiKey.value.trim()) body.apiKey = f.apiKey.value.trim();
    else if (x) body.connectionId = x.id;
    return body;
  };
  /** What a probe was about: its result no longer applies once this changes. */
  const target = () => JSON.stringify(probe());
  const loadButton = h("button", {
    class: "btn",
    type: "button",
    text: tx("Load the server's models"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        const at = target();
        try {
          const r = await api("POST", "/model-connections/models", probe());
          // Dropped when the kind of server or its address changed meanwhile.
          if (target() !== at) return;
          options.replaceChildren(...r.models.map((m) => h("option", { value: m })));
          result.replaceChildren(notice(r.models.length ? plural(r.models.length, tx("{0} model found: pick it in the Model field.", r.models.length), tx("{0} models found: pick one in the Model field.", r.models.length)) : tx("The server lists no models."), !r.models.length));
          if (r.models.length && !f.model.value) f.model.value = r.models[0];
        } catch (err) {
          result.replaceChildren(requestProblem(err, form, bedrock()));
        }
      }),
  });
  const testButton = h("button", {
    class: "btn",
    type: "button",
    text: tx("Test the connection"),
    onclick: (e) =>
      busy(e.currentTarget, async () => {
        if (!f.baseUrl.checkValidity()) return f.baseUrl.reportValidity();
        if (!f.model.value.trim()) return f.model.reportValidity();
        result.replaceChildren(notice(tx("Asking the model for a one-word reply…")));
        const at = target();
        const aws = bedrock();
        try {
          const r = await api("POST", "/model-connections/test", probe());
          result.replaceChildren(target() === at ? testResult(r, aws) : "");
        } catch (err) {
          result.replaceChildren(target() === at ? requestProblem(err, form, aws) : "");
        }
      }),
  });
  if (!x) f.name.value = presetLabel(preset);
  applyPreset(false);
  syncPrivate();
  askPlace();

  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          if (!otherAlias.reportValidity()) return;
          const chosen = [...new Set([...aliasBoxes.filter((b) => b.checked).map((b) => b.value), ...(otherAlias.value.trim() ? [otherAlias.value.trim()] : [])])];
          if (!chosen.length) return msg.replaceChildren(notice(tx("Choose at least one type for this model."), true));
          const body = {
            name: f.name.value.trim(),
            provider: preset.provider,
            baseUrl: f.baseUrl.value.trim() || null,
            model: f.model.value.trim(),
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
          if (f.apiKey.value.trim()) body.apiKey = f.apiKey.value.trim();
          msg.replaceChildren();
          try {
            const saved = await api(x ? "PATCH" : "POST", x ? `/model-connections/${x.id}` : "/model-connections", body);
            // The admin's region stayed in the form, but the new address or model set it back to automatic.
            if (x?.regionAuto === false && body.region === x.region && saved?.regionAuto) regionReset.add(x.id);
            dlg.close();
            route();
            offerRunsAfter(first).catch(showError);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("div", { class: "two" }, field(tx("Kind of server"), f.preset), field(tx("Name"), f.name)),
    urlField,
    localNote,
    h("label", {}, tx("API key"), f.apiKey, keyHint),
    h("div", { class: "two" }, h("label", {}, tx("Model"), f.model, modelHint), ctxField),
    options,
    h("div", { class: "row" }, loadButton, testButton),
    result,
    h(
      "fieldset",
      { class: "aliases" },
      h("legend", { text: tx("Answers for these types") }),
      aliasBoxes.map((b) => h("label", { class: "check" }, b, aliasName(b.value))),
      h("label", { class: "check other-alias" }, tx("Another type"), otherAlias),
      h("p", { id: "other-alias-rule", class: "small muted", style: "margin:0;flex-basis:100%", text: tx("For example support.") }),
      privateNote,
    ),
    trustedLabel,
    field(
      tx("Where it processes the data"),
      f.region,
      tx("Automatic: worked out from the model's address."),
      tx("A model on your network handles data where this server is (Settings → Vendor details). Choose a value when the provider's contract says otherwise."),
    ),
    h(
      "div",
      { class: "two" },
      field(tx("Price per million input tokens"), f.inPrice, tx("To estimate costs.")),
      field(tx("Price per million output tokens"), f.outPrice, tx("To estimate costs.")),
    ),
    h(
      "div",
      { class: "two" },
      field(
        tx("How answers are marked as AI-generated"),
        f.outputMarking,
        null,
        tx("As the provider states it. The AI Act (art. 50(2)) asks for a machine-readable mark on generated answers: the readiness check tells you when it is missing."),
      ),
      field(
        tx("Available until (optional)"),
        f.availableUntil,
        tx("You are warned before that day."),
        tx("The last day the model or its key can be used, when the provider retires the model or the key expires. The Overview and the readiness check warn ahead of it."),
      ),
    ),
    visionLabel,
    h("label", { class: "check" }, f.enabled, tx("Use this model (when off, the next model in the list answers)")),
    msg,
    formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Connect") })),
  );
  guardUnsaved(form);
  const dlg = modal(x ? tx("Edit {0}", x.name) : tx("Connect a model"), form, { wide: true });
}

async function testDialog(x) {
  const out = h("div", { "aria-live": "polite" }, notice(tx("Asking the model for a one-word reply…")));
  modal(tx("Test {0}", x.name), out);
  try {
    out.replaceChildren(testResult(await api("POST", "/model-connections/test", { provider: x.provider, baseUrl: x.baseUrl, model: x.model, connectionId: x.id }), aboutBedrock(presetOf(x), x.baseUrl, x.model)));
  } catch (err) {
    out.replaceChildren(requestProblem(err, undefined, aboutBedrock(presetOf(x), x.baseUrl, x.model)));
  }
}

// ------------------------------------------------------------------ actions
import { allowed } from "../lib/auth.js";
import { tx } from "../lib/i18n.js";
import { address, api, present, busySubmit, confirmAction, deleteItem, errorNotice, explainPattern, guardUnsaved, h, headRow, modal, opener, parseJson, readItem, readOnly, safely, savedMeanwhile, helpLine, formActions, ask, rowAction, unreadText } from "../lib/ui.js";
import { clock, toast } from "../lib/saving.js";
import { msToSeconds, secondsToMs } from "../lib/words.js";
import { advanced, check, field, lead, narrow, row } from "../lib/form.js";
import { route } from "../lib/nav.js";
import { actionTest } from "./playbooks.js";
import { optionalEmpty } from "../lib/optional.js";

/**
 * A field() whose hint is the format its control's pattern asks for (explainPattern says the same when it is broken):
 * while the browser refuses the value for its form, the hint gives way to the error under the field, so the sentence
 * is not shown twice; typing brings it back. Any other refusal keeps it.
 */
export function formatHint(label) {
  const { control, hint } = label.fmParts;
  control.addEventListener("invalid", () => (hint.hidden = control.validity.patternMismatch));
  control.addEventListener("input", () => (hint.hidden = false));
  return label;
}

export async function actions(main) {
  const list = await api("GET", "/actions");
  // Changing and testing actions needs config:write; other roles may look at them.
  const write = allowed("config:write");
  // Edit reads the item as saved now, not as this page read it: a save made meanwhile shows in the form, and after
  // Cancel the advice «close this window and open it again» shows it. Deleted meanwhile, it says so and the list is
  // drawn again.
  const forms = { opening: false };
  const edit = (x) => opener(async (e, signal) => {
    const now = await readItem(`/actions/${x.id}`, tx("The action “{0}” was deleted meanwhile.", x.title));
    if (!signal.aborted) actionForm(now);
  }, forms);
  main.append(
    helpLine(tx("What the assistant can look up or do in another program, for example the status of an application."), tx("Requests are signed (GA-Signature) with the widget's identity secret."), "muted"),
    write ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", type: "button", onclick: () => actionForm(null), text: tx("New action") })) : "",
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            { class: "stacked act-list" },
            headRow(tx("Action"), tx("Request"), tx("Rules"), ""),
            h(
              "tbody",
              {},
              list.map((x) =>
                h(
                  "tr",
                  { "data-id": x.id },
                  h("td", {}, h("strong", { dir: "auto", text: x.title }), h("div", {}, h("code", {}, address(x.name))), h("div", { class: "small muted", dir: "auto", text: x.description })),
                  h("td", { class: "small mono", "data-label": tx("Request") }, address(`${x.method} ${x.url}`)),
                  // On a phone, no «Rules» title over an empty cell. The chips are the cell's own, a gap apart by the styles
                  // (admin.css, two badges in a row): a phone's row then says «disabled» in its head and not again under it.
                  ((rules) => h("td", { "data-label": rules.length ? tx("Rules") : "" }, rules))(
                    present(
                      x.enabled ? null : h("span", { class: "badge", text: tx("disabled") }),
                      x.confirm ? h("span", { class: "badge warn", text: tx("asks first") }) : null,
                      x.requireUser ? h("span", { class: "badge", text: tx("signed-in only") }) : null,
                      x.headersUnreadable ? h("div", { class: "small bad", text: tx("Headers not readable: enter them again.") }) : null,
                      x.schemaUnread ? h("div", { class: "small bad", text: unreadText(x.schemaUnread) }) : null,
                    ),
                  ),
                  h(
                    "td",
                    { class: "row" },
                    rowAction(write ? "edit" : "view", write ? tx("Edit") : tx("View"), { onclick: edit(x) }),
                    write ? rowAction("play", tx("Test"), { onclick: () => actionTest(x) }) : null,
                    write
                      ? rowAction("trash", tx("Delete"), {
                          danger: true,
                          onclick: safely(async () => {
                            if (!(await confirmAction(ask(tx("Delete action \"{0}\"? It is removed from every assistant."), x.title), tx("Delete")))) return;
                            await deleteItem(`/actions/${x.id}`);
                            route();
                          }),
                        })
                      : null,
                  ),
                ),
              ),
            ),
          )
        : optionalEmpty(
            tx("Optional: no action is set up."),
            tx("Without actions the assistant answers from the knowledge base and, where that is on, passes the request to a person."),
            tx("You need the connection details from whoever manages the program."),
          ),
    ),
  );
}

/** What an empty Parameters field saves: no arguments, and the server refuses any the model makes up. */
const NO_ARGUMENTS = { type: "object", properties: {}, additionalProperties: false };
/**
 * Shown as an empty field: a new action, or NO_ARGUMENTS as stored (in any key order). Any other schema shows as it is,
 * so saving never tightens one silently (`{ type: "object", properties: {} }` accepts any argument).
 */
const noArguments = (p) =>
  !p || (Object.keys(p).length === 3 && p.type === "object" && p.additionalProperties === false && typeof p.properties === "object" && p.properties !== null && !Object.keys(p.properties).length);

function actionForm(x) {
  const write = allowed("config:write");
  const f = {
    name: h("input", { name: "name", value: x?.name ?? "", required: true, pattern: "[a-zA-Z][a-zA-Z0-9_\\-]{0,63}", maxlength: 64, placeholder: tx("e.g. {0}", "get_request_status") }),
    title: h("input", { name: "title", value: x?.title ?? "", required: true, maxlength: 100, placeholder: tx("e.g. {0}", tx("Checking your request")) }),
    description: h("textarea", { name: "description", value: x?.description ?? "", rows: 3, required: true, maxlength: 2000 }),
    method: h("select", { name: "method" }, ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => h("option", { value: m, text: m }))),
    url: h("input", { name: "url", value: x?.url ?? "", required: true, maxlength: 2048, placeholder: tx("e.g. {0}", "https://api.example.com/requests/{requestId}") }),
    // A new action starts without arguments: an example typed in as a value would be saved with it (the assistant would
    // then ask every visitor for it). The example is the placeholder.
    parameters: h("textarea", {
      name: "parameters",
      class: "mono",
      rows: 7,
      value: noArguments(x?.parameters) ? "" : JSON.stringify(x.parameters, null, 2),
      placeholder: tx("e.g. {0}", JSON.stringify({ type: "object", properties: { requestId: { type: "string", title: tx("Request number") } }, required: ["requestId"] }, null, 2)),
    }),
    headers: h("textarea", { name: "headers", class: "mono", rows: 3, value: "", placeholder: tx("e.g. {0}", '{ "Authorization": "Bearer …" }') }),
    // Typed in seconds, kept in milliseconds (the API's timeoutMs); the name stays, so the server's refusal lands here.
    timeoutMs: h("input", { name: "timeoutMs", type: "number", required: true, min: 1, max: 30, step: "any", value: msToSeconds(x?.timeoutMs ?? 10000) }),
    // A new action that writes asks first: the box follows the method until touched.
    confirm: h("input", { type: "checkbox", checked: x?.confirm ?? (x?.method ?? "POST") !== "GET" }),
    requireUser: h("input", { type: "checkbox", checked: x?.requireUser ?? false }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
  };
  f.method.value = x?.method ?? "POST";
  // A saved action keeps its own setting, except where a read becomes a write: "do not ask" was said of a read.
  let touched = false;
  f.confirm.addEventListener("change", () => (touched = true));
  f.method.addEventListener("change", () => {
    if (!touched) f.confirm.checked = x && (x.method !== "GET" || f.method.value === "GET") ? x.confirm : f.method.value !== "GET";
  });
  // The format under the name, its example the placeholder. A name that breaks it: the error under the field says the
  // format in the hint's place, not twice (formatHint).
  const nameRule = tx("Letters, digits, _ and -, starting with a letter (up to 64).");
  explainPattern(f.name, nameRule);
  const nameField = formatHint(field(tx("Tool name"), f.name, nameRule));
  const msg = h("div");
  const rev = x ? { revision: x.revision } : null;
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          try {
            const body = {
              name: f.name.value.trim(),
              title: f.title.value.trim(),
              description: f.description.value.trim(),
              method: f.method.value,
              url: f.url.value.trim(),
              // Empty: no arguments.
              parameters: f.parameters.value.trim() ? parseJson(f.parameters.value, f.parameters) : NO_ARGUMENTS,
              timeoutMs: secondsToMs(f.timeoutMs.value),
              confirm: f.confirm.checked,
              requireUser: f.requireUser.checked,
              enabled: f.enabled.checked,
            };
            if (f.headers.value.trim()) body.headers = parseJson(f.headers.value, f.headers);
            // An edit goes with the revision the form started from (see savedMeanwhile).
            if (x ? !(await savedMeanwhile("PATCH", `/actions/${x.id}`, body, rev, { ask: tx("Someone else saved this action meanwhile. Replace their version with yours? To see their changes, close this window and open the action again."), notSaved: tx("Not saved. To see their changes, close this window and open the action again.") }, msg)) : !(await api("POST", "/actions", body))) return;
            dlg.close();
            route();
            toast(tx("Saved at {0}", clock()));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    row(nameField, field(tx("Label"), f.title, tx("Shown to visitors while it runs."))),
    field(tx("Description"), f.description, tx("When the model should use it, and what it returns.")),
    lead(field(tx("Method"), f.method), field(tx("URL"), f.url, null, tx("{name} placeholders take the arguments' values. Other arguments go to the query string (GET, DELETE) or the JSON body."))),
    // Right under the method it follows, so that its change is seen where it is made.
    check(f.confirm, tx("Ask the visitor before each call"), tx("For anything that changes data.")),
    field(tx("Parameters (optional)"), f.parameters, x?.schemaUnread ? h("span", { class: "bad", text: unreadText(x.schemaUnread) }) : tx("A JSON Schema of the arguments the model passes. A property's «title» names it on the card that asks visitors to confirm. Empty: none.")),
    field(
      tx("Headers (optional)"),
      f.headers,
      x?.headersUnreadable ? h("span", { class: "bad", text: tx("Headers not readable: enter them again.") }) : x?.headerNames?.length ? tx("Configured: {0}. Leave empty to keep.", x.headerNames.join(", ")) : tx("JSON, stored encrypted: for example an API key or bearer token. Never shown again after saving."),
    ),
    advanced(
      narrow(field(tx("Timeout (seconds)"), f.timeoutMs, tx("From 1 to 30."))),
      check(f.requireUser, tx("Signed-in users only"), tx("Their identity goes with each call as GA-User-* headers.")),
      check(f.enabled, tx("Action enabled")),
    ),
    // What Save answers above its buttons, in sight however far the form is scrolled (formActions).
    write ? formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Create") }), { msg }) : msg,
  );
  if (write) guardUnsaved(form);
  else readOnly(form);
  const dlg = modal(x ? (write ? tx("Edit {0}", x.title) : x.title) : tx("New action"), form, { wide: true });
}

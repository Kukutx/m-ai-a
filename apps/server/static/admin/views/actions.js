// ------------------------------------------------------------------ actions
import { allowed } from "../lib/auth.js";
import { tx } from "../lib/i18n.js";
import { address, api, busySubmit, confirmAction, deleteItem, errorNotice, explainPattern, field, guardUnsaved, h, headRow, modal, opener, parseJson, readItem, readOnly, safely, savedMeanwhile, helpLine, formActions, ask } from "../lib/ui.js";
import { msToSeconds, secondsToMs } from "../lib/words.js";
import { route } from "../lib/nav.js";
import { actionTest } from "./playbooks.js";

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
    helpLine(tx("Services the assistant can call, for example to look up an order."), tx("Requests are signed (GA-Signature) with the widget's identity secret."), "muted"),
    write ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", type: "button", onclick: () => actionForm(null), text: tx("New action") })) : "",
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            {},
            headRow(tx("Action"), tx("Request"), tx("Rules"), ""),
            h(
              "tbody",
              {},
              list.map((x) =>
                h(
                  "tr",
                  {},
                  h("td", {}, h("strong", { dir: "auto", text: x.title }), h("div", {}, h("code", { text: x.name })), h("div", { class: "small muted", dir: "auto", text: x.description })),
                  h("td", { class: "small mono" }, address(`${x.method} ${x.url}`)),
                  h(
                    "td",
                    {},
                    x.enabled ? null : h("span", { class: "badge", text: tx("disabled") }),
                    x.confirm ? h("span", { class: "badge warn", text: tx("asks first") }) : null,
                    x.requireUser ? h("span", { class: "badge", text: tx("signed-in only") }) : null,
                    x.headersUnreadable ? h("div", { class: "small bad", text: tx("Headers not readable: enter them again.") }) : null,
                  ),
                  h(
                    "td",
                    { class: "row" },
                    h("button", { class: "btn", type: "button", onclick: edit(x), text: write ? tx("Edit") : tx("View") }),
                    write ? h("button", { class: "btn", type: "button", onclick: () => actionTest(x), text: tx("Test") }) : null,
                    write
                      ? h("button", {
                          class: "btn danger",
                          type: "button",
                          text: tx("Delete"),
                          onclick: safely(async () => {
                            if (!(await confirmAction(ask(tx("Delete action \"{0}\"?"), x.title), tx("Delete")))) return;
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
        : h("p", { class: "muted", text: tx("No actions yet.") }),
    ),
  );
}

function actionForm(x) {
  const write = allowed("config:write");
  const f = {
    name: h("input", { name: "name", value: x?.name ?? "", required: true, pattern: "[a-zA-Z][a-zA-Z0-9_\\-]{0,63}", maxlength: 64, placeholder: "get_order_status" }),
    title: h("input", { name: "title", value: x?.title ?? "", required: true, maxlength: 100, placeholder: tx("Checking your order") }),
    description: h("textarea", { name: "description", value: x?.description ?? "", rows: 3, required: true, maxlength: 2000, placeholder: tx("When the model should use it, and what it returns.") }),
    method: h("select", { name: "method" }, ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => h("option", { value: m, text: m }))),
    url: h("input", { name: "url", value: x?.url ?? "", required: true, maxlength: 2048, placeholder: "https://api.example.com/orders/{orderId}" }),
    parameters: h("textarea", { name: "parameters", class: "mono", rows: 7, value: JSON.stringify(x?.parameters ?? { type: "object", properties: { orderId: { type: "string", description: tx("Order number") } }, required: ["orderId"] }, null, 2) }),
    headers: h("textarea", { name: "headers", class: "mono", rows: 3, value: "", placeholder: x?.headerNames?.length ? tx("Configured: {0}. Leave empty to keep.", x.headerNames.join(", ")) : '{ "Authorization": "Bearer …" }' }),
    // Typed in seconds, kept in milliseconds (the API's timeoutMs); the name stays, so the server's refusal lands here.
    timeoutMs: h("input", { name: "timeoutMs", type: "number", required: true, min: 1, max: 30, step: "any", value: msToSeconds(x?.timeoutMs ?? 10000) }),
    // A new action that writes asks first (as the API does without `confirm`): the box follows the method until touched.
    confirm: h("input", { type: "checkbox", checked: x?.confirm ?? (x?.method ?? "POST") !== "GET" }),
    requireUser: h("input", { type: "checkbox", checked: x?.requireUser ?? false }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
  };
  f.method.value = x?.method ?? "POST";
  if (!x) {
    let touched = false;
    f.confirm.addEventListener("change", () => (touched = true));
    f.method.addEventListener("change", () => {
      if (!touched) f.confirm.checked = f.method.value !== "GET";
    });
  }
  const nameRule = tx("Letters, digits, _ and -, starting with a letter (up to 64), for example get_order_status.");
  explainPattern(f.name, nameRule);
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
              parameters: parseJson(f.parameters.value || "{}", f.parameters),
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
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h("div", { class: "two" }, field(tx("Tool name"), f.name, tx("For example get_order_status.")), field(tx("Label"), f.title, tx("Shown to visitors while it runs."))),
    field(tx("Description"), f.description),
    h("div", { class: "two" }, field(tx("Method"), f.method), field(tx("Timeout (seconds)"), f.timeoutMs, tx("From 1 to 30."))),
    field(tx("URL"), f.url, null, tx("{name} placeholders take the arguments' values. Other arguments go to the query string (GET, DELETE) or the JSON body.")),
    field(tx("Parameters (JSON Schema)"), f.parameters),
    field(tx("Headers (JSON, stored encrypted)"), f.headers, x?.headersUnreadable ? h("span", { class: "bad", text: tx("Headers not readable: enter them again.") }) : null),
    h("label", { class: "check" }, f.confirm, tx("Ask the visitor before each call (use for anything that changes data)")),
    h("label", { class: "check" }, f.requireUser, tx("Signed-in users only; forward their identity as GA-User-* headers")),
    h("label", { class: "check" }, f.enabled, tx("Action enabled")),
    msg,
    write ? formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Create") })) : null,
  );
  if (write) guardUnsaved(form);
  else readOnly(form);
  const dlg = modal(x ? (write ? tx("Edit {0}", x.title) : x.title) : tx("New action"), form, { wide: true });
}

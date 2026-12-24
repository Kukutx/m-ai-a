// ------------------------------------------------------------------ webhooks
import { allowed } from "../lib/auth.js";
import { tx } from "../lib/i18n.js";
import { address, api, ask, busySubmit, confirmAction, deleteItem, errorNotice, fmtDate, guardUnsaved, h, headRow, markField, modal, readOnly, safely, technicalDetails, helpLine, formActions, rowAction } from "../lib/ui.js";
import { clock, toast } from "../lib/saving.js";
import { route } from "../lib/nav.js";
import { check, field } from "../lib/form.js";
import { secretBox } from "./widgets.js";
import { optionalEmpty } from "../lib/optional.js";

const DELIVERY_STATUS = { queued: tx("queued"), running: tx("sending"), succeeded: tx("delivered"), failed: tx("not delivered") };
/** The events a webhook can receive, in words; the code stays visible for whoever builds the receiving side. */
const WEBHOOK_EVENTS = () => [
  ["conversation.created", tx("A conversation starts")],
  ["message.completed", tx("The assistant finishes an answer")],
  ["feedback.submitted", tx("A visitor rates an answer")],
  ["handoff.requested", tx("A visitor asks for a person")],
  ["handoff.expired", tx("A request for a person ends because nobody joined in time")],
  ["handoff.cancelled", tx("A visitor cancels their request for a person")],
  ["message.received", tx("A visitor writes while a person handles the conversation")],
  ["guardrail.triggered", tx("A guardrail blocks a question or an answer")],
  ["source.synced", tx("A knowledge source is updated")],
  ["insights.digest", tx("The weekly insights digest is ready")],
  ["subject.erased", tx("A person's data is erased")],
  ["audit.recorded", tx("A change is recorded in the audit log")],
];
const eventLabel = (code) => WEBHOOK_EVENTS().find(([c]) => c === code)?.[1] ?? code;

/**
 * Why a call to another server failed, by the API's code (webhook tests, MCP servers): unreachable,
 * timeout, http_error (with the status), tls, blocked_address, bad_response. null for an unknown code.
 */
export function outboundProblem(code, status) {
  switch (code) {
    case "unreachable":
      return tx("The address could not be reached: check it, and that the server there is running.");
    case "timeout":
      return tx("The server there did not answer in time.");
    case "http_error":
      return status ? tx("The server there answered with error {0}.", status) : tx("The server there answered with an error.");
    case "tls":
      return tx("The secure connection failed: the certificate of the server there is not valid.");
    case "blocked_address":
      return tx("This address is on a private or local network, which this server may not call. Ask whoever manages the server to allow it.");
    case "bad_response":
      return tx("The answer of the server there could not be read.");
    default:
      return null;
  }
}

export async function webhooks(main) {
  const list = await api("GET", "/webhooks");
  const write = allowed("config:write");
  main.append(
    helpLine(tx("They tell another program what happens here, for example so that it opens a ticket."), tx("Signed per the Standard Webhooks specification; failed deliveries are retried for about 4 hours."), "muted"),
    write ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", type: "button", onclick: () => webhookForm(null), text: tx("New webhook") })) : "",
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            { class: "stacked" },
            headRow(tx("Endpoint"), tx("Events"), ""),
            h(
              "tbody",
              {},
              list.map((w) => {
                const testOut = h("div", { class: "small", "aria-live": "polite" });
                return h(
                  "tr",
                  { "data-id": w.id },
                  h(
                    "td",
                    {},
                    h("div", { class: "mono small" }, address(w.url)),
                    w.description ? h("div", { class: "small muted", dir: "auto", text: w.description }) : null,
                    w.enabled ? null : h("span", { class: "badge", text: tx("disabled") }),
                    w.secretUnreadable ? h("div", { class: "small bad", text: tx("Signing secret not readable: rotate it.") }) : null,
                    testOut,
                  ),
                  h("td", { "data-label": tx("Events") }, w.events.map((e) => h("span", { class: "badge", title: e, text: eventLabel(e) }))),
                  h(
                    "td",
                    { class: "row" },
                    // A signing secret saved with another server key (SECRET_KEY) is replaced with a new one.
                    write && w.secretUnreadable
                      ? h("button", {
                          class: "btn",
                          type: "button",
                          text: tx("Rotate secret"),
                          onclick: safely(async () => {
                            if (!(await confirmAction(ask(tx("Rotate the signing secret of \"{0}\"? The receiving side must check deliveries with the new one."), nameOf(w)), tx("Rotate secret")))) return;
                            const r = await api("POST", `/webhooks/${w.id}/rotate-secret`);
                            route();
                            const secret = signingSecretBox(r.secret);
                            modal(tx("New signing secret"), secret);
                            // Copy is the only thing to do here.
                            secret.querySelector("button").focus();
                          }),
                        })
                      : null,
                    rowAction(write ? "edit" : "view", write ? tx("Edit") : tx("View"), { onclick: () => webhookForm(w) }),
                    write
                      ? rowAction("send", tx("Send a test"), {
                          onclick: safely(async () => {
                            testOut.replaceChildren(h("span", { class: "muted", text: tx("Sending a test event…") }));
                            try {
                              testOut.replaceChildren(testResult(await api("POST", `/webhooks/${w.id}/test`)));
                            } catch (err) {
                              // The request itself failed: said here, in place of «Sending…».
                              testOut.replaceChildren(errorNotice(err));
                            }
                          }),
                        })
                      : null,
                    rowAction("list", tx("Deliveries"), { onclick: safely(() => deliveries(w)) }),
                    write
                      ? rowAction("trash", tx("Delete"), {
                          danger: true,
                          onclick: safely(async () => {
                            const question = ask(tx("Delete the webhook \"{0}\"? Events are no longer sent there, not even those waiting or to be retried."), nameOf(w));
                            if (!(await confirmAction(question, tx("Delete"), { details: h("p", { class: "mono small" }, address(w.url)) }))) return;
                            await deleteItem(`/webhooks/${w.id}`);
                            route();
                          }),
                        })
                      : null,
                  ),
                );
              }),
            ),
          )
        : optionalEmpty(
            tx("Optional: no webhook is set up."),
            tx("Without webhooks, conversations and requests for a person are still read in this console."),
            tx("You need the connection details from whoever manages the program."),
          ),
    ),
  );
}

/** What a question calls a webhook: its description, else the site it sends to. */
function nameOf(w) {
  try {
    return w.description?.trim() || new URL(w.url).host;
  } catch {
    return w.url;
  }
}

/** A new signing secret, shown once. */
const signingSecretBox = (secret) =>
  secretBox(secret, {
    title: tx("Signing secret (shown once)"),
    close: tx("Close without copying the signing secret? It is not shown again."),
    text: tx("Your endpoint uses it to check that each delivery really comes from this server (Standard Webhooks signature). Store it with the endpoint's settings, never in browser code."),
  });

/** The result of "Send a test", in words; the endpoint's own answer only under Technical details. */
function testResult(r) {
  if (r.ok) return h("span", { class: "badge ok", text: tx("Test delivered ({0})", r.status) });
  const why =
    r.code === "secret_unreadable"
      ? tx("Signing secret not readable: rotate it.")
      : (outboundProblem(r.code, r.status) ?? (r.status ? outboundProblem("http_error", r.status) : tx("The test event could not be delivered.")));
  return h("div", { class: "bad" }, tx("Test not delivered: {0}", why), technicalDetails(r.error));
}

function webhookForm(w) {
  const write = allowed("config:write");
  const url = h("input", { name: "url", value: w?.url ?? "", required: true, maxlength: 2048, placeholder: tx("e.g. {0}", "https://hooks.example.com/assistant") });
  const description = h("input", { name: "description", value: w?.description ?? "", maxlength: 300 });
  const enabled = h("input", { name: "enabled", type: "checkbox", checked: w?.enabled ?? true });
  // Each event's name, and the code its calls carry under it.
  const checks = WEBHOOK_EVENTS().map(([code, label]) =>
    check(h("input", { type: "checkbox", value: code, checked: w ? w.events.includes(code) : code === "handoff.requested" }), label, h("code", { text: code })),
  );
  const events = h("fieldset", { class: "fm-group", name: "events" }, h("legend", { text: tx("Events") }), checks);
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (ev) =>
        busySubmit(ev, async () => {
          msg.replaceChildren();
          const chosen = checks.map((l) => l.querySelector("input")).filter((c) => c.checked).map((c) => c.value);
          if (!chosen.length) return markField(events, tx("Choose at least one event."));
          const body = { url: url.value.trim(), description: description.value.trim(), enabled: enabled.checked, events: chosen };
          try {
            const r = await api(w ? "PATCH" : "POST", w ? `/webhooks/${w.id}` : "/webhooks", body);
            if (w) return dlg.close(), route(), toast(tx("Saved at {0}", clock()));
            // Saved: from here only the secret not copied asks before the dialog closes.
            saved();
            const secret = signingSecretBox(r.secret);
            form.replaceChildren(
              h("p", { text: tx("Webhook created.") }),
              secret,
              h("div", { class: "row end form-actions" }, h("button", { class: "btn primary", type: "button", text: tx("Done"), onclick: () => (dlg.close(), route()) })),
            );
            // Create is gone with the form: the focus goes to the next step, Copy.
            secret.querySelector("button").focus();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(tx("Endpoint URL"), url),
    field(tx("Description (optional)"), description),
    events,
    check(enabled, tx("Webhook enabled")),
    write ? formActions(h("button", { class: "btn primary", type: "submit", text: w ? tx("Save") : tx("Create") }), { msg }) : null,
  );
  const saved = write ? guardUnsaved(form) : null;
  if (!write) readOnly(form);
  const dlg = modal(w ? (write ? tx("Edit webhook") : tx("Webhook")) : tx("New webhook"), form);
}

async function deliveries(w) {
  const rows = await api("GET", `/webhooks/${w.id}/deliveries`);
  modal(
    tx("Recent deliveries"),
    h(
      "div",
      {},
      h("p", { class: "small muted", text: tx("Events sent with “Send a test” are not listed here: their result shows under the webhook's address.") }),
      rows.length
        ? h(
            "table",
            { class: "stacked" },
            headRow(tx("Event"), tx("Status"), tx("Attempts"), tx("Last error"), tx("Created")),
            h(
              "tbody",
              {},
              rows.map((d) =>
                h(
                  "tr",
                  { "data-id": d.id },
                  h("td", {}, h("div", { text: eventLabel(d.event) }), h("code", { class: "small muted", text: d.event })),
                  h("td", { "data-label": tx("Status") }, h("span", { class: `badge ${d.status === "succeeded" ? "ok" : d.status === "failed" ? "bad" : "warn"}`, text: DELIVERY_STATUS[d.status] ?? d.status })),
                  h("td", { "data-label": tx("Attempts"), text: String(d.attempts) }),
                  h("td", { class: "small", "data-label": tx("Last error") }, technicalDetails(d.lastError)),
                  h("td", { class: "small", "data-label": tx("Created"), text: fmtDate(d.createdAt) }),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: tx("No deliveries yet.") }),
    ),
    { wide: true },
  );
}

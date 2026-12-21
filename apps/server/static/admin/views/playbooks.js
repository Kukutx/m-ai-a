// ------------------------------------------------------------------ playbooks
import { allowed } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { api, busy, busySubmit, confirmAction, deleteItem, errorNotice, errorText, fmtDuration, fmtNumber, guardUnsaved, h, headRow, modal, notCalledText, argumentProblems, opener, parseJson, readItem, savedMeanwhile, showError, helpLine, formActions, ask } from "../lib/ui.js";
import { route } from "../lib/nav.js";
import { check, field, row } from "../lib/form.js";

/** How many non-empty lines the steps have, in words. */
function lineCount(text) {
  const n = text.split("\n").filter((l) => l.trim()).length;
  return plural(n, tx("{0} line", fmtNumber(n)), tx("{0} lines", fmtNumber(n)));
}

export async function playbooks(main) {
  const { items } = await api("GET", "/playbooks");
  const canWrite = allowed("config:write");
  // Edit reads the item as saved now, not as this page read it: a save made meanwhile shows in the form, and after
  // Cancel the advice «close this window and open it again» shows it. Deleted meanwhile, it says so and the list is
  // drawn again.
  const forms = { opening: false };
  const edit = (x) => opener(async (e, signal) => {
    const now = await readItem(`/playbooks/${x.id}`, tx("The playbook “{0}” was deleted meanwhile.", x.title));
    if (!signal.aborted) playbookForm(now);
  }, forms);
  main.append(
    helpLine(tx("Steps the assistant follows for one kind of request."), tx("The assistant sees each playbook's name and description, reads the steps when a request matches and follows them. Attach playbooks to assistants in their settings."), "muted"),
    canWrite ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", onclick: () => playbookForm(null), text: tx("New playbook") })) : "",
    h(
      "div",
      { class: "card" },
      items.length
        ? h(
            "table",
            { class: "stacked" },
            headRow([tx("Playbook"), tx("When to use"), tx("Steps"), ""]),
            h(
              "tbody",
              {},
              items.map((x) =>
                h(
                  "tr",
                  {},
                  h("td", { "data-label": tx("Playbook") }, h("strong", { dir: "auto", text: x.title }), h("div", {}, h("code", { text: x.name })), x.enabled ? null : h("span", { class: "badge", text: tx("disabled") })),
                  h("td", { class: "small", "data-label": tx("When to use") }, h("div", { class: "clamp", dir: "auto", title: x.description, text: x.description })),
                  h("td", { class: "small muted", "data-label": tx("Steps"), text: lineCount(x.instructions) }),
                  h(
                    "td",
                    { class: "row" },
                    h("button", { class: "btn", onclick: edit(x), text: canWrite ? tx("Edit") : tx("View") }),
                    canWrite
                      ? h("button", {
                          class: "btn danger",
                          text: tx("Delete"),
                          onclick: (e) =>
                            busy(e.currentTarget, async () => {
                              if (!(await confirmAction(ask(tx("Delete playbook \"{0}\"? It is removed from every assistant."), x.title), tx("Delete")))) return;
                              try {
                                await deleteItem(`/playbooks/${x.id}`);
                                route();
                              } catch (err) {
                                showError(errorText(err));
                              }
                            }),
                        })
                      : null,
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: tx("No playbooks yet.") }),
    ),
  );
}

function playbookForm(x) {
  const f = {
    name: h("input", { value: x?.name ?? "", required: true, pattern: "[a-z][a-z0-9_\\-]{1,63}", placeholder: tx("e.g. {0}", "appointment-booking") }),
    title: h("input", { value: x?.title ?? "", required: true, maxlength: 120, placeholder: tx("e.g. {0}", tx("Appointment booking")) }),
    description: h("textarea", { value: x?.description ?? "", rows: 2, required: true, minlength: 10, maxlength: 1000, placeholder: tx("e.g. {0}", tx("When someone asks to book an appointment at an office.")) }),
    instructions: h("textarea", {
      value: x?.instructions ?? "",
      rows: 12,
      required: true,
      maxlength: 20000,
      // The example's steps start on the line after «e.g.».
      placeholder: tx("e.g. {0}", `\n${tx("1. Ask which service it is for and which days suit them.\n2. Say what to bring, from the office's page.\n3. Give the link to book, or the office's phone number.\n4. If they cannot book online, offer to pass them to a person.")}`),
    }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
  };
  for (const [k, el] of Object.entries(f)) el.name = k;
  const msg = h("div");
  const rev = x ? { revision: x.revision } : null;
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          const body = { name: f.name.value.trim(), title: f.title.value.trim(), description: f.description.value.trim(), instructions: f.instructions.value.trim(), enabled: f.enabled.checked };
          try {
            // An edit goes with the revision the form started from (see savedMeanwhile).
            if (x ? !(await savedMeanwhile("PATCH", `/playbooks/${x.id}`, body, rev, { ask: tx("Someone else saved this playbook meanwhile. Replace their version with yours? To see their changes, close this window and open the playbook again."), notSaved: tx("Not saved. To see their changes, close this window and open the playbook again.") }, msg)) : !(await api("POST", "/playbooks", body))) return;
            saved();
            dlg.close();
            route();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    row(field(tx("Name"), f.name, tx("Lowercase, what the model uses to open it.")), field(tx("Title"), f.title)),
    field(tx("When to use"), f.description, tx("The assistant decides from this when to use it: be specific.")),
    field(tx("Steps"), f.instructions, tx("Conditions, what to ask, which actions to use, when to hand over to a person.")),
    check(f.enabled, tx("Playbook enabled")),
    msg,
    allowed("config:write") ? formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Create") })) : "",
  );
  const saved = guardUnsaved(form);
  const dlg = modal(x ? x.title : tx("New playbook"), form, { wide: true });
}

export function actionTest(x) {
  const args = h("textarea", { name: "arguments", class: "mono", rows: 5, value: "{}" });
  const out = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const r = await api("POST", `/actions/${x.id}/test`, { arguments: parseJson(args.value || "{}", args) });
            // Not called: its saved headers cannot be read, or its address or the arguments would send it elsewhere.
            const notCalled = notCalledText(r.code);
            // Arguments refused: which ones, so the person knows what to fill in or take out.
            const problems = argumentProblems(r.details);
            if (notCalled) return out.replaceChildren(h("div", { class: "notice error lines", role: "alert" }, h("p", { text: notCalled }), problems.length ? h("ul", {}, problems.map((p) => h("li", { text: p }))) : null));
            out.replaceChildren(h("p", {}, h("span", { class: `badge ${r.isError ? "bad" : "ok"}`, text: `HTTP ${r.status}` }), ` ${fmtDuration(r.durationMs)}`), h("pre", { text: r.output }));
          } catch (err) {
            out.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(tx("Arguments (JSON)"), args),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Call") })),
    out,
  );
  modal(tx("Test {0}", x.title), form, { wide: true });
}


// ------------------------------------------------------------------ playbooks
import { allowed } from "../lib/auth.js";
import { plural, tx } from "../lib/i18n.js";
import { api, busy, busySubmit, confirmAction, deleteItem, errorNotice, errorText, explainPattern, fmtDuration, fmtNumber, guardUnsaved, h, headRow, markField, unmarkField, modal, notCalledText, argumentProblems, opener, parseJson, readItem, readOnly, savedMeanwhile, showError, helpLine, formActions, ask, rowAction } from "../lib/ui.js";
import { clock, toast } from "../lib/saving.js";
import { route } from "../lib/nav.js";
import { advanced, check, field, follow } from "../lib/form.js";

/** How many steps the instructions have (their non-empty lines), in words. */
function stepCount(text) {
  const n = text.split("\n").filter((l) => l.trim()).length;
  return plural(n, tx("{0} step", fmtNumber(n)), tx("{0} steps", fmtNumber(n)));
}

/** The server's form of a playbook's code name: lowercase letters, digits, _ and -, starting with a letter, 2 to 64 characters. */
const CODE_NAME = /^[a-z][a-z0-9_-]{1,63}$/;

/**
 * A code name made from a title («Prenotazione di un appuntamento» → «prenotazione-di-un-appuntamento»), not one of
 * `taken` (a number is added); empty when the title has no letters to make one.
 */
export function codeName(title, taken = new Set()) {
  const base = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  if (!CODE_NAME.test(base)) return "";
  let name = base;
  // A number after a taken name, the base shortened so the whole stays within 64 characters.
  for (let i = 2; taken.has(name); i++) {
    const end = `-${i}`;
    name = `${base.slice(0, 64 - end.length).replace(/-+$/, "")}${end}`;
  }
  return name;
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
    canWrite ? h("div", { class: "row", style: "margin-bottom:12px" }, h("button", { class: "btn primary", onclick: () => playbookForm(null, new Set(items.map((x) => x.name))), text: tx("New playbook") })) : "",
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
                  // «disabled» a gap after the title, or at the start of its own line when it wraps (a gap, not a margin).
                  h(
                    "td",
                    { "data-label": tx("Playbook") },
                    x.enabled ? h("strong", { dir: "auto", text: x.title }) : h("div", { style: "display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 6px" }, h("strong", { dir: "auto", text: x.title }), h("span", { class: "badge", text: tx("disabled") })),
                  ),
                  h("td", { class: "small", "data-label": tx("When to use") }, h("div", { class: "clamp", dir: "auto", title: x.description, text: x.description })),
                  // «3 steps» on one line: the description beside it gives way first.
                  h("td", { class: "small muted", style: "white-space:nowrap", "data-label": tx("Steps"), text: stepCount(x.instructions) }),
                  h(
                    "td",
                    { class: "row" },
                    // An icon on a small screen, a word on a large one (rowAction); Delete keeps its word.
                    rowAction(canWrite ? "edit" : "view", canWrite ? tx("Edit") : tx("View"), { onclick: edit(x) }),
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

/** A playbook's form; `taken`: the code names in use, so a new one made from the title is free. */
function playbookForm(x, taken = new Set()) {
  const f = {
    title: h("input", { value: x?.title ?? "", required: true, maxlength: 120, placeholder: tx("e.g. {0}", tx("Appointment booking")) }),
    description: h("textarea", { value: x?.description ?? "", rows: 2, required: true, minlength: 10, maxlength: 1000, placeholder: tx("e.g. {0}", tx("When someone asks to book an appointment at an office.")) }),
    instructions: h("textarea", {
      value: x?.instructions ?? "",
      rows: 10,
      required: true,
      maxlength: 20000,
      // The example's steps start on the line after «e.g.».
      placeholder: tx("e.g. {0}", `\n${tx("1. Ask which service it is for and which days suit them.\n2. Say what to bring, from the office's page.\n3. Give the link to book, or the office's phone number.\n4. If they cannot book online, offer to pass them to a person.")}`),
    }),
    enabled: h("input", { type: "checkbox", checked: x?.enabled ?? true }),
    name: explainPattern(h("input", { value: x?.name ?? "", required: true, maxlength: 64, pattern: "[a-z][a-z0-9_\\-]{1,63}", autocomplete: "off", spellcheck: false }), tx("Lowercase letters, digits, - and _, starting with a letter.")),
  };
  for (const [k, el] of Object.entries(f)) el.name = k;
  // A new playbook's code name follows its title until it is changed by hand; a saved one keeps its own.
  const auto = follow(f.name, !x);
  f.title.addEventListener("input", () => {
    const before = f.name.value;
    auto.set(codeName(f.title.value, taken));
    // A new code name from the title: a mark on the old one goes (as when it is typed). The same name keeps it.
    if (f.name.value !== before) unmarkField(f.name);
  });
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
            toast(tx("Saved at {0}", clock()));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
            // The code name is folded away: the conflict is shown on it, with the fold open.
            if (err?.code === "conflict" && err.details?.reason === "name_taken") {
              markField(f.name, errorText(err));
              f.name.closest("details").open = true;
              f.name.focus();
            }
          }
        }),
    },
    field(tx("Title"), f.title, tx("What people call this kind of request.")),
    field(tx("When to use"), f.description, tx("The assistant decides from this when to use it: be specific.")),
    field(tx("Steps"), f.instructions, tx("Conditions, what to ask, which actions to use, when to hand over to a person.")),
    check(f.enabled, tx("Playbook enabled")),
    advanced(field(tx("Code name"), f.name, tx("The name the assistant uses to open the playbook, made from the title. You rarely need to change it."))),
    allowed("config:write") ? formActions(h("button", { class: "btn primary", type: "submit", text: x ? tx("Save") : tx("Create") }), { msg }) : msg,
  );
  // Who may only read sees the fields as they are, without typing in them or being asked about leaving (as in Actions).
  const saved = allowed("config:write") ? guardUnsaved(form) : () => {};
  if (!allowed("config:write")) readOnly(form);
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


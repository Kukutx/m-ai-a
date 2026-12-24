// ------------------------------------------------------------------ settings
import { LANG, plural, tx } from "../lib/i18n.js";
import { utcMidnightClock } from "../lib/words.js";
import { accessChooser, accessLabel, announce, api, busySubmit, confirmAction, deleteItem, errorNotice, fmtDate, fmtNumber, guardUnsaved, h, headRow, MAX_TOKEN_BUDGET, modal, safely, formActions, ask, rowAction } from "../lib/ui.js";
import { render } from "../lib/nav.js";
import { isOwner, me } from "../lib/auth.js";
import { secretBox } from "./widgets.js";
import { brandCard } from "./brandSettings.js";
import { vendorCard } from "./vendorSettings.js";
import { appearanceCards } from "./appearanceSettings.js";
import { installationCard, readInstallation } from "./installationSettings.js";
import { examplesCard } from "./setup.js";
import { frameCard } from "./frameSettings.js";
import { updatesCard } from "./updateSettings.js";
import { installation } from "../lib/languages.js";
import { cardColumns } from "../lib/columns.js";
import { foldCards } from "../lib/foldCards.js";
import { check, field, row, saveBar, setHint } from "../lib/form.js";
import { toast } from "../lib/saving.js";
import { tellAnswers } from "../lib/tokenEstimate.js";
import { supportCard } from "./supportAccess.js";
import { recoveryCard } from "./recoveryAccess.js";

/** What a key may do, by its scope; the first is the form's default, so the narrower one. */
const SCOPES = () => ({ mcp: tx("AI tools (MCP)"), admin: tx("Full admin access") });
/** What a key of each scope can do, under the scope chosen. */
const SCOPE_TEXT = () => ({ mcp: tx("Reads the knowledge chosen below, from an AI tool's MCP settings."), admin: tx("Changes everything in this console, from scripts and integrations.") });
/** Keys with full admin access hold every permission: only an Owner creates, renames or revokes them. */
const ownerOnly = (scopes) => scopes.includes("admin") && !isOwner();

export async function settings(main) {
  // Two cards that read their own data and may have nothing to show: read with the rest, before the page is drawn, or
  // on a wide screen the cards would change column when one of them came.
  const own = [supportCard(), recoveryCard()];
  const [st, keys, vendor, theme, signInPage, installed, frame, updates, hooks, examples] = await Promise.all([
    api("GET", "/settings"),
    api("GET", "/keys"),
    api("GET", "/settings/vendor"),
    api("GET", "/settings/console-theme"),
    api("GET", "/settings/sign-in-page"),
    // The installation's language and the organization's name (none from an older server).
    readInstallation(),
    api("GET", "/settings/console-frame"),
    // The page stays usable when a server cannot say (an older one behind a newer console).
    api("GET", "/settings/updates").catch(() => null),
    // Who receives the weekly summary; not read, nothing is said about it.
    api("GET", "/webhooks").catch(() => null),
    examplesCard(),
    // The installation's language: the sign-in page's texts are in it when the page names none.
    installation(),
    ...own.map((card) => card.ready),
  ]);
  // Empty fields use the server's defaults: show them, so an empty field is never a guess.
  const defaults = st.serverDefaults ?? {};
  const days = (n) => plural(n, tx("{0} day", n), tx("{0} days", n));
  // The retention period decides when conversations are deleted: only an Owner changes it.
  const owner = isOwner();
  const retention = h("input", { type: "number", name: "retentionDays", min: 1, max: 3650, step: 1, value: st.retentionDays ?? "", readonly: !owner, placeholder: defaults.retentionDays ? tx("Server default: {0}", days(defaults.retentionDays)) : tx("Keep forever"), "data-placeholder": "default" });
  // Shown while nothing is ever deleted: personal data should not be kept longer than needed.
  const retentionWarning = h("p", {
    id: "retention-warning",
    class: "notice warn small",
    style: "margin-block:0",
    text: owner
      ? tx("Conversations are kept forever: set a retention period.")
      : tx("Conversations are never deleted. Personal data should not be kept longer than needed (GDPR): ask an Owner to set a retention period."),
  });
  const checkRetention = () => {
    const forever = !(Number(retention.value) > 0) && !defaults.retentionDays;
    retentionWarning.hidden = !forever;
    // The warning joins the field's hint in its description while it shows.
    const ids = (retention.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== retentionWarning.id);
    if (forever) ids.push(retentionWarning.id);
    if (ids.length) retention.setAttribute("aria-describedby", ids.join(" "));
    else retention.removeAttribute("aria-describedby");
  };
  retention.addEventListener("input", checkRetention);
  checkRetention();
  const budget = h("input", {
    type: "number",
    name: "dailyTokenBudget",
    min: 1,
    max: MAX_TOKEN_BUDGET,
    step: 1,
    value: st.dailyTokenBudget ?? "",
    placeholder: defaults.dailyTokenBudget ? tx("Server default: {0}", fmtNumber(defaults.dailyTokenBudget)) : tx("No daily limit."),
    "data-placeholder": "default",
  });
  const digest = h("input", { type: "checkbox", checked: !!st.weeklyDigest });
  // The summary goes to webhooks only: ticked with none that receives it, it reaches nobody, and nothing else would say so.
  const received = !hooks || hooks.some((w) => w.enabled && w.events.includes("insights.digest"));
  const digestNobody = h("div", { role: "status" });
  const checkDigest = () =>
    digestNobody.replaceChildren(
      ...(digest.checked && !received
        ? [
            h(
              "p",
              { class: "notice warn small", style: "margin:6px 0 0" },
              tx("No webhook receives this summary: for now it reaches nobody. The questions stay in Insights."),
              " ",
              // One that exists is switched on, or given this event, in the list.
              h("a", { href: "#/webhooks", text: hooks.length ? tx("Webhooks") : tx("Add a webhook") }),
            ),
          ]
        : []),
    );
  const digestCheck = check(
    digest,
    tx("Weekly insights digest"),
    tx("Every week, sends the main questions to your webhooks."),
    tx("The week's questions by topic, with suggested articles, as in Insights. In a webhook, choose the event “{0}”.", tx("The weekly insights digest is ready")),
  );
  digestCheck.append(digestNobody);
  digest.addEventListener("change", checkDigest);
  checkDigest();
  const mailReply = h("input", { type: "checkbox", checked: st.mailReply !== false });
  const msg = h("div");
  const dataForm = h(
    "form",
    {
      // Settings: an empty field is the server's default, which its placeholder shows; none is marked optional.
      "data-all-optional": "",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            await api("PATCH", "/settings", {
              ...(owner ? { retentionDays: retention.value ? Number(retention.value) : null } : {}),
              dailyTokenBudget: budget.value ? Number(budget.value) : null,
              weeklyDigest: digest.checked,
              mailReply: mailReply.checked,
            });
            saved();
            msg.replaceChildren();
            bar.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, dataForm));
          }
        }),
    },
    row(
      // What an empty field means is in its placeholder (the server's default, or forever).
      field(
        tx("Delete conversations after (days)"),
        retention,
        owner ? tx("90–180 recommended.") : tx("Only an Owner can change how long conversations are kept."),
        owner ? tx("Deletion is permanent. Personal data should not be kept longer than needed (GDPR).") : null,
      ),
      tellAnswers(
        field(
          tx("Daily token budget per widget"),
          budget,
          tx("For each widget without its own limit."),
          // The count starts again at 00:00 UTC: said on the reader's clock, which depends on the day (summer time).
          tx("Each widget counts on its own. Once it reaches the limit, it answers only with quotes from your knowledge. The count starts again every day at {0}.", utcMidnightClock(LANG)),
        ),
        budget,
        defaults.dailyTokenBudget,
        tx("For each widget without its own limit."),
      ),
    ),
    retentionWarning,
    digestCheck,
    check(
      mailReply,
      tx("Replies by e-mail"),
      tx("Those who reply to visitors can answer by e-mail a person who left an address, in the organization's name."),
      tx("Only when this server sends e-mail. Answers to it go to the office e-mail of the group or of the assistant; without one, the e-mail says answers are not read."),
    ),
  );
  // The save's state and Save, in view at the bottom while the form is longer than the window (lib/saving.js).
  const bar = saveBar(dataForm, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  dataForm.append(bar.el);
  const saved = guardUnsaved(dataForm);

  main.append(
    h("div", { class: "card set-data" }, h("h2", { text: tx("Data and usage") }), dataForm),
    sectorCard(st),
    brandCard(st.brand),
    ...appearanceCards(theme, signInPage),
    vendorCard(vendor),
    // append() would write null as the text "null".
    ...(installed ? [installationCard(installed)] : []),
    frameCard(frame),
    ...(updates?.night ? [updatesCard(updates)] : []),
    ...own.filter((card) => !card.hidden),
    keysCard(keys),
    ...(examples ? [examples] : []),
    eraseCard(),
  );
  foldCards(main);
  cardColumns(main);
}

/** The sectors an organization can choose (1.0.55), by the value saved; the first is a new organization's. */
export const SECTORS = () => ({ general: tx("Company or other organization"), public: tx("Public administration") });

/**
 * Whom the organization serves (1.0.55, `sector`): the wording of the built-in texts visitors and the team read. Saved
 * on its own, as PATCH /settings changes only the fields sent.
 */
export function sectorCard(st) {
  const sector = h("select", { name: "sector", style: "width:auto;max-width:100%;min-width:0" }, Object.entries(SECTORS()).map(([value, text]) => h("option", { value, text })));
  sector.value = st?.sector === "public" ? "public" : "general";
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            await api("PATCH", "/settings", { sector: sector.value });
            saved();
            msg.replaceChildren();
            bar.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(
      tx("Type of organization"),
      sector,
      tx("Decides the words of the built-in texts visitors and the team read."),
      tx("A public administration's built-in texts speak of its offices and online services; the others use neutral words. Texts you wrote yourself stay as they are."),
    ),
  );
  const bar = saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  form.append(bar.el);
  const saved = guardUnsaved(form);
  return h("div", { class: "card set-sector" }, h("h2", { text: tx("Organization") }), form);
}

/** API keys: the list, renaming and revoking, and New key (its dialog shows the secret once). */
function keysCard(keys) {
  const rows = h("tbody");
  const draw = (list) => rows.replaceChildren(...list.map(keyRow));
  const reload = async () => draw(await api("GET", "/keys"));
  // The key this console is signed in with: marked by its name (the server does not revoke it: sign in another way to
  // revoke it), so its row's actions keep a button's width.
  const inUse = (k) => me?.type === "api_key" && me.id === k.id;
  const keyRow = (k) =>
    h(
      "tr",
      { "data-id": k.id },
      h(
        "td",
        { "data-label": tx("Name") },
        h("strong", { dir: "auto", text: k.name }),
        // «In use», and the whole sentence for screen readers and on hover.
        inUse(k) ? h("span", { class: "badge ok", style: "margin-inline-start:6px", title: tx("This is the key you are signed in with.") }, h("span", { "aria-hidden": "true", text: tx("In use") }), h("span", { class: "visually-hidden", text: tx("This is the key you are signed in with.") })) : null,
        h("div", { class: "small mono muted", text: `${k.prefix}…` }),
      ),
      h(
        "td",
        { "data-label": tx("Scope") },
        k.scopes.map((x) => h("span", { class: "badge", text: SCOPES()[x] ?? x })),
        k.scopes.includes("mcp") ? h("div", { class: "small muted", text: tx("access: {0}", k.access.map(accessLabel).join(", ")) }) : null,
      ),
      h("td", { class: "small", "data-label": tx("Last used"), text: k.lastUsedAt ? fmtDate(k.lastUsedAt) : tx("never") }),
      ownerOnly(k.scopes)
        ? h("td", { class: "small muted", text: tx("Only an Owner can change this key.") })
        : h(
            "td",
            // Rename and Revoke on one line (admin.css td.row.keep-line), the other columns wrapping first.
            { class: "row keep-line" },
            renameKey(k, reload),
            inUse(k)
              ? null
              : rowAction("trash", tx("Revoke"), {
                  danger: true,
                  onclick: safely(async () => {
                    if (!(await confirmAction(ask(tx("Revoke \"{0}\"? What uses this key stops working at once."), k.name), tx("Revoke")))) return;
                    await deleteItem(`/keys/${k.id}`);
                    await reload();
                    toast(tx("Key revoked."));
                  }),
                }),
          ),
    );
  draw(keys);
  const add = h("button", { class: "btn primary", type: "button", text: tx("New key"), onclick: () => newKeyDialog(reload) });
  return h("div", { class: "card set-keys" }, h("h2", { text: tx("API keys") }), h("div", { class: "row", style: "margin-bottom:12px" }, add), h("table", { class: "stacked" }, headRow(tx("Name"), tx("Scope"), tx("Last used"), ""), rows));
}

/** A new API key, in a dialog: its form, then its secret, shown once, until the dialog is closed. */
function newKeyDialog(reload) {
  const name = h("input", { name: "name", required: true, maxlength: 100 });
  const scope = h("select", { name: "scopes" }, Object.entries(SCOPES()).filter(([v]) => !ownerOnly([v])).map(([v, t]) => h("option", { value: v, text: t })));
  // What the key reads, as a person signed in with these groups would (everyone's knowledge always).
  const access = accessChooser(
    ["public"],
    tx("Knowledge the key may read"),
    {
      everyone: tx("Only the knowledge for everyone"),
      signedIn: tx("Also the knowledge for anyone signed in"),
      groups: tx("Also the knowledge of these groups"),
    },
    { key: true },
  );
  const scopeField = field(tx("Scope"), scope, SCOPE_TEXT()[scope.value]);
  const showAccess = () => {
    access.el.hidden = scope.value !== "mcp";
    setHint(scopeField, SCOPE_TEXT()[scope.value] ?? null);
  };
  scope.addEventListener("change", showAccess);
  showAccess();
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const mcp = scope.value === "mcp";
            const r = await api("POST", "/keys", { name: name.value.trim(), scopes: [scope.value], access: mcp ? access.tags() : ["public"] });
            saved();
            // The form gives way to the secret: it is never shown again once the dialog closes.
            const secret = secretBox(r.key, {
              title: tx("API key (shown once)"),
              close: tx("Close without copying the key? It is not shown again."),
              text: mcp
                ? tx("Copy it now into the MCP settings of your AI tool. Whoever has it can read the knowledge this key may read.")
                : tx("Copy it now and keep it somewhere safe, such as a password manager. Whoever has it can change everything in this console."),
            });
            form.replaceWith(
              h(
                "div",
                {},
                h("p", { text: tx("Key \"{0}\" created.", r.apiKey?.name ?? name.value.trim()) }),
                secret,
                h("div", { class: "row end form-actions" }, h("button", { class: "btn primary", type: "button", text: tx("Done"), onclick: () => dlg.close() })),
              ),
            );
            // Create is gone with the form: the focus goes to the next step, Copy.
            secret.querySelector("button").focus();
            await reload();
            announce(tx("Key created. Copy it now: it is shown only once."));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    row(field(tx("Name"), name), scopeField),
    access.el,
    formActions(h("button", { class: "btn primary", type: "submit", text: tx("Create key") }), { msg }),
  );
  const saved = guardUnsaved(form);
  const dlg = modal(tx("New key"), form);
}

/** Erase a visitor's data (right to erasure), with what was found. */
function eraseCard() {
  const subject = h("input", { name: "subjectId", required: true, maxlength: 200, placeholder: tx("e.g. {0}", tx("user:123 or anon:…")) });
  const out = h("div", { "aria-live": "polite" });
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          // Erase exactly the visitor named in the question, even if the field changes meanwhile.
          const who = subject.value.trim();
          if (!who || !(await confirmAction(ask(tx("Erase every conversation of {0}? What the assistants remember about this visitor is erased too. This cannot be undone."), who), tx("Erase")))) return;
          out.replaceChildren();
          try {
            const r = await api("DELETE", `/subjects/${encodeURIComponent(who)}`);
            const conversations = r.deletedConversations ?? 0;
            const memories = r.deletedMemories ?? 0;
            const lines = [];
            if (conversations) lines.push(plural(conversations, tx("{0} conversation deleted.", conversations), tx("{0} conversations deleted.", conversations)));
            else lines.push(tx("No conversation matched \"{0}\". Check the ID in Conversations, in the Visitor column (for example user:123 or anon:…).", who));
            if (memories) lines.push(tx("What the assistants remembered about this visitor was deleted too."));
            out.replaceChildren(h("div", { class: `notice${conversations || memories ? "" : " warn"} pre`, text: lines.join("\n") }));
          } catch (err) {
            out.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    field(tx("Subject id"), subject, tx("As shown in Conversations.")),
    out,
    h("div", { class: "row" }, h("button", { class: "btn danger", type: "submit", text: tx("Erase") })),
  );
  return h("div", { class: "card set-erase" }, h("h2", { text: tx("Erase a visitor's data") }), form);
}

/** Rename button of an API key; the name shows at the bottom of the menu while signed in with that key. */
function renameKey(k, reload) {
  return rowAction("edit", tx("Rename"), {
    onclick: () => {
      const input = h("input", { name: "name", value: k.name, maxlength: 100, required: true });
      const err = h("div");
      const form = h(
        "form",
        {
          onsubmit: (e) =>
            busySubmit(e, async () => {
              try {
                const r = await api("PATCH", `/keys/${k.id}`, { name: input.value.trim() });
                dlg.close();
                // The key in use: the menu shows its name, so draw the console again.
                if (me?.type === "api_key" && me.id === k.id) {
                  me.name = r.name;
                  render();
                } else await reload();
              } catch (error) {
                err.replaceChildren(errorNotice(error, form));
              }
            }),
        },
        field(tx("Name"), input, tx("Shown in this list and, while signed in with this key, at the bottom of the menu.")),
        formActions(h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg: err }),
      );
      guardUnsaved(form);
      const dlg = modal(tx("Rename \"{0}\"", k.name), form);
      dlg.classList.add("narrow");
      input.select();
    },
  });
}

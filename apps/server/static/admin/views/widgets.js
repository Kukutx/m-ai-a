import { allowed, isOwner } from "../lib/auth.js";
import { currentBrand, shadeForWhite } from "../lib/brand.js";
import { contrast } from "../lib/tokens.js";
import { exampleMark } from "../lib/example.js";
import { LANG, tx } from "../lib/i18n.js";
import { utcMidnightClock } from "../lib/words.js";
import { address, announce, api, busySubmit, confirmAction, copyButton, deleteItem, errorNotice, fmtDate, fmtDayTime, guardUnsaved, h, hashParam, headRow, lines, markField, MAX_TOKEN_BUDGET, modal, namesSelect, notice, opener, ownerNote, readItem, readOnly, rowAction, rowMenu, safely, savedMeanwhile, showError, THEMES, helpLine, ask, fewNames } from "../lib/ui.js";
import { titleActions } from "../lib/filters.js";
import { advanced, check as tick, field, narrow, note, row, setHint, unit } from "../lib/form.js";
import { clock, leaveToast, toast, toastText } from "../lib/saving.js";
import { noticeAfterResume, onlyIn, pausedExtras, pauseShows, pauseText, readinessBox, showReadinessIfOpen, sentences, widgetFixPlace } from "../lib/readiness.js";
import { route } from "../lib/nav.js";
import { siteOrigin } from "../lib/addresses.js";
import { otherSiteImage, pictureFrame } from "../lib/previewPicture.js";
import { installation, installationLanguage, interfaceLanguages, languageBar, languageName, saveNotes, versionField, versionNotes, versionTexts, versionValue } from "../lib/languages.js";
import { showsAssistantTexts, showsWidgetTexts } from "../lib/versionRules.js";
import { group, sectionFoot, sections } from "../lib/sections.js";
import { answerLanguagesField, mainLanguage } from "../lib/answerLanguages.js";
import { sharedLimit, tellAnswers } from "../lib/tokenEstimate.js";

export async function widgets(main) {
  const canWrite = allowed("config:write");
  // Deleting a widget deletes its conversations: only an Owner may.
  const canDelete = canWrite && isOwner();
  const [list, assistantsList, settings] = await Promise.all([
    // Channel widgets have a page of their own (Messaging).
    api("GET", "/widgets?kind=website"),
    api("GET", "/assistants"),
    // The budget that applies to widgets without their own; only roles that manage Settings may read it.
    allowed("security:manage") ? api("GET", "/settings").catch(() => null) : null,
    // The installation's languages, for the widget's language and the texts in other languages.
    installation(),
  ]);
  /** One dialog at a time on this page as shown: Edit, New, Embed and the link that opens a widget (see opener). */
  const forms = { opening: false };
  // The form opens with the widget, and the assistants it offers, as saved now: another administrator may have saved
  // them since this page loaded (an assistant made and chosen since then shows, so a save keeps it). Not once the
  // opener gave it up (the person left the page, say): the form belongs to the page it was asked on.
  const edit = async (w, signal, section = null) => {
    const [now, assistantsNow] = await Promise.all([w && readItem(`/widgets/${w.id}`, ...gone(w)), api("GET", "/assistants")]);
    if (!signal.aborted) return widgetForm(now, assistantsNow, () => route(), settings, section);
  };
  // From the pause dialog of a widget without a notice for every visitor: its form, on the Notice field.
  const addTexts = (w) => opener(async (e, signal) => (await edit(w, signal))?.showNotice(), forms)();
  /**
   * A row's actions, on one line (admin.css td.row.keep-line), the other columns wrapping first: the one of every day as an
   * icon (Edit, or View for who may only read), the others behind «⋯» in words (1.0.60): Embed, Pause, the test page and,
   * after a line, what breaks what a site uses and asks first (Rotate secret, Delete). A paused widget says so under its
   * name, with Resume beside it.
   */
  const widgetActions = (w) => {
    const label = tx("More actions for {0}", w.name);
    const open = opener((e, signal) => showSnippet(w, signal), forms);
    const embed = { glyph: "code", label: tx("Embed"), run: (more) => open({ currentTarget: more }) };
    const toggle = canWrite && !w.paused ? pauseButton(w, () => backToToggle(w.id), () => addTexts(w)) : null;
    const pause = toggle && { glyph: "pause", label: tx("Pause"), run: () => toggle.click() };
    // In the widget's language, else the console's: the test page itself is in English.
    const tryIt = { glyph: "external", label: tx("Try"), run: () => window.open(`/demo?widget=${encodeURIComponent(w.id)}&locale=${encodeURIComponent(w.defaultLocale ?? LANG)}`, "_blank", "noopener") };
    const risky = [
      canWrite
        ? {
            glyph: "key",
            label: tx("Rotate secret"),
            danger: true,
            run: safely(async () => {
              if (!(await confirmAction(ask(tx("Rotate the identity secret of \"{0}\"? User tokens signed with the old secret stop working immediately."), w.name), tx("Rotate secret")))) return;
              const r = await api("POST", `/widgets/${w.id}/rotate-secret`);
              if (w.identitySecretUnreadable) route();
              const secret = secretBox(r.identitySecret);
              modal(tx("New identity secret"), secret);
              // Copy is the only thing to do here.
              secret.querySelector("button").focus();
            }),
          }
        : null,
      canDelete
        ? {
            glyph: "trash",
            label: tx("Delete"),
            danger: true,
            run: safely(async () => {
              if (!(await confirmAction(ask(tx("Delete widget \"{0}\"? Its conversations are deleted too."), w.name), tx("Delete")))) return;
              await deleteItem(`/widgets/${w.id}`);
              route();
            }),
          }
        : null,
    ];
    return h(
      "td",
      { class: "row keep-line" },
      rowAction(canWrite ? "edit" : "view", canWrite ? tx("Edit") : tx("View"), { onclick: opener((e, signal) => edit(w, signal), forms) }),
      rowMenu(label, [embed, tryIt, pause, ...risky]),
    );
  };
  // A paused widget, under its name: the mark, since when and by whom, and Resume. What visitors see meanwhile is under the
  // pointer on the mark, in the widget's form and in a phone's opened row.
  const pausedLine = (w) => {
    const seen = pauseShows(w.paused, pausedExtras(w));
    return h(
      "div",
      { class: "small w-paused" },
      h("span", { class: "badge warn", "data-tip": seen, text: tx("Paused") }),
      h("span", { class: "muted", text: w.paused.by ? tx("since {0} · {1}", fmtDayTime(w.paused.at), w.paused.by) : tx("since {0}", fmtDayTime(w.paused.at)) }),
      canWrite ? pauseButton(w, () => backToToggle(w.id), () => addTexts(w), "text-act") : null,
      h("span", { class: "muted w-seen", text: seen }),
    );
  };
  // «https://» goes without saying; an address without encryption keeps its own.
  const site = (origin) => address(origin.replace(/^https:\/\//, ""));
  main.append(
    canWrite ? titleActions(main, h("button", { class: "btn primary", disabled: !assistantsList.length, onclick: opener((e, signal) => edit(null, signal), forms), text: tx("New widget") })) : "",
    h(
      "div",
      { class: "card" },
      list.length
        ? h(
            "table",
            { class: "stacked fit wd-list", "data-wrap": "3" },
            headRow(tx("Name"), tx("Assistant"), tx("Allowed websites"), ""),
            h(
              "tbody",
              {},
              list.map((w) =>
                h(
                  "tr",
                  { "data-widget": w.id },
                  h(
                    "td",
                    { "data-label": tx("Name") },
                    // The name alone: the technical id is in Embed, where the site's code uses it.
                    h("strong", { dir: "auto", text: w.name }),
                    exampleMark(w),
                    w.identitySecretUnreadable ? h("div", { class: "small bad", text: tx("Identity secret not readable: rotate it and give the new one to your site.") }) : null,
                    w.paused ? pausedLine(w) : null,
                  ),
                  h("td", { dir: "auto", "data-label": tx("Assistant"), text: assistantsList.find((a) => a.id === w.assistantId)?.name ?? w.assistantId }),
                  // Each address whole, the line breaking between them; only one longer than the column breaks inside (form.css).
                  h("td", { class: "small", "data-label": tx("Allowed websites") }, w.allowedOrigins.length ? h("span", { class: "origins" }, fewNames(w.allowedOrigins, site)) : h("span", { class: "badge bad", text: tx("none (blocked everywhere)") })),
                  widgetActions(w),
                ),
              ),
            ),
          )
        : h("p", { class: "muted", text: assistantsList.length ? tx("No widgets yet.") : tx("Create an assistant first.") }),
      list.length > 0 && canWrite && !canDelete ? ownerNote(tx("Only an Owner can delete a widget: its conversations are deleted with it.")) : null,
    ),
  );
  // Links from the readiness check and the overview: open the widget (?open=<id>) or its readiness (?readiness=<id>), once.
  // A link may name the category to open (?open=<id>&section=appearance), and the field there (&field=privacyUrl).
  const open = list.find((w) => w.id === hashParam("open"));
  const section = hashParam("section");
  const fieldName = hashParam("field");
  const check = list.find((w) => w.id === hashParam("readiness"));
  if (open || check) history.replaceState(null, "", "#/widgets");
  if (open) opener(async (e, signal) => (await edit(open, signal, section))?.showField(fieldName), forms)();
  else if (check) modal(tx("Readiness check"), readinessBox(check.id), { wide: true, subtitle: check.name });
}

/**
 * After Pause or Resume in the list the page shows again (its row reads otherwise, so the page cannot tell it is the
 * same): the focus goes to that widget's Resume, or to the «⋯» that holds Pause, unless the person moved it meanwhile.
 */
async function backToToggle(id) {
  await route();
  const at = document.activeElement;
  if (at && at !== document.body && at.id !== "page-title") return;
  document.querySelector(`section.page:not(.pending) tr[data-widget="${CSS.escape(id)}"] :is([data-focus-key="pause"],.row-more)`)?.focus();
}

/**
 * Pause or Resume (config:write), each asked first; acts at once, apart from the widget's form (the API keeps the pause
 * out of PATCH). `done(widget)`: the widget as it is after the change. `addTexts()`: opens where its notice is written,
 * after "Pause and add a notice" in the pause dialog of a widget whose main texts have none (it pauses first). `inForm`:
 * in the widget's form, where Resume points to its fields rather than to Edit; in the list, the button's class.
 */
function pauseButton(w, done, addTexts = null, inForm = false) {
  const button = (text, props) => h("button", { class: inForm === true ? "btn" : `btn ${inForm || ""}`.trim(), type: "button", ...props, text });
  if (w.paused) {
    return button(tx("Resume"), {
      // One toggle: Resume and Pause take each other's place, and the focus (see backToToggle and pauseBox).
      "data-focus-key": "pause",
      onclick: safely(async () => {
        const question = ask(tx("Resume \"{0}\"? Visitors can ask the assistant again at once; pages show the chat again within a minute."), w.name);
        // A notice stays once resumed (see noticeAfterResume): shown under the question, so a "closed" notice is not forgotten.
        if (!(await confirmAction(question, tx("Resume"), { danger: false, details: noticeAfterResume(w, inForm === true) }))) return;
        done(await api("POST", `/widgets/${w.id}/resume`));
      }),
    });
  }
  return button(tx("Pause"), {
    "data-focus-key": "pause",
    onclick: safely(async () => {
      // Read again first, as the widget is now: its notice and links (changed meanwhile, what visitors would read), and
      // whether someone paused it meanwhile, with a notice a Pause from this page would turn into hiding: then the question
      // is the one of a paused widget, its choice as it is, and says so. Deleted meanwhile: said at once (readItem).
      const fresh = await readItem(`/widgets/${w.id}`, ...gone(w));
      const meanwhile = Boolean(fresh.paused);
      const mode = await pauseDialog(fresh, Boolean(addTexts), meanwhile);
      if (!mode) {
        if (meanwhile) await done(fresh);
        return;
      }
      // Paused at once, with the notice mode: visitors read that the chat is paused until the notice is saved. Paused
      // meanwhile, only what visitors see changes (whilePaused): resumed again while the question was open, nothing is
      // paused again, and the list says how it is.
      let paused;
      try {
        paused = await api("POST", `/widgets/${w.id}/pause`, { mode: mode === ADD_TEXTS ? "notice" : mode, ...(meanwhile ? { whilePaused: true } : {}) });
      } catch (err) {
        if (!meanwhile || err.status !== 409 || err.details?.reason !== "not_paused") throw err;
        await done(await readItem(`/widgets/${w.id}`, ...gone(w)));
        // Not a failure: the list shows it running again, and the toast says why nothing changed.
        toast(tx("Someone resumed this widget meanwhile, so it is not paused any more: nothing was changed."), { tone: "warn" });
        return;
      }
      await done(paused);
      if (mode === ADD_TEXTS) addTexts();
    }),
  });
}

/** What the pause dialog resolves with for "Pause and add a notice": the notice mode, then the form's Notice field. */
const ADD_TEXTS = "add-texts";

/**
 * Asks what pausing does and what visitors see meanwhile (hide the chat, the default, or a notice); resolves with the mode,
 * or null. On a paused widget it changes only what visitors see (it stays paused). It says what visitors will read, from
 * the widget's main texts and the languages that have their own (see pausedExtras). When the main texts have no notice
 * and `canAdd`, the notice option offers "Pause and add a notice" (resolves ADD_TEXTS). `meanwhile`: Pause found the widget
 * paused already (pauseButton reads it again), which the dialog says first.
 */
function pauseDialog(w, canAdd = false, meanwhile = false) {
  return new Promise((resolve) => {
    let mode = null;
    const current = w.paused?.mode ?? "hide";
    const shows = pausedExtras(w);
    const noticeHint = sentences(
      shows.notice && shows.links
        ? tx("The button stays. The chat says it is paused and shows the widget's notice and links, so visitors know where else to get help.")
        : shows.notice
          ? tx("The button stays. The chat says it is paused and shows the widget's notice, so visitors know where else to get help.")
          : shows.links
            ? tx("The button stays. The chat says it is paused and shows the widget's links, so visitors know where else to get help.")
            : shows.noticeIn.length || shows.linksIn.length
              ? tx("The button stays. The chat says it is paused and to try again later: the main texts have no notice or links telling visitors where else to get help.")
              : tx("The button stays. The chat only says it is paused and to try again later: this widget has no notice or links telling visitors where else to get help."),
      ...onlyIn(shows),
    );
    const option = (value, label, hint) =>
      h("label", { class: "choice" }, h("input", { type: "radio", name: "pause-mode", value, checked: value === current }), h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
    // No notice every visitor reads: inside the notice option, the way to write one, the pause made first.
    const add =
      canAdd && !shows.notice
        ? h(
            "div",
            { class: "choice-more" },
            h("button", {
              class: "btn small",
              type: "button",
              text: w.paused ? tx("Add a notice") : tx("Pause and add a notice"),
              onclick: () => {
                mode = ADD_TEXTS;
                dlg.close();
              },
            }),
            // Until then, what the paused chat shows: the main texts' links, or nothing besides saying so (a language with
            // its own notice or links, named just above, shows those).
            h("span", {
              class: "small muted",
              text: shows.links
                ? tx("Until it is saved, visitors read that the chat is paused, with the widget's links.")
                : shows.noticeIn.length || shows.linksIn.length
                  ? tx("Until it is saved, the other visitors read only that the chat is paused.")
                  : tx("Until it is saved, visitors read only that the chat is paused."),
            }),
          )
        : null;
    const options = [
      option("hide", tx("Hide the chat"), tx("No chat button on your pages (pages loaded from now on, within a minute). A chat already open says it is paused at the next question.")),
      add ? h("div", { class: "choice-box" }, option("notice", tx("Show a notice instead"), noticeHint), add) : option("notice", tx("Show a notice instead"), noticeHint),
    ];
    const id = `pause-msg-${w.id}`;
    const cancel = h("button", { class: "btn", type: "button", text: tx("Cancel"), onclick: () => dlg.close() });
    const act = h("button", {
      class: w.paused ? "btn primary" : "btn danger-solid",
      type: "button",
      text: w.paused ? tx("Save") : tx("Pause"),
      onclick: () => {
        mode = dlg.querySelector("input[name=pause-mode]:checked")?.value ?? "hide";
        dlg.close();
      },
    });
    // Paused already: only what visitors see changes, so what pausing does is not said again. What it means for the
    // team and for answers being written is behind «?»: the choice comes first.
    const intro = w.paused
      ? meanwhile
        ? h("p", { id, class: "notice", text: tx("This widget was paused meanwhile, from another page or by someone else. Choose what visitors see, or Cancel to leave it as it is.") })
        : null
      : helpLine(
          tx("While the widget is paused, the assistant answers nobody. You can resume at any time."),
          tx("New questions are refused at once and reach no AI model (an answer already being written finishes, unless it then needs a tool). Conversations already with a person go on, and the team can still reply in the Inbox, also with Draft with AI."),
          "",
          id,
        );
    const dlg = modal(
      w.paused ? tx("Change what visitors see") : tx("Pause the widget"),
      h(
        "div",
        { class: "confirm" },
        intro,
        h("fieldset", { class: "field" }, h("legend", { text: tx("What visitors see") }), h("div", { class: "choices" }, options)),
        h("div", { class: "row end", style: "margin-top:18px" }, cancel, act),
      ),
      { subtitle: w.name },
    );
    if (intro) dlg.setAttribute("aria-describedby", id);
    dlg.classList.add("narrow");
    // Leaving the page closes the dialog (see modal), which cancels.
    dlg.addEventListener("close", () => resolve(mode));
    // The way to a notice shows only while the notice option is chosen.
    if (add) {
      const follow = () => (add.hidden = dlg.querySelector("input[name=pause-mode]:checked")?.value !== "notice");
      dlg.addEventListener("change", follow);
      follow();
    }
    cancel.focus();
  });
}

/**
 * At the top of an existing widget's form: whether it is paused, with Pause or Resume. `changed(widget)` after a change;
 * `addTexts()` goes to the form's notice (see pauseButton).
 */
function pauseBox(w, changed, addTexts = null) {
  const canWrite = allowed("config:write");
  const box = h("div", { class: "pause-box" });
  const after = (now) => {
    draw(now);
    changed(now);
  };
  // Someone resumed it since this form opened: nothing changes, and the box says who and when (from the audit log,
  // when this role may read it).
  const resumedMeanwhile = async (now) => {
    const [last] = allowed("security:manage")
      ? ((await api("GET", `/audit-log?action=widgets.resume&targetId=${encodeURIComponent(now.id)}&limit=1`).catch(() => null))?.items ?? [])
      : [];
    after(now);
    told(
      last
        ? tx("{0} resumed this widget on {1}, so it is not paused any more: nothing was changed.", last.actor.name ?? last.actor.id ?? "", fmtDate(last.at))
        : tx("Someone resumed this widget meanwhile, so it is not paused any more: nothing was changed."),
    );
  };
  const told = (text) => {
    const note = notice(text);
    note.tabIndex = -1;
    box.prepend(note);
    // The button pressed is gone: the focus goes to what replaced it.
    note.focus();
  };
  const draw = (now) => {
    // The button pressed is replaced: the focus goes to the one in its place (Resume for Pause, and back).
    const had = box.contains(document.activeElement) ? (document.activeElement.dataset.focusKey ?? "pause") : null;
    box.replaceChildren(
      now.paused
        ? h(
            "div",
            { class: "notice warn row", role: "status" },
            h("span", { style: "flex:1;min-width:16rem", text: pauseText(now.paused, false, pausedExtras(now)) }),
            // What visitors see changes without resuming (no moment when questions are taken).
            canWrite
              ? h("button", {
                  class: "btn",
                  type: "button",
                  "data-focus-key": "visitors",
                  text: tx("Change what visitors see"),
                  // As the widget is now, not as the form opened; whilePaused: a resume while the dialog is open wins too.
                  onclick: safely(async () => {
                    const fresh = await api("GET", `/widgets/${now.id}`);
                    if (!fresh.paused) return resumedMeanwhile(fresh);
                    const chosen = await pauseDialog(fresh, Boolean(addTexts));
                    // Add a notice: the notice mode (unless it has it), then the form's Notice.
                    const mode = chosen === ADD_TEXTS ? "notice" : chosen;
                    if (!mode) return;
                    if (mode === fresh.paused.mode) return chosen === ADD_TEXTS ? addTexts() : undefined;
                    try {
                      after(await api("POST", `/widgets/${now.id}/pause`, { mode, whilePaused: true }));
                      if (chosen === ADD_TEXTS) addTexts();
                    } catch (err) {
                      if (err.status !== 409 || err.details?.reason !== "not_paused") throw err;
                      const again = await api("GET", `/widgets/${now.id}`);
                      if (!again.paused) return await resumedMeanwhile(again);
                      // Resumed and paused again since: that pause, as it is.
                      after(again);
                      told(tx("This widget was resumed and paused again meanwhile, so your change was not saved: this is how it is paused now."));
                    }
                  }),
                })
              : null,
            canWrite ? pauseButton(now, after, addTexts, true) : null,
          )
        : canWrite
          ? h("div", { class: "row", style: "margin-bottom:12px" }, h("span", { class: "muted small", style: "flex:1;min-width:min(16rem,100%)", text: tx("The chat is running. Pause it to stop new questions at once.") }), pauseButton(now, after, addTexts, true))
          : "",
    );
    if (had) (box.querySelector(`[data-focus-key="${had}"]`) ?? box.querySelector('[data-focus-key="pause"]'))?.focus();
  };
  draw(w);
  return box;
}

/**
 * A secret shown once, with what it is for and a Copy button. By default a widget's identity secret;
 * other secrets (API keys, webhook signing secrets) pass their own title and text, and `close`: the question asked
 * when its dialog closes (or the page is left) before it was copied, naming what is lost. `close: null` asks nothing:
 * a new widget's identity secret, which nothing signs with yet (Rotate secret makes another one).
 */
export function secretBox(
  secret,
  {
    title = tx("Identity secret (shown once)"),
    text = tx("Store it in your backend only. It signs the user tokens that tell the assistant who is signed in. Never put it in browser code."),
    close = tx("Close without copying the identity secret? It is not shown again."),
  } = {},
) {
  // Until it is copied, leaving it asks `close` (lib/ui.js mayLeave).
  const copy = copyButton(secret);
  const box = h("div", { class: "secret" }, h("strong", { text: title }), h("p", { class: "small muted", text }), h("pre", { text: secret }), copy);
  if (close) {
    box.dataset.uncopied = close;
    copy.addEventListener("copied", () => box.removeAttribute("data-uncopied"));
  }
  return box;
}

/** What a read of a widget deleted meanwhile, or no longer one of the person's sites, says (lib/ui.js readItem). */
const gone = (w) => [
  tx("The widget “{0}” was deleted meanwhile.", w.name),
  tx("The widget “{0}” is no longer available to you: it was deleted, or it is no longer one of your sites.", w.name),
];

/** The widget's code and readiness, once read; not when `signal` (see opener) was aborted meanwhile. */
async function showSnippet(w, signal) {
  const { html } = await readItem(`/widgets/${w.id}/snippet`, ...gone(w));
  if (signal?.aborted) return;
  modal(
    tx("Embed"),
    h(
      "div",
      {},
      h("p", { text: tx("Paste before </body> on any page of an allowed website:") }),
      h("pre", { text: html }),
      copyButton(html),
      h("h3", { class: "rd-heading", text: tx("Readiness check") }),
      readinessBox(w.id),
      h(
        "div",
        { style: "margin-top:14px" },
        disclosure(
          tx("For developers"),
          h("p", { class: "small muted", text: tx("Optional attributes: data-locale, data-position, data-preset (default, institutional, minimal, rounded, mascot), data-accent-color (a color, or \"auto\" for the site's brand color), data-mode, data-z-index, data-z-index-open, data-offset-x and data-offset-y (distance in px from the side and the bottom), data-storage (local, or session to forget the conversation when the tab is closed), data-nonce (CSP nonce for the widget's styles; default: the script's own), data-icon, data-icon-url, data-launcher-label, data-teaser, data-teaser-delay, data-open, data-launcher=\"false\". An attribute on the page wins over the settings saved here. JavaScript API: window.MAiA (open, close, toggle, ask, setContext, identify, on).") }),
        ),
      ),
    ),
    { subtitle: w.name },
  );
}

/** How long the readiness check may take before the save is said without it: ms. */
const CHECK_WAIT = 400;
/**
 * A save said once. The readiness check that may open after it (`check`, showReadinessIfOpen's promise) says it in its
 * first line, with nothing lying over its list, and a screen reader hears that line. Without that window the message at the
 * bottom says `text`. `told`: the message was shown before the check began.
 */
export async function saidOnce(text, check, { told = false } = {}) {
  const say = () => {
    if (!told) toast(text);
    told = true;
  };
  const slow = setTimeout(say, CHECK_WAIT);
  try {
    await check;
  } catch (err) {
    say();
    throw err;
  } finally {
    clearTimeout(slow);
  }
  const line = document.querySelector("dialog[open] .rd-said");
  if (!line) return say();
  if (told) toastText() === text && leaveToast();
  else announce(line.textContent);
}

/**
 * A label whose technical term in brackets, «(z-index)», stays on one line: the line breaks before it, never at its
 * hyphen. `control` keeps the whole text as its name in error messages.
 */
function keepWhole(text, control) {
  control.dataset.label = text;
  const term = text.match(/\([^()\s]*-[^()\s]*\)/);
  if (!term) return text;
  return h("span", {}, text.slice(0, term.index), h("span", { style: "white-space:nowrap", text: term[0] }), text.slice(term.index + term[0].length));
}

const MAX_START_LINKS = 6;
/** Numbers the column headings of the links editors (one per language can be open). */
let linkHeads = 0;

/**
 * A folded part that is not «Advanced settings» (developer notes, a report read on demand), in the same style: one
 * disclosure style in the editors (form.css fm-more, GitHub and Vercel; Bootstrap Italia's collapse).
 */
export function disclosure(title, ...children) {
  return h("details", { class: "fm-more" }, h("summary", {}, h("span", { text: title })), h("div", { class: "fm-more-body" }, ...children));
}

/** Design presets of the widget (theme.preset). */
const PRESETS = () => [
  ["default", tx("Default")],
  ["institutional", tx("Institutional")],
  ["minimal", tx("Minimal")],
  ["rounded", tx("Rounded")],
  ["mascot", tx("Mascot")],
];

/** Icons of a start-screen link (LinkIcon); "" = none chosen, the widget shows the generic link icon. */
const LINK_ICONS = () => [
  ["", tx("Default icon")],
  ["link", tx("Link")],
  ["doc", tx("Document")],
  ["calendar", tx("Calendar")],
  ["user", tx("User")],
  ["alert", tx("Warning")],
  ["phone", tx("Phone")],
  ["mail", tx("E-mail")],
  ["pin", tx("Place")],
];

/** A select of [value, label] pairs; a saved value outside the list is kept as an option, so it is saved back unchanged. */
export function choice(options, current) {
  const known = options.some(([v]) => v === current);
  const sel = h(
    "select",
    {},
    options.map(([v, t]) => h("option", { value: v, text: t })),
    current && !known ? h("option", { value: current, text: current }) : null,
  );
  sel.value = current ?? options[0][0];
  return sel;
}

/** Empty = null (the style's default); 0 is a value. */
const numberOrNull = (input) => (input.value.trim() === "" ? null : Number(input.value));
const textOrNull = (input) => input.value.trim() || null;

/** A select of the languages the widget has an interface for (the server's); a saved value outside the list is kept as an option. */
const localeSelect = (current) => choice([["", tx("Browser language")], ...interfaceLanguages()], current ?? "");

let hintIds = 0;

/** A group whose fields may all be left empty, as its line says (no «(optional)» on each). */
function optionalGroup(title, line, ...content) {
  const el = group(title, line, ...content);
  el.dataset.allOptional = "";
  return el;
}

/**
 * Fields side by side under one name (lib/form.js: a fieldset.fm-group with its legend and a row), with one hint for
 * both, read with each of them.
 */
function pair(legend, hint, ...fields) {
  const id = `widget-hint-${++hintIds}`;
  for (const f of fields) f.fmParts?.control?.setAttribute("aria-describedby", [f.fmParts.control.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
  return h("fieldset", { class: "fm-group" }, h("legend", { text: legend }), row(...fields), h("span", { class: "hint", id, text: hint }));
}

/** A row of fields whose fields are all hidden takes no room: hidden with them (form.css spans a row's other cells). */
function syncRows(root) {
  for (const r of root.querySelectorAll(".fm-row")) {
    // Only a row hidden here is shown again here: one hidden for its own reason (the sign-in fields) stays so.
    if ([...r.children].every((c) => c.hidden)) {
      r.hidden = true;
      r.dataset.empty = "1";
    } else if (r.dataset.empty) {
      r.hidden = false;
      delete r.dataset.empty;
    }
  }
}

/**
 * The acknowledgement of the privacy notice before the first question (1.0.43): on or off, a text per language,
 * after how many days to ask again, and what else waits for it (1.0.46). It is an acknowledgement, not a consent.
 * Fields are named after their place in the API (theme.privacyAck.…), so a refused value is marked where it is.
 */
function privacyAckEditor(initial) {
  // The language alone, lowercase, as every text per language (the API takes pt, not pt-BR; a pt-BR visitor reads pt).
  const languageOf = (v) => v.trim().toLowerCase().split(/[-_]/)[0];
  const enabled = h("input", { type: "checkbox", checked: initial?.enabled === true, name: "theme.privacyAck.enabled" });
  const rows = h("div", { class: "link-rows" });
  const add = h("button", { type: "button", class: "btn", text: tx("Add a language") });
  const row = (lang = "", text = "") => {
    // A row needs its language while the acknowledgement is on (syncShown); its text may stay empty (the built-in one).
    const code = h("input", { id: `ack-field-${++linkHeads}`, value: lang, maxlength: 35, placeholder: tx("e.g. it"), required: enabled.checked });
    const body = h("textarea", { id: `ack-field-${++linkHeads}`, value: text, maxlength: 500, rows: 2, placeholder: tx("I have read the [privacy notice]"), "data-placeholder": "default" });
    const cell = (part, control, name) => h("div", { class: `link-cell ack-${part}` }, h("label", { class: "link-cell-name", for: control.id, text: name }), control);
    // Named after its place in the API, and labelled with its language in error messages.
    const sync = () => {
      const lang = languageOf(code.value);
      body.name = `theme.privacyAck.texts.${lang}`;
      body.dataset.label = lang ? `${tx("Text")} (${lang})` : tx("Text");
    };
    code.addEventListener("input", sync);
    // Shown as it is saved: pt-BR becomes pt when the field is left.
    code.addEventListener("change", () => (code.value = languageOf(code.value)));
    sync();
    const el = h(
      "div",
      { class: "ack-row" },
      cell("lang", code, tx("Language")),
      cell("text", body, tx("Text (optional)")),
      removeCell(tx("Remove language"), () => {
        el.remove();
        rows.dispatchEvent(new Event("change", { bubbles: true }));
      }),
    );
    el.ackValue = () => [languageOf(code.value), body.value.trim()];
    el.ackCode = code;
    return el;
  };
  for (const [lang, text] of Object.entries(initial?.texts ?? {})) rows.append(row(lang, text));
  add.addEventListener("click", () => {
    rows.append(row());
    rows.lastElementChild?.querySelector("input")?.focus();
  });
  // Empty says what it means in the hint (the address or the text changes), not again in a placeholder.
  const reask = h("input", { type: "number", min: 1, max: 3650, value: initial?.reaskDays ?? "", name: "theme.privacyAck.reaskDays" });
  // What else waits for it besides questions, files and requests for a person.
  const beforeBox = (value) => h("input", { type: "checkbox", value, checked: initial?.alsoBefore?.includes(value) === true, name: "theme.privacyAck.alsoBefore" });
  const before = { conversation: beforeBox("conversation"), search: beforeBox("search") };
  const alsoBefore = h(
    "fieldset",
    { class: "field" },
    h("legend", { text: tx("Also ask before") }),
    tick(before.conversation, tx("A new conversation"), tx("Only for other apps that use the API."), tx("The chat itself starts a conversation only with the first question or request for a person, after the acknowledgement.")),
    tick(before.search, tx("A search"), tx("Searches in the chat's Help tab and from your site."), tx("Off: the words searched are kept for the statistics and go to the search service before the visitor confirms.")),
    helpLine(tx("Questions, files and requests for a person always wait for the confirmation; tick these two if they must wait for it too."), tx("Questions, files, requests for a person and messages to them always wait for the acknowledgement.")),
  );
  const textsHint = helpLine(
    tx("One text per language. [Words in brackets] link to the privacy notice."),
    tx("Language codes without the region (it, en, pt…). [words](https://…) link another page, such as the terms of use. A language without a text gets the built-in one. To add a line, for example for minors, paste the whole text approved by your data protection officer."),
  );
  const details = h(
    "div",
    { class: "ack-details" },
    rows,
    h("div", { class: "row" }, add),
    textsHint,
    narrow(field(tx("Ask again after (optional)"), unit(reask, tx("days")), tx("Empty: only when the notice address or the text changes."))),
    alsoBefore,
  );
  const syncShown = () => {
    details.hidden = !enabled.checked;
    // Hidden, a row's language cannot be pointed at: required only while shown.
    for (const r of rows.children) r.ackCode.required = enabled.checked;
  };
  enabled.addEventListener("change", syncShown);
  syncShown();
  return {
    el: h(
      "div",
      {},
      tick(
        enabled,
        tx("Ask visitors to confirm they have read the privacy notice"),
        tx("Before their first question, visitors confirm they have read the privacy notice (not a consent)."),
        tx("Also before a file or a request for a person. Asked once per visitor and widget, and again when the notice address or the text that visitor reads changes. Each conversation records whether it started with the confirmation; the moment a visitor gives it in their browser is not stored on the server. It does not replace the AI notice. Needs the privacy notice address."),
      ),
      details,
    ),
    /** The switch: the notice address is needed while it is on. */
    toggle: enabled,
    /** The language field of a row whose language another row has (pt-BR and pt-PT are both pt), marked: one text would be lost. Else null. */
    listedTwice: () => {
      const seen = new Set();
      for (const r of rows.children) {
        const [lang] = r.ackValue();
        if (!lang) continue;
        if (seen.has(lang)) {
          // Shown even while switched off: the texts are saved all the same.
          details.hidden = false;
          markField(r.ackCode, tx("{0} is listed twice: keep it once.", lang));
          r.ackCode.focus();
          return r.ackCode;
        }
        seen.add(lang);
      }
      return null;
    },
    /**
     * Undefined while never set and left off, so widgets that do not use it stay as they were. A language whose text is
     * left empty is left out, so it gets the built-in text; a text without its language is sent, and refused there.
     */
    value: () => {
      const texts = Object.fromEntries([...rows.children].map((r) => r.ackValue()).filter(([, text]) => text));
      const reaskDays = reask.value ? Number(reask.value) : null;
      const also = Object.entries(before).flatMap(([k, box]) => (box.checked ? [k] : []));
      if (!initial && !enabled.checked && !Object.keys(texts).length && reaskDays === null && !also.length) return undefined;
      // Sent only when set, or set before: a widget saved without it stays as it was.
      return { enabled: enabled.checked, texts, reaskDays, ...(also.length || initial?.alsoBefore ? { alsoBefore: also } : {}) };
    },
  };
}

/** A repeating row's remove button («×», named by `label`), under a blank name so it lines up with the row's fields. */
function removeCell(label, run) {
  return h(
    "div",
    { class: "link-cell link-remove" },
    h("span", { class: "link-cell-name", "aria-hidden": "true", text: "\u00a0" }),
    h("button", { type: "button", class: "btn", text: "×", title: label, "aria-label": label, onclick: run }),
  );
}

/**
 * One row per start-screen link (label, address, optional description, icon); other keys of a saved link are kept.
 * A version's links (`language`) are named under texts.<language>.links and have their own hint.
 */
function linksEditor(initial, { language = null, hint = tx("Up to 6, e.g. your help center or contact form.") } = {}) {
  const prefix = language ? `texts.${language}.links` : "theme.links";
  const rows = h("div", { class: "link-rows" });
  const add = h("button", { type: "button", class: "btn", text: tx("Add link") });
  // Column headings over the rows (Stripe's and GitHub's repeating rows): each field is named by its column, and a
  // placeholder only gives an example. The last cell keeps the remove button's width, so the columns line up. Where the
  // editor is narrow (admin.css .link-box) the headings give way to a label over each field, each link a block of its own
  // (GOV.UK's «add another»).
  const heads = [tx("Label"), tx("Address"), tx("Short description (optional)"), tx("Icon")].map((text) => h("span", { id: `link-head-${++linkHeads}`, text }));
  const head = h("div", { class: "link-row link-head" }, ...heads, h("span", { class: "btn", "aria-hidden": "true", style: "visibility:hidden", text: "×" }));
  const sync = () => {
    add.disabled = rows.children.length >= MAX_START_LINKS;
    head.hidden = !rows.children.length;
  };
  const row = (l = {}) => {
    const named = (i) => ({ "aria-labelledby": heads[i].id });
    const label = h("input", { value: l.label ?? "", maxlength: 60, placeholder: tx("e.g. Contacts"), ...named(0), dir: "auto", lang: language ?? undefined, required: true });
    const url = h("input", { type: "url", value: l.url ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/contacts"), ...named(1), required: true });
    const description = h("input", { value: l.description ?? "", maxlength: 140, placeholder: tx("e.g. Phone numbers and e-mail of the offices"), ...named(2), dir: "auto", lang: language ?? undefined });
    const icon = choice(LINK_ICONS(), l.icon ?? "");
    icon.setAttribute("aria-labelledby", heads[3].id);
    // The field's own label: named by its column all the same (aria-labelledby); a click on it goes to the field.
    const cell = (part, control, i) => {
      control.id = `link-field-${++linkHeads}`;
      return h("div", { class: `link-cell link-${part}` }, h("label", { class: "link-cell-name", for: control.id, text: heads[i].textContent }), control);
    };
    const el = h(
      "div",
      { class: "link-row" },
      cell("label", label, 0),
      cell("url", url, 1),
      cell("desc", description, 2),
      cell("icon", icon, 3),
      removeCell(tx("Remove link"), () => {
        el.remove();
        // A removed link is an unsaved change (the row itself is gone, so the list reports it).
        rows.dispatchEvent(new Event("change", { bubbles: true }));
        sync();
      }),
    );
    // An icon never set stays unset (undefined is left out of the JSON).
    el.linkValue = () => ({ ...l, label: label.value.trim(), url: url.value.trim(), description: description.value.trim() || null, icon: icon.value || (l.icon === undefined ? undefined : null) });
    return el;
  };
  for (const l of initial.slice(0, MAX_START_LINKS)) rows.append(row(l));
  add.addEventListener("click", () => {
    if (rows.children.length < MAX_START_LINKS) rows.append(row());
    sync();
    rows.lastElementChild?.querySelector("input")?.focus();
  });
  sync();
  return {
    el: h(
      "fieldset",
      { class: "box" },
      h("legend", { text: tx("Links on the start screen") }),
      h("div", { class: "link-box" }, head, rows),
      h("div", { class: "row" }, add),
      h("span", { class: "hint" }, hint),
    ),
    /** The labels of the links filled in, for the hint of a version. */
    labels: () => [...rows.children].map((r) => r.linkValue()).filter((l) => l.label || l.url).map((l) => l.label || l.url),
    /**
     * Rows with neither a label nor an address are dropped; half-filled rows reach the API and fail
     * validation there. Each kept row's fields are named after their place in the list (theme.links.N.…), so errors land on them.
     */
    value: () => {
      const kept = [...rows.children].filter((r) => {
        const l = r.linkValue();
        return l.label || l.url;
      });
      kept.forEach((r, i) =>
        r.querySelectorAll("input, select").forEach((el, j) => {
          const part = ["label", "url", "description", "icon"][j];
          el.name = `${prefix}.${i}.${part}`;
          // A version's fields say their language in error messages.
          if (language) {
            const n = i + 1;
            const what = part === "url" ? tx("Start screen link {0}: address", n) : part === "label" ? tx("Start screen link {0}: label", n) : tx("Start screen link {0}", n);
            el.dataset.label = tx("{0} ({1})", what, languageName(language));
          }
        }),
      );
      return kept.map((r) => r.linkValue());
    },
  };
}

/** First choice of the layout variants: nothing saved, the style decides. */
const AS_STYLE = () => ["", tx("As in the style")];

/** Built-in icons of the button and the header (WidgetIcon). */
const BUILT_IN_ICONS = () => [
  ["chat", tx("Chat bubble")],
  ["help", tx("Question mark")],
  ["support", tx("Headset")],
  ["sparkle", tx("Sparkle")],
];
/** Panel backgrounds of the widget (packages/widget/src/styles.ts), light and dark theme. */
const WIDGET_BG = { light: "#ffffff", dark: "#17181b" };
/** A picture frame, for an image at an address the preview cannot show: not a whole https address, or one that fails to load. */
const IMAGE_GLYPH =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 3 3 3-3 5 5"/></svg>';

/** The picture frame in a span of class `cls`. */
const glyph = (cls) => {
  const span = h("span", { class: cls });
  span.innerHTML = IMAGE_GLYPH;
  return span;
};

/**
 * The address of an image on the console's own server (the only images its CSP lets it load), else null. Only a whole
 * address: the widget would read a partial one against the website it is on, not the console.
 */
const ownImage = (raw) => {
  try {
    const u = new URL(raw.trim());
    return u.origin === location.origin ? u.href : null;
  } catch {
    return null;
  }
};

/** Whether the preview shows the image at an address: on the console's own server, or framed from an https site. */
const shownImage = (raw) => !!(ownImage(raw) || otherSiteImage(raw));

/**
 * An image at an address, in a span of class `cls`: the image itself when it is on the console's own server, in a frame
 * of its own (`frame`: caption and slot, lib/previewPicture.js) when it is on an https site, else the picture frame,
 * also when an image of the console's server fails to load (`failed` is told then).
 */
const addressImage = (raw, cls, failed, frame) => {
  const other = otherSiteImage(raw);
  // An address still being typed is not framed: no site is asked for a picture at half an address.
  if (other && frame.typing) return glyph(cls);
  // The welcome page's picture (a height of its own) is as wide as the page, the picture centred in it.
  if (other) return h("span", { class: `${cls} pic`, style: frame.width === "100%" ? "justify-self:stretch" : null }, pictureFrame(other, frame.caption, frame));
  const src = ownImage(raw);
  if (!src) return glyph(cls);
  const span = h("span", { class: `${cls} pic` });
  const img = h("img", { src, alt: "" });
  img.onerror = () => {
    span.classList.remove("pic");
    span.innerHTML = IMAGE_GLYPH;
    failed();
  };
  span.append(img);
  return span;
};

// The widget's built-in icons and text colours (built with the widget), loaded once; null when the bundle is missing.
let lookModule;
const loadLook = () => (lookModule ??= import("/widget/look.js").catch(() => null));

/** The icon choice of a saved theme: the organization logo, an image at an address, or a built-in icon. */
const iconChoice = (t) => (t.icon === "brand" ? "brand" : t.iconUrl ? "url" : (t.icon ?? "chat"));

/**
 * Icon choice, contrast warnings for the accent colour and a preview of the button and the header,
 * kept in step with the form. `value()` gives the theme's icon and iconUrl to save. `mascot`: the installation's
 * mascot pictures (settings' serverDefaults, 1.0.55), which the Mascot style shows where the widget sets none.
 */
function widgetLook(f, t, assistantsList, mascot = null) {
  const logo = currentBrand().logo;
  // The picture fields' examples, which the installation's mascot pictures replace while the Mascot style is chosen.
  const examples = new Map([f.headerIconUrl, f.messageIconUrl, f.welcomeImageUrl].map((el) => [el, el.placeholder]));
  const ratio = (n) => new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 }).format(n);
  const id = () => `widget-hint-${++hintIds}`;
  // Short notes beside the colour (the chat stays readable by itself): what the chat does, with a darker shade in one
  // click that carries white text. Every style writes dark text on a colour white text does not reach 4.5:1 on.
  const textText = h("span");
  const darker = h("button", {
    type: "button",
    class: "btn small",
    text: tx("Use a darker shade"),
    // The focus stays in the colour field while the button is pressed: leaving it folds the field's help to one line,
    // which moved the button up under the pointer, and the press never became a click.
    onmousedown: (e) => e.preventDefault(),
    onclick: () => {
      f.accent.value = shadeForWhite(f.accent.value);
      // As if typed: the preview, the notes and the unsaved mark follow.
      f.accent.dispatchEvent(new Event("input", { bubbles: true }));
      f.accent.focus();
    },
  });
  const textWarn = h("div", { class: "accent-note warn", id: id() }, textText, darker);
  const darkWarn = h("p", { class: "accent-note", id: id() });
  const brandNote = h("p", { id: id() });
  const urlField = field(tx("Image address"), f.iconUrl, tx("A square image at an https:// address."), tx("If it cannot be loaded (for example, the website blocks images from other addresses), the widget shows the built-in icon."));
  const movingField = field(
    tx("Moving image (optional)"),
    f.iconUrlAnimated,
    tx("The same picture in motion, e.g. an animated WebP."),
    tx("Played once, for 5 seconds when the page opens, with the hint and on hover. After a hint has shown in the visit, or the chat has been opened, later pages show the still image, as for visitors who reduce motion."),
  );
  // The header's, the answers' and the start screen's own pictures (1.0.49), whatever the icon: one line under each,
  // the rest behind «?».
  const headerField = field(
    tx("Header image (optional)"),
    f.headerIconUrl,
    tx("In the chat header, in place of the icon."),
    tx("An https:// address of the image in the chat header, in place of the icon above (for example the logo without text). If it cannot be loaded, the header shows the icon above."),
  );
  const messageField = field(
    tx("Image beside the answers (optional)"),
    f.messageIconUrl,
    tx("A small round image beside each answer of the assistant."),
    tx("An https:// address of a small round image shown beside each answer of the assistant, not beside the replies of a person. If it cannot be loaded, the answers show without it."),
  );
  const welcomeField = field(
    tx("Picture in the welcome message (optional)"),
    f.welcomeImageUrl,
    tx("Above the greeting on the start screen."),
    tx("An https:// address of a still picture shown above the greeting on the start screen (for example the mascot, square, shown at most 96 px high). If it cannot be loaded, the start screen shows without it."),
  );
  const shapeField = field(tx("Button shape"), f.launcherShape);
  const labelModeField = field(tx("Show button text"), f.launcherLabelMode, tx("On hover and focus: keeps only the button visible until the pointer rests on it."));
  const labelHelp = h("span");
  const stage = h("div", { class: "wl", "aria-hidden": "true" });
  const caption = h("p", { class: "small muted", text: tx("The image at the address is not shown in this preview.") });
  // The language the preview shows (previewIn): the main texts until a language's tab is open in Texts for visitors.
  const shownIn = h("p", { class: "small muted", hidden: true });
  let previewLanguage = { code: () => null, text: () => undefined };
  let look = null;
  // The picture addresses the preview may frame from their sites: those the form opened with, then each one 600 ms after
  // its last key, or when its field is left. Until then the preview shows the picture frame there.
  const addressFields = [f.iconUrl, f.headerIconUrl, f.messageIconUrl, f.welcomeImageUrl];
  const settled = new Map(addressFields.map((el) => [el, el.value.trim()]));
  const typing = (el) => !!el.value.trim() && el.value.trim() !== settled.get(el);
  let settleTimer = 0;
  const settle = (el) => {
    clearTimeout(settleTimer);
    if (settled.get(el) === el.value.trim()) return;
    settled.set(el, el.value.trim());
    update();
  };
  for (const el of addressFields) {
    el.addEventListener("input", () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => settle(el), 600);
    });
    el.addEventListener("change", () => settle(el));
  }

  function update() {
    const choice = f.icon.value;
    const accent = f.accent.value;
    const preset = f.preset.value;
    const mode = f.mode.value;
    // The Mascot style (1.0.55): the installation's pictures where the widget sets none of its own, as the widget shows
    // them; the empty fields say which.
    const m = preset === "mascot" ? (mascot ?? {}) : {};
    for (const [el, url] of [
      [f.headerIconUrl, m.header],
      [f.messageIconUrl, m.message],
      [f.welcomeImageUrl, m.welcome],
    ]) {
      el.placeholder = url || examples.get(el);
      if (url) el.dataset.placeholder = "default";
      else delete el.dataset.placeholder;
    }
    // The colours the widget will use: the Institutional and Mascot styles darken the accent only where neither white nor
    // dark text reaches 4.5:1 (their header is in it).
    const solid = preset === "institutional" || preset === "mascot";
    const used = solid && look ? look.accessibleAccent(accent) : accent;
    const text = look ? look.contrastText(used) : contrast(used, "#ffffff") >= 4.5 ? "#ffffff" : "#000000";

    // White text on the accent is the same ratio as the accent on the white panel.
    const onWhite = contrast(accent, WIDGET_BG.light);
    textWarn.hidden = solid || onWhite >= 4.5;
    textText.textContent = tx("White text on this color reaches only {0}:1, so the chat writes dark text on it.", ratio(onWhite));
    // Dark theme: text in the accent is made lighter by the widget; outlines and highlights need 3:1 (WCAG non-text contrast).
    const onDark = contrast(used, WIDGET_BG.dark);
    darkWarn.hidden = mode === "light" || onDark >= 3;
    darkWarn.textContent = tx("On the dark theme the chat draws links, outlines and highlights in a lighter shade of this color ({0}:1 as it is), so they stay visible.", ratio(onDark));
    // Read with the field's own hint, after it.
    const fieldHint = (f.accent.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && id !== textWarn.id && id !== darkWarn.id);
    const described = [...fieldHint, ...[textWarn, darkWarn].filter((p) => !p.hidden).map((p) => p.id)].join(" ");
    if (described) f.accent.setAttribute("aria-describedby", described);
    else f.accent.removeAttribute("aria-describedby");

    urlField.hidden = choice !== "url";
    f.iconUrl.required = choice === "url";
    // A moving image stands in for a still one only.
    movingField.hidden = choice !== "url" && choice !== "brand";
    const headerUrl = f.headerIconUrl.value.trim() || m.header || "";
    const answersUrl = f.messageIconUrl.value.trim() || m.message || "";
    const welcomeUrl = f.welcomeImageUrl.value.trim() || m.welcome || "";
    const header = !!headerUrl;
    const answers = !!answersUrl;
    // The start screen's picture belongs to the welcome page only.
    const hero = f.welcomeStyle.value === "hero";
    welcomeField.hidden = !hero;
    const greeting = hero && !!welcomeUrl;
    // Said only for an image the preview cannot show: not a whole https address (or one on this server), or one of this
    // server that fails. One on an https site shows in a frame of its own, which shows the picture frame if it fails.
    const framed = () => (caption.hidden = false);
    // The mascot's own button picture where the icon chosen draws none (a built-in icon, or the logo without one).
    const mascotButton = !!m.button && !(choice === "url" || (choice === "brand" && logo));
    caption.hidden = ![choice === "url" && f.iconUrl.value, mascotButton && m.button, header && headerUrl, answers && answersUrl, greeting && welcomeUrl].some(
      (url) => url && !shownImage(url),
    );
    brandNote.hidden = choice !== "brand";
    brandNote.className = logo ? "small muted" : "notice warn small";
    brandNote.textContent = logo
      ? tx("The logo set in Settings → Console look. This server provides it to the widget, so there is nothing to publish elsewhere. A new logo reaches the widget within a few minutes.")
      : tx("No logo in Settings yet, so the widget shows the chat bubble.");
    if (choice === "brand") f.icon.setAttribute("aria-describedby", brandNote.id);
    else f.icon.removeAttribute("aria-describedby");

    // Preview: the header avatar and the floating button, drawn as the widget draws them.
    const image = (choice === "brand" && logo) || choice === "url" || mascotButton;
    // The colours behind the pictures: the header's, the chat's and the button's (admin.css .wl-head, .wl-chat, .wl-launcher).
    const headBg = solid ? used : mode === "dark" ? WIDGET_BG.dark : WIDGET_BG.light;
    const chatBg = mode === "dark" ? WIDGET_BG.dark : WIDGET_BG.light;
    // `slot`: where the picture goes, for one framed from an https site (pictureFrame's size, corners and colour).
    const picture = (size, slot) => {
      const url = mascotButton ? m.button : choice === "url" ? f.iconUrl.value : "";
      const other = url && otherSiteImage(url);
      if (other && !mascotButton && typing(f.iconUrl)) return glyph("wl-icon");
      if (other) return pictureFrame(other, tx("Icon"), { size, radius: "var(--radius-small)", ...slot });
      // The logo, or an image at an address on the console's own server; any other is a frame (below).
      const src = mascotButton ? ownImage(m.button) : choice === "brand" ? logo : choice === "url" ? ownImage(f.iconUrl.value) : null;
      if (src) {
        // A logo that is not square shows whole inside the ring, its corners on the inner circle, as in the widget.
        const img = h("img", { src, alt: "", width: size, height: size });
        img.onload = () => {
          const m = Math.min(img.naturalWidth, img.naturalHeight) / Math.max(img.naturalWidth, img.naturalHeight);
          img.classList.toggle("fit", m < 0.95);
          img.style.setProperty("--wl-fit", (1 / Math.hypot(1, m)).toFixed(3));
        };
        // An image at an address that does not load is a frame; the logo is drawn as before.
        if (choice === "url" || mascotButton)
          img.onerror = () => {
            img.replaceWith(glyph("wl-icon"));
            framed();
          };
        return img;
      }
      if (choice === "url" || mascotButton) return glyph("wl-icon");
      const span = h("span", { class: "wl-icon" });
      // Unknown names (and "brand" without a logo) are the chat bubble in the widget too.
      span.innerHTML = look?.iconSvg(choice, size) ?? "";
      return span;
    };
    // The texts that language's visitors read: its own, else the main ones.
    const code = previewLanguage.code();
    shownIn.hidden = !code;
    shownIn.textContent = code ? tx("Texts: {0}", languageName(code)) : "";
    const own = (key, input) => (code ? previewLanguage.text(key) : undefined) ?? input.value;
    const rawLabel = own("launcherLabel", f.launcherLabel);
    const intro = !!own("intro", f.intro).trim();
    const label = look ? look.shortLabel(rawLabel) : rawLabel.trim();
    const name = assistantsList.find((a) => a.id === f.assistantId.value)?.name || tx("Assistant");
    // The button's style: without one, a pill with the button text, else round. A pill or a bubble without text shows the built-in name.
    // With the Mascot style, a picture on the button: that picture with the text beside it, 64 px (as the widget draws it).
    const pictured = preset === "mascot" && !!image;
    f.launcherStyle.options[0].textContent = pictured ? tx("As in the style") : tx("Round or pill");
    f.launcherSize.options[0].textContent = pictured ? tx("As in the style") : tx("Standard (56 px)");
    const style = f.launcherStyle.value || (pictured ? "avatar-capsule" : label ? "pill" : "icon");
    // What the button text does, and the shape, for the style chosen (a picture is always round).
    const picturing = style === "avatar" || style === "avatar-capsule";
    shapeField.hidden = picturing;
    labelModeField.hidden = style !== "pill" && style !== "avatar-capsule";
    labelHelp.textContent =
      style === "avatar-capsule"
        ? tx("Shown beside the picture, on one line, e.g. \"Ask us\". On a narrow screen only the picture shows.")
        : f.launcherStyle.value === "icon" || style === "avatar"
          ? tx("Not shown on a round button or a picture: it names the button for screen readers, e.g. \"Ask us\".")
          : tx("Shown next to the icon, e.g. \"Ask us\". Makes the button easier to notice.");
    const words = f.launcherLabelMode.value !== "hover" && (style === "pill" || style === "avatar-capsule") ? label || tx("Virtual assistant") : "";
    const iconSize = style === "avatar" || style === "avatar-capsule" ? (image ? 56 : 30) : words ? 22 : 30;
    // On the button: the picture fills a round one (avatar, avatar-capsule's disc), else sits at its size on the colour.
    const round = { width: "var(--wl-size,56px)", radius: "50%", bg: used };
    const button = h(
      "div",
      // Beside the picture, the text is on the page's side: on its right in the bottom left corner.
      { class: `wl-launcher ${!words && style === "pill" ? "icon" : style}${f.launcherShape.value === "square" && !picturing ? " square" : ""}${image ? " img" : ""}${f.position.value === "bottom-left" ? " left" : ""}` },
      style === "avatar-capsule" ? h("span", { class: "wl-disc" }, picture(iconSize, round)) : picture(iconSize, style === "avatar" ? round : { bg: used }),
      words ? h("span", { class: "wl-words", text: words }) : null,
    );
    stage.style.cssText = `--wl-accent:${used};--wl-text:${text};--wl-size:${f.launcherSize.value || (pictured ? 64 : 56)}px`;
    const told = f.aiNotice.value;
    const parts = [
      h(
        "div",
        { class: `wl-head${mode === "dark" ? " dark" : ""}${solid ? " solid" : ""}` },
        header
          ? addressImage(headerUrl, "wl-avatar img own", framed, { caption: tx("Header image"), size: 34, radius: "var(--radius-small)", bg: headBg, typing: typing(f.headerIconUrl) })
          : h("span", { class: `wl-avatar${image ? " img" : ""}` }, picture(image ? 28 : 18, { bg: headBg })),
        // The name on up to two lines, as the chat's own header shows it, after the AI tag where the notice is not shown.
        h("span", { class: "wl-name", style: `white-space:normal;display:-webkit-box;-webkit-line-clamp:${told === "off" ? 3 : 2};-webkit-box-orient:vertical;overflow-wrap:anywhere` }, told === "off" ? h("span", { class: "wl-tag", text: tx("AI") }) : null, name),
      ),
      // The start of the conversation: the greeting and the introduction as messages, or the welcome page. A picture at
      // an address the preview cannot show, or one of this server that fails to load, is a frame.
      // The AI notice is one short line, under the greeting or under the input box (theme.aiNotice).
      h(
        "div",
        { class: `wl-chat${mode === "dark" ? " dark" : ""}` },
        ...(hero ? heroStart() : [bubbleStart()]),
        h("div", { class: "wl-ask" }, h("span", { class: "wl-box" }), told === "always" ? toldLine() : null),
      ),
      button,
    ];
    stage.replaceChildren(...parts.filter(Boolean));

    function answerIcon() {
      return f.messageAvatar.value === "hide"
        ? null
        : answers
          ? addressImage(answersUrl, "wl-answer-icon", framed, { caption: tx("Image beside the answers"), size: 28, radius: "50%", bg: chatBg, typing: typing(f.messageIconUrl) })
          : h("span", { class: "wl-answer-icon" }, picture(16, { bg: chatBg }));
    }
    function toldLine() {
      return h("span", { class: "wl-told" }, h("i"));
    }
    function bubbleStart() {
      const avatar = answerIcon();
      return h(
        "div",
        { class: "wl-answer" },
        avatar,
        h("span", { class: "wl-bubbles" }, h("span", { class: "wl-bubble" }, h("i")), intro ? h("span", { class: "wl-bubble" }, h("i"), h("i")) : null, told === "start" ? toldLine() : null),
      );
    }
    // The welcome page, then the first answer, where the picture beside the answers shows.
    function heroStart() {
      return [
        h(
          "div",
          { class: "wl-hero" },
          greeting
            ? addressImage(welcomeUrl, "wl-welcome", framed, { caption: tx("Picture in the welcome message"), width: "100%", height: "48px", bg: chatBg, typing: typing(f.welcomeImageUrl) })
            : null,
          h("span", { class: "wl-lines wl-title" }, h("i")),
          intro ? h("span", { class: "wl-lines" }, h("i"), h("i")) : null,
          told === "start" ? toldLine() : null,
        ),
        h("div", { class: "wl-answer" }, answerIcon(), h("span", { class: "wl-bubbles" }, h("span", { class: "wl-bubble" }, h("i"), h("i")))),
      ];
    }
  }
  // Choosing the Mascot style starts the chat on the welcome page, where its character shows (it can be changed back).
  // Leaving the style puts back the start it replaced, unless the start was chosen by hand meanwhile: trying the style
  // saves no start nobody chose.
  let startBefore = null;
  let switching = false;
  const setStart = (value) => {
    switching = true;
    f.welcomeStyle.value = value;
    f.welcomeStyle.dispatchEvent(new Event("change", { bubbles: true }));
    switching = false;
  };
  f.welcomeStyle.addEventListener("change", () => {
    if (!switching) startBefore = null;
  });
  f.preset.addEventListener("change", () => {
    if (f.preset.value !== "mascot") {
      if (startBefore !== null) setStart(startBefore);
      startBefore = null;
      return;
    }
    if (f.welcomeStyle.value === "hero" || !(f.welcomeImageUrl.value.trim() || mascot?.welcome)) return;
    startBefore = f.welcomeStyle.value;
    setStart("hero");
  });
  for (const el of [f.icon, f.preset, f.mode, f.launcherShape, f.launcherStyle, f.launcherSize, f.launcherLabelMode, f.position, f.assistantId, f.welcomeStyle, f.messageAvatar, f.aiNotice]) el.addEventListener("change", update);
  for (const el of [f.accent, f.iconUrl, f.launcherLabel, f.headerIconUrl, f.messageIconUrl, f.welcomeImageUrl, f.intro]) el.addEventListener("input", update);
  update();
  loadLook().then((m) => {
    look = m;
    update();
  });

  // The icon's field says, under it, where the organization logo comes from (it is part of the field, so the controls of
  // its row stay level).
  const iconField = field(tx("Icon"), f.icon);
  iconField.append(brandNote);
  return {
    warnings: [textWarn, darkWarn],
    /** The button's basics: its style and the icon or picture on it (an image's address when it is one). */
    button: [
      row(
        field(
          tx("Button style"),
          f.launcherStyle,
          null,
          tx("Round or pill: a pill with the button text when there is one, otherwise round. Picture: the icon or image fills a round button with a ring in the accent color. Picture with text: the button text in a bubble beside it. Without button text, a pill or a bubble shows the built-in name in the visitor's language."),
        ),
        iconField,
      ),
      urlField,
    ],
    /** The rest of the button, rarely changed: its size, its shape, a moving picture. */
    buttonMore: [row(field(tx("Button size"), f.launcherSize), shapeField), movingField],
    /** The button's text and when it shows. */
    label: [row(field(tx("Button text (optional)"), f.launcherLabel, labelHelp), labelModeField)],
    /** The chat's own pictures: header, answers, start screen. */
    images: [headerField, messageField, welcomeField],
    /** The live preview of the button and the header; min-width 0 keeps it to its column (nothing in it widens the column). */
    preview: h("div", { class: "wl-preview", style: "min-width:0" }, shownIn, stage, caption),
    /** The preview in a language: `code()` the language whose texts it shows (null: the main ones), `text(key)` its own. */
    previewIn: (language) => {
      previewLanguage = language;
      update();
    },
    refresh: () => update(),
    /** An image at an address keeps the saved built-in icon, shown when the image cannot be loaded. A moving image only with a still one. */
    value: () => {
      const choice = f.icon.value;
      const iconUrlAnimated = choice === "url" || choice === "brand" ? (textOrNull(f.iconUrlAnimated) ?? undefined) : undefined;
      if (choice !== "url") return { icon: choice, iconUrl: null, iconUrlAnimated };
      return { icon: t.icon && t.icon !== "brand" ? t.icon : "chat", iconUrl: textOrNull(f.iconUrl), iconUrlAnimated };
    },
  };
}

/**
 * The texts of the question at the first close (1.0.55), in the widget's language, folded: most keep the built-in ones.
 * Their versions in other languages are under the texts for visitors.
 */
function keepAskTexts(f) {
  const fold = h(
    "details",
    { class: "fm-more" },
    h("summary", {}, h("span", { text: tx("Texts of the question") })),
    h(
      "div",
      { class: "fm-more-body" },
      field(tx("Question"), f.keepAskQuestion, tx("{n} stands for the days kept.")),
      field(tx("Line under the question"), f.keepAskText, tx("Keep the advice to choose Yes only on one's own device.")),
      row(field(tx("Yes button"), f.keepAskYes), field(tx("No button"), f.keepAskNo, tx("With a request left for the team, No deletes nothing: the conversation stays in the open tab."))),
      field(tx("Line when it replaces the conversation kept before"), f.keepAskReplaces),
      h("span", { class: "hint", text: tx("Empty: the built-in texts, in the visitor's language. The line on the server's own keeping and the privacy notice's link always follow. Other languages: under Texts for visitors.") }),
    ),
  );
  fold.addEventListener("invalid", () => (fold.open = true), true);
  return fold;
}

/** What the hint of a version's field says when the main text is empty and visitors read a built-in one. */
const BUILT_IN = () => tx("Main text: the built-in one, in the visitor's language.");

/**
 * The widget's texts in other languages: the language bar over the main texts (`main`), a tab per version with
 * the same texts, and the notes for Save. Fields are named after their place in the API (texts.<language>.…).
 */
function widgetTexts(f, w, assistantsList, main, onSelect = null) {
  const saved = w?.texts ?? {};
  const version = (code) => {
    const s = saved[code] ?? {};
    // A text of the version, with the main field it stands for; addresses are not texts a version must have.
    const text = (key, label, mainInput, { max, area = false, address = false, builtIn = null, counts } = {}) => {
      const control = area
        ? h("textarea", { value: s[key] ?? "", maxlength: max, rows: 2 })
        : h("input", { value: s[key] ?? "", ...(address ? { type: "url", placeholder: mainInput.placeholder } : { maxlength: max }) });
      return versionField(code, {
        label,
        control,
        path: `texts.${code}.${key}`,
        value: () => control.value.trim() || undefined,
        main: () => mainInput.value.trim(),
        builtIn,
        ...(address ? { lead: tx("Main address:"), none: tx("Main address: none."), counts: () => false } : { counts }),
      });
    };
    const signedIn = () => f.access.value === "signed-in";
    // The question at the first close (1.0.55): its texts matter only while visitors are asked.
    const asks = () => f.storage.value === "session" && f.keep.checked && f.keepAsk.checked;
    const askText = (key, label, max, area = false) =>
      text(key, label, f[key], { max, area, builtIn: BUILT_IN(), counts: () => asks() && !!f[key].value.trim() });
    const fields = {
      launcherLabel: text("launcherLabel", tx("Button text"), f.launcherLabel, { max: 40 }),
      teaser: text("teaser", tx("Hint message"), f.teaser, { max: 140 }),
      subtitle: text("subtitle", tx("Subtitle"), f.subtitle, { max: 80 }),
      intro: text("intro", tx("Second message after the greeting"), f.intro, { max: 300, area: true }),
      suggestionsTitle: text("suggestionsTitle", tx("Heading of the suggested questions"), f.suggestionsTitle, { max: 60, builtIn: BUILT_IN() }),
      linksTitle: text("linksTitle", tx("Heading of the links"), f.linksTitle, { max: 60, builtIn: BUILT_IN() }),
      notice: text("notice", tx("Notice"), f.notice, { max: 200 }),
      noticeUrl: text("noticeUrl", tx("Notice link (optional)"), f.noticeUrl, { address: true }),
      privacyUrl: text("privacyUrl", tx("Privacy notice (optional)"), f.privacyUrl, { address: true }),
      humanNotice: text("humanNotice", tx("Line while a person answers"), f.humanNotice, { max: 200, builtIn: BUILT_IN() }),
      signInUrl: text("signInUrl", tx("Sign-in page address"), f.signInUrl, { address: true }),
      signInMessage: text("signInMessage", tx("Message for visitors who are not signed in"), f.signInMessage, { max: 200, builtIn: BUILT_IN(), counts: () => signedIn() && !!f.signInMessage.value.trim() }),
      keepAskQuestion: askText("keepAskQuestion", tx("Question"), 140),
      keepAskText: askText("keepAskText", tx("Line under the question"), 300, true),
      keepAskYes: askText("keepAskYes", tx("Yes button"), 40),
      keepAskNo: askText("keepAskNo", tx("No button"), 40),
      keepAskReplaces: askText("keepAskReplaces", tx("Line when it replaces the conversation kept before"), 140),
    };
    // Links: the version's list replaces the main one; empty, the main links are shown.
    const linkHint = h("span", {});
    const linkList = linksEditor(s.links ?? [], { language: code, hint: linkHint });
    fields.links = {
      value: () => {
        const links = linkList.value();
        return links.length ? links : undefined;
      },
      missing: () => f.links.labels().length > 0 && !linkList.labels().length,
      refresh: () => {
        const labels = f.links.labels();
        linkHint.textContent = labels.length ? tx("Empty: the main links are shown ({0}).", labels.join(", ")) : tx("Main links: none.");
      },
    };
    const signIn = row(fields.signInUrl.el, fields.signInMessage.el);
    const keepAsk = h(
      "fieldset",
      { class: "fm-group" },
      h("legend", { text: tx("Question at the first close") }),
      fields.keepAskQuestion.el,
      fields.keepAskText.el,
      row(fields.keepAskYes.el, fields.keepAskNo.el),
      fields.keepAskReplaces.el,
    );
    return {
      el: [
        row(fields.launcherLabel.el, fields.teaser.el),
        fields.subtitle.el,
        fields.intro.el,
        row(fields.suggestionsTitle.el, fields.linksTitle.el),
        row(fields.notice.el, fields.noticeUrl.el),
        fields.privacyUrl.el,
        fields.humanNotice.el,
        linkList.el,
        signIn,
        keepAsk,
      ],
      missing: () => Object.values(fields).filter((x) => x.missing()).length,
      onScreen: () => showsWidgetTexts(versionValue(s, fields)),
      refresh: (lang) => {
        for (const x of Object.values(fields)) x.refresh(lang);
        // As in the main texts: the sign-in texts matter only for a widget for signed-in people.
        signIn.hidden = !signedIn();
        keepAsk.hidden = !asks();
      },
      value: () => versionValue(s, fields),
    };
  };
  const bar = languageBar({
    legend: tx("Texts for visitors"),
    main,
    codes: Object.keys(saved),
    mainLanguage: () => f.locale.value || null,
    version,
    onSelect,
  });
  /** What to check before saving, in the form as it is now (the readiness check says the same of what is saved, as advice). */
  const notes = () => {
    const lang = f.locale.value || null;
    const versions = bar.versions();
    const assistant = assistantsList.find((a) => a.id === f.assistantId.value);
    const out = [];
    if (!lang && ([...versions.values()].some((v) => v.onScreen()) || Object.values(assistant?.texts ?? {}).some(showsAssistantTexts))) out.push(tx("Choose the Default UI language: with texts in other languages, “auto” cannot say which language the main texts are in."));
    if (lang && versions.has(lang)) out.push(tx("{0} is the language of the main texts, so its own texts are not used.", languageName(lang)));
    out.push(...versionNotes([...versions].filter(([code]) => code !== lang)));
    // The assistant's main texts in another language, and no version in this widget's: they show under its interface.
    const W = lang ?? installationLanguage();
    const A = assistant?.mainLanguage;
    if (A && W && A !== W && !showsAssistantTexts(assistant.texts?.[W])) out.push(tx("The assistant's texts are in {0} and it has none in {1}: this widget shows them in {0}.", languageName(A), languageName(W)));
    return out;
  };
  return { bar, notes };
}

/** The button styles that are a picture: absent, they show the hint message on hover (1.0.52). */
const PICTURES = ["avatar", "avatar-capsule"];

function widgetForm(w, assistantsList, done, settings = null, section = null) {
  const canWrite = allowed("config:write");
  const t = w?.theme ?? {};
  // What an empty budget means: the Settings value, else the server's default (null = no limit).
  const shared = settings ? sharedLimit(settings) : undefined;
  const f = {
    name: h("input", { value: w?.name ?? "", required: true, maxlength: 100 }),
    assistantId: namesSelect(h("select", {}, assistantsList.map((a) => h("option", { value: a.id, text: a.name })))),
    // Not marked optional: it may be saved empty, but the chat then shows nowhere (a warning under it says so).
    origins: h("textarea", { value: (w?.allowedOrigins ?? [location.origin]).join("\n"), rows: 3, "data-optional-unmarked": "empty: the chat shows on no site" }),
    access: choice([["everyone", tx("All visitors")], ["signed-in", tx("Only people signed in to the site")]], w?.access ?? "everyone"),
    signInUrl: h("input", { type: "url", value: w?.signInUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/login") }),
    signInMessage: h("input", { value: w?.signInMessage ?? "", maxlength: 200, placeholder: tx("To use the assistant, sign in to the site."), "data-placeholder": "default" }),
    preset: choice(PRESETS(), t.preset ?? "default"),
    accent: h("input", { type: "color", value: t.accentColor ?? "#0b7f86" }),
    mode: choice(Object.entries(THEMES()), t.mode ?? "auto"),
    position: choice([["bottom-right", tx("Bottom right")], ["bottom-left", tx("Bottom left")]], t.position ?? "bottom-right"),
    radius: h("input", { type: "number", min: 0, max: 24, value: String(t.radius ?? 16), required: true }),
    font: choice(
      [
        ["", tx("As in the style")],
        ["site", tx("As on the site")],
        ["system", tx("The device's own font")],
        ["custom", tx("Other fonts")],
      ],
      t.font && t.font !== "preset" ? t.font : "",
    ),
    fontStack: h("input", { value: t.fontStack ?? "", maxlength: 200, placeholder: tx("e.g. {0}", "\"Titillium Web\", Arial") }),
    textSize: choice(
      [
        ["small", tx("Small")],
        ["", tx("Normal")],
        ["large", tx("Large")],
        ["xlarge", tx("Extra large")],
      ],
      t.textSize && t.textSize !== "normal" ? t.textSize : "",
    ),
    feedbackStyle: choice([AS_STYLE(), ["icons", tx("Icons")], ["text", tx("Text")]], t.feedbackStyle ?? ""),
    messageMeta: choice([AS_STYLE(), ["none", tx("Time only")], ["name-time", tx("Name and time")]], t.messageMeta ?? ""),
    messageMetaShow: choice([["", tx("On hover or tap")], ["always", tx("Always")]], t.messageMetaShow === "always" ? "always" : ""),
    messageAvatar: choice([["", tx("Show")], ["hide", tx("Hide")]], t.messageAvatar === "hide" ? "hide" : ""),
    // The style the widget shows: the API gives it also for widgets saved without one (with a picture, the welcome page),
    // and Save sends the one chosen, so a picture left in the hidden field never brings the welcome page back.
    welcomeStyle: choice([["bubble", tx("Welcome message")], ["hero", tx("Welcome page")]], t.welcomeStyle === "hero" ? "hero" : "bubble"),
    // Empty: the widget's default, a new conversation (1.0.54; asking until 1.0.53). A widget saved with "new" shows it
    // and keeps it: its own choice, which a later default does not change. Both are named for what they do; the hint
    // under the field says which of them follows the default (resumeField).
    resumeConversation: choice(
      [
        ["", tx("New conversation")],
        ...(t.resumeConversation === "new" ? [["new", tx("New conversation, always")]] : []),
        ["ask", tx("Ask whether to continue")],
        ["continue", tx("Continue the conversation")],
      ],
      ["new", "ask", "continue"].includes(t.resumeConversation) ? t.resumeConversation : "",
    ),
    // Empty: the widget's default, 30 minutes.
    resumeAfterMinutes: h("input", { type: "number", min: 0, max: 1440, step: 1, placeholder: "30", "data-placeholder": "default", value: t.resumeAfterMinutes == null ? "" : String(t.resumeAfterMinutes) }),
    sections: choice([AS_STYLE(), ["true", tx("Yes")], ["false", tx("No")]], typeof t.sections === "boolean" ? String(t.sections) : ""),
    icon: choice([...BUILT_IN_ICONS(), ["brand", tx("Organization logo")], ["url", tx("Image at an address")]], iconChoice(t)),
    launcherShape: choice([AS_STYLE(), ["circle", tx("Round")], ["square", tx("Square")]], t.launcherShape ?? ""),
    iconUrl: h("input", { type: "url", value: t.iconUrl ?? "", placeholder: "https://…/logo.svg" }),
    launcherLabel: h("input", { value: t.launcherLabel ?? "", maxlength: 40 }),
    launcherStyle: choice(
      [
        ["", tx("Round or pill")],
        ["icon", tx("Round")],
        ["pill", tx("Pill with text")],
        ["avatar", tx("Picture")],
        ["avatar-capsule", tx("Picture with text")],
      ],
      t.launcherStyle ?? "",
    ),
    launcherLabelMode: choice([["", tx("Always")], ["hover", tx("On hover and focus")]], t.launcherLabelMode === "hover" ? "hover" : ""),
    launcherSize: choice([["", tx("Standard (56 px)")], ["64", tx("Large (64 px)")], ["72", tx("Extra large (72 px)")]], t.launcherSize ? String(t.launcherSize) : ""),
    iconUrlAnimated: h("input", { type: "url", value: t.iconUrlAnimated ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/avatar.webp") }),
    headerIconUrl: h("input", { type: "url", value: t.headerIconUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/logo.svg") }),
    messageIconUrl: h("input", { type: "url", value: t.messageIconUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/logo-64.png") }),
    welcomeImageUrl: h("input", { type: "url", value: t.welcomeImageUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/welcome-320.png") }),
    teaser: h("input", { value: t.teaser ?? "", maxlength: 140 }),
    teaserDelay: h("input", { type: "number", min: 0, max: 120, value: String(t.teaserDelay ?? 8), required: true }),
    teaserMode: choice([["", tx("Once per visit")], ["rotate", tx("With the suggested questions")]], t.teaserMode === "rotate" ? "rotate" : ""),
    // Absent: on for a picture button (1.0.52), off for the others.
    teaserOnHover: h("input", { type: "checkbox", checked: t.teaserOnHover ?? PICTURES.includes(t.launcherStyle) }),
    teaserPlacement: choice([["", tx("Above the button")], ["beside", tx("Beside the button")]], t.teaserPlacement === "beside" ? "beside" : ""),
    teaserClosable: h("input", { type: "checkbox", checked: t.teaserClosable !== false }),
    zIndex: h("input", { type: "number", min: 0, max: 2147483647, value: t.zIndex ?? "" }),
    zIndexOpen: h("input", { type: "number", min: 0, max: 2147483647, value: t.zIndexOpen ?? "" }),
    offsetX: h("input", { type: "number", min: 0, max: 400, value: t.offsetX ?? "" }),
    offsetY: h("input", { type: "number", min: 0, max: 400, value: t.offsetY ?? "" }),
    subtitle: h("input", { value: t.subtitle ?? "", maxlength: 80 }),
    intro: h("textarea", { value: t.intro ?? "", maxlength: 300, rows: 2 }),
    suggestionsTitle: h("input", { value: t.suggestionsTitle ?? "", maxlength: 60, placeholder: tx("Frequently asked questions"), "data-placeholder": "default" }),
    // The widget's built-in title by the organization's sector (1.0.55); unknown (settings not readable here): as before.
    linksTitle: h("input", { value: t.linksTitle ?? "", maxlength: 60, placeholder: settings && settings.sector !== "public" ? tx("Useful links") : tx("Online services"), "data-placeholder": "default" }),
    notice: h("input", { value: t.notice ?? "", maxlength: 200 }),
    noticeUrl: h("input", { type: "url", value: t.noticeUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/news") }),
    privacyUrl: h("input", { type: "url", value: t.privacyUrl ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/privacy") }),
    // Where the AI notice shows (1.0.56): a new widget starts as the API makes it (not shown), one saved before it has it under the box.
    aiNotice: choice(
      [
        ["start", tx("At the start of the conversation")],
        ["always", tx("Always, under the input box")],
        ["off", tx("Not shown")],
      ],
      t.aiNotice ?? (w ? "always" : "off"),
    ),
    // Empty: the widget's built-in line in the visitor's language (the placeholder shows it in the console's).
    humanNotice: h("input", { value: t.humanNotice ?? "", maxlength: 200, placeholder: tx("A person from the team is answering you, not the AI."), "data-placeholder": "default" }),
    links: linksEditor(t.links ?? []),
    privacyAck: privacyAckEditor(t.privacyAck),
    // A new widget speaks the installation's language (the API's default stays "auto").
    locale: localeSelect(w ? w.defaultLocale : installationLanguage()),
    budget: h("input", {
      type: "number",
      min: 1,
      max: MAX_TOKEN_BUDGET,
      step: 1,
      value: w?.dailyTokenBudget ?? "",
      "data-placeholder": "default",
      placeholder: shared === undefined ? tx("As in Settings") : shared === null ? tx("No daily limit.") : tx("As in Settings: {0}", shared.toLocaleString(LANG)),
    }),
    feedback: h("input", { type: "checkbox", checked: w ? w.features.feedback : true }),
    sources: h("input", { type: "checkbox", checked: w ? w.features.sources : true }),
    history: h("input", { type: "checkbox", checked: w ? w.features.history : true }),
    storage: choice([["local", tx("In the browser")], ["session", tx("Only in the open tab")]], w?.features.storage ?? "local"),
    keep: h("input", { type: "checkbox", checked: w?.features.keep === true }),
    keepDays: h("input", { type: "number", min: 1, max: 30, step: 1, value: w?.features.keepDays ?? 7, required: true }),
    keepAsk: h("input", { type: "checkbox", checked: w?.features.keepAsk === true }),
    // Its texts (1.0.55); empty: the built-in ones, in the visitor's language (the placeholders).
    keepAskQuestion: h("input", { value: t.keepAskQuestion ?? "", maxlength: 140, placeholder: tx("Keep this conversation on this device for {n} days?") }),
    keepAskText: h("textarea", { value: t.keepAskText ?? "", maxlength: 300, rows: 2, placeholder: tx("Anyone using this browser can open it. Choose “Yes” only on your own device, not on a public computer.") }),
    keepAskYes: h("input", { value: t.keepAskYes ?? "", maxlength: 40, placeholder: tx("Yes, keep it") }),
    keepAskNo: h("input", { value: t.keepAskNo ?? "", maxlength: 40, placeholder: tx("No") }),
    keepAskReplaces: h("input", { value: t.keepAskReplaces ?? "", maxlength: 140, placeholder: tx("It replaces the conversation kept here before.") }),
    voice: h("input", { type: "checkbox", checked: w ? w.features.voice : false }),
    attachments: h("input", { type: "checkbox", checked: w ? w.features.attachments : false }),
    attachmentsToPerson: h("input", { type: "checkbox", checked: w?.features.attachmentsToPerson === true }),
    helpCenter: h("input", { type: "checkbox", checked: w ? w.features.helpCenter : false }),
    contactForm: h("input", { type: "checkbox", checked: w ? w.features.contactForm === true : false }),
    // Larger text and answers read aloud (1.0.55): until saved, they follow the style (on with Institutional).
    largerText: h("input", { type: "checkbox", checked: w?.features.largerText ?? w?.theme.preset === "institutional" }),
    readAloud: h("input", { type: "checkbox", checked: w?.features.readAloud ?? w?.theme.preset === "institutional" }),
  };
  // Not saved yet and not changed here: they follow the style chosen in this window, and a save leaves them unsaved, so
  // on the site they keep following the style it shows (its data-preset, else this one).
  const aidChanged = { largerText: false, readAloud: false };
  for (const k of ["largerText", "readAloud"]) {
    if (w?.features[k] !== undefined) continue;
    f[k].addEventListener("change", () => (aidChanged[k] = true));
    f.preset.addEventListener("change", () => aidChanged[k] || (f[k].checked = f.preset.value === "institutional"));
  }
  const aidValue = (k) => (w?.features[k] !== undefined || aidChanged[k] ? f[k].checked : undefined);
  // An assistant the list lacks (chosen since it was read): offered by its id, so a save keeps it, not the first one.
  if (w && !assistantsList.some((a) => a.id === w.assistantId)) f.assistantId.append(h("option", { value: w.assistantId, text: w.assistantId }));
  f.assistantId.value = w?.assistantId ?? assistantsList[0]?.id;
  const look = widgetLook(f, t, assistantsList, settings?.serverDefaults?.mascot ?? null);
  // What the hint message does, for how the hint shows.
  const teaserHelp = h("span");
  const helpTeaser = () => {
    const rotate = f.teaserMode.value === "rotate";
    const hover = f.teaserOnHover.checked;
    teaserHelp.textContent = rotate
      ? hover
        ? tx("The first line of the hint, before the suggested questions, e.g. \"Questions about your bill? Ask me.\" They rotate by themselves on the first page of the visit; the pointer or the keyboard focus on the button shows them in turn on every page.")
        : tx("The first line of the rotating hint, before the suggested questions, e.g. \"Questions about your bill? Ask me.\" It rotates on the first page of the visit only; closing it or opening the chat stops it.")
      : hover
        ? tx("Appears next to the button once per visit, and while the pointer is on the button or it has the keyboard focus, e.g. \"Questions about your bill? Ask me.\" Closing it or opening the chat hides it.")
        : tx("Appears next to the button once per visit, e.g. \"Questions about your bill? Ask me.\" Closing it or opening the chat hides it.");
  };
  // A button with text (a pill, the picture with text) shows every hint in its text's place: the hint position is for a
  // round button only.
  const placementHelp = h("span");
  const textButton = () => ["pill", "avatar-capsule"].includes(f.launcherStyle.value || (f.launcherLabel.value.trim() ? "pill" : "icon"));
  const helpHint = () => {
    helpTeaser();
    const text = textButton();
    if (text) teaserHelp.textContent += ` ${tx("On a button with text it shows in the text's place; the text comes back when it ends.")}`;
    f.teaserPlacement.disabled = text;
    placementHelp.textContent = text ? tx("A button with text always shows the hint in the text's place.") : tx("Beside the button: shows in the side bubble in place of the button text, so two boxes never stack.");
  };
  // Not set and not touched, the hint on hover follows the style: on for a picture, off for the others.
  let hoverTouched = false;
  f.teaserOnHover.addEventListener("change", () => (hoverTouched = true));
  f.launcherStyle.addEventListener("change", () => {
    if (!hoverTouched && t.teaserOnHover === undefined) f.teaserOnHover.checked = PICTURES.includes(f.launcherStyle.value);
  });
  f.teaserMode.addEventListener("change", helpHint);
  f.teaserOnHover.addEventListener("change", helpHint);
  f.launcherStyle.addEventListener("change", helpHint);
  f.launcherLabel.addEventListener("input", helpHint);
  helpHint();
  // The sign-in page and message matter only when the assistant is for signed-in people.
  const signIn = row(
    field(tx("Sign-in page address (optional)"), f.signInUrl, tx("Empty: the message has no button."), tx("Where visitors who are not signed in can sign in.")),
    field(tx("Message for visitors who are not signed in (optional)"), f.signInMessage, tx("Empty: the built-in text, in the visitor's language.")),
  );
  // A choice's hint says what the option chosen does, not what another one would (GOV.UK's hints; GitHub's settings).
  const accessField = field(
    tx("Who can use the assistant"),
    f.access,
    null,
    tx("Your site must identify signed-in visitors (MAiA.identify, see the guide). Information meant for the public should normally stay open to everyone."),
  );
  const ACCESS_HINTS = () => ({ everyone: tx("Anyone on the allowed websites can ask."), "signed-in": tx("Visitors who are not signed in see a button to sign in instead.") });
  const syncAccess = () => {
    signIn.hidden = f.access.value !== "signed-in";
    setHint(accessField, ACCESS_HINTS()[f.access.value] ?? null);
  };
  f.access.addEventListener("change", syncAccess);
  syncAccess();
  // The font names matter only with "Other fonts" (1.0.49). Their shape is in the placeholder.
  const fontStackField = field(tx("Font names"), f.fontStack, tx("Separated by commas: letters, digits, spaces, hyphens and quotes only."));
  const fontField = field(tx("Font"), f.font, null, tx("Other fonts: font names separated by commas. The site must load them; where one is missing, the device's own font is used."));
  const FONT_HINTS = () => ({
    "": tx("The font of the style chosen."),
    site: tx("The font of the page the chat is on."),
    system: tx("The font of the visitor's device."),
    custom: tx("The fonts named below, which the site loads."),
  });
  const syncFont = () => {
    setHint(fontField, FONT_HINTS()[f.font.value] ?? null);
    fontStackField.hidden = f.font.value !== "custom";
    // Hidden, it cannot be pointed at: required only for a font of one's own.
    f.fontStack.required = f.font.value === "custom";
  };
  f.font.addEventListener("change", syncFont);
  syncFont();
  // What a visitor coming back finds; the hint says which choice follows the installation's default if it changes later.
  const resumeField = field(
    tx("When the chat is opened again"),
    f.resumeConversation,
    null,
    tx("Whoever opens the chat next does not see the previous conversation until they choose to continue it. If the chat stays open while changing page, the conversation continues."),
  );
  const RESUME_HINTS = () => ({
    "": tx("The default: if it changes, this widget follows it."),
    new: tx("Chosen for this widget: it stays if the default changes."),
    ask: tx("For shared computers: ask, or start a new one."),
    continue: tx("For shared computers: ask, or start a new one."),
  });
  const syncResume = () => setHint(resumeField, RESUME_HINTS()[f.resumeConversation.value] ?? null);
  f.resumeConversation.addEventListener("change", syncResume);
  syncResume();
  // Keeping a conversation on the visitor's device (1.0.49): only with "Only in the open tab", the days only when on.
  const keepDaysField = field(tx("Days kept on the device"), f.keepDays, tx("From 1 to 30 days. The chat's menu shows the end date."));
  const keepBox = h(
    "div",
    { style: "display:grid;gap:var(--space-4);min-width:0" },
    tick(
      f.keep,
      tx("Visitors can keep a conversation on their device"),
      tx("Visitors can keep a conversation after closing the browser. Where computers are shared, turn on \"Ask when the chat is closed\" too: each person decides."),
      tx("Meanwhile anyone using the same browser can open it. On a kiosk, where every visitor uses the same browser, leave it off. Not offered to signed-in visitors. The server keeps conversations for the retention period in Settings either way."),
    ),
    narrow(keepDaysField),
  );
  // The question at the first close (1.0.55): only with keeping on. With "Ask whether to continue" too, a visitor who
  // closed without choosing is asked a second time at the next open: said under it, not refused.
  const askTwice = note(tx("With \"Ask whether to continue\" under \"When the chat is opened again\", a visitor who closed without choosing is asked again at the next open."));
  const askTexts = keepAskTexts(f);
  const keepAskBox = h(
    "div",
    { style: "display:grid;gap:var(--space-4);min-width:0" },
    tick(
      f.keepAsk,
      tx("Ask when the chat is closed"),
      tx("After a question and its answer, the first close or New conversation asks whether to keep it on this device."),
      tx("On a shared computer, No deletes the conversation from this device, as Delete conversation does; Yes keeps it for the days above. The server keeps it for the retention period in Settings either way. Not asked while a person is waited for or answers, nor to signed-in visitors. With a request left for the team it is asked also before an answer, and No then deletes nothing: the reply comes into the conversation. A tab or browser closed asks nothing. Each conversation is kept on its own, one at a time: History shows the tab's last 6 conversations and the one kept, and each conversation comes from a visitor of its own in the inbox."),
    ),
    askTwice,
    askTexts,
  );
  keepBox.append(keepAskBox);
  const syncKeep = () => {
    keepBox.hidden = f.storage.value !== "session";
    keepDaysField.hidden = keepAskBox.hidden = !f.keep.checked;
    askTexts.hidden = !f.keepAsk.checked;
    askTwice.hidden = !f.keepAsk.checked || f.resumeConversation.value !== "ask";
    // A hidden field never blocks saving.
    f.keepDays.disabled = keepBox.hidden || keepDaysField.hidden;
  };
  f.storage.addEventListener("change", syncKeep);
  f.keep.addEventListener("change", syncKeep);
  f.keepAsk.addEventListener("change", syncKeep);
  f.resumeConversation.addEventListener("change", syncKeep);
  syncKeep();
  // The privacy notice address is optional until visitors are asked to confirm they have read it.
  const privacyNotice = field(tx("Privacy notice (optional)"), f.privacyUrl, tx("Linked in the chat as \"Privacy notice\"."));
  const syncPrivacyNotice = () => {
    const needed = f.privacyAck.toggle.checked;
    privacyNotice.fmParts.name.textContent = f.privacyUrl.dataset.label = needed ? tx("Privacy notice") : tx("Privacy notice (optional)");
    f.privacyUrl.setAttribute("aria-required", String(needed));
  };
  f.privacyAck.toggle.addEventListener("change", syncPrivacyNotice);
  syncPrivacyNotice();
  // Not shown: what visitors see all the same, in place of where the notice's text is.
  const aiNotice = field(tx("AI notice"), f.aiNotice);
  const syncAiNotice = () =>
    setHint(aiNotice, f.aiNotice.value === "off" ? tx("Visitors see the “AI” tag beside the assistant's name, at the top of the chat.") : tx("The text is in the assistant, under “{0}”.", tx("Disclaimer")));
  f.aiNotice.addEventListener("change", syncAiNotice);
  syncAiNotice();
  // The languages answers are written in (1.0.47): the widget's main language first, read as the server reads it (its
  // language field's, else the installation's); none is guessed when the installation's is unknown.
  const answerLanguages = answerLanguagesField(w?.answerLanguages ?? null, () => mainLanguage(f.locale.value, installationLanguage()));
  // Each control is named after its place in the API, so a refused value is marked where it is.
  const PATHS = { origins: "allowedOrigins", locale: "defaultLocale", budget: "dailyTokenBudget", accent: "theme.accentColor", storage: "features.storage" };
  const FEATURES = ["feedback", "sources", "history", "voice", "attachments", "attachmentsToPerson", "helpCenter", "keep", "keepDays", "keepAsk", "contactForm", "largerText", "readAloud"];
  const TOP = ["name", "assistantId", "access", "signInUrl", "signInMessage"];
  for (const [k, el] of Object.entries(f)) {
    if (el instanceof HTMLElement) el.name = PATHS[k] ?? (TOP.includes(k) ? k : FEATURES.includes(k) ? `features.${k}` : `theme.${k}`);
  }
  // After "Pause and add a notice": the notice is the start screen's too, so it stays once the widget is resumed.
  const noticeStays = h("span", { class: "hint", hidden: true, text: tx("It stays visible after you resume too: remove it when you are done.") });
  const noticeField = field(tx("Notice (optional)"), f.notice, tx("Shown at the top of the start screen, e.g. a service outage or holiday opening hours."));
  noticeField.append(noticeStays);
  // The visitor texts of the start screen and header in the widget's language, then a tab per other language.
  const texts = widgetTexts(f, w, assistantsList, [
    narrow(field(tx("Default UI language"), f.locale, tx("The chat's language when the site does not set one, and the language of the texts below."))),
    answerLanguages.el,
    field(tx("Subtitle (optional)"), f.subtitle, tx("A line under the chat title, e.g. the name of your organization.")),
    field(tx("Second message after the greeting (optional)"), f.intro, tx("Short, e.g. what the assistant can help with.")),
    // The built-in headings are the placeholders; when they show is said once for both.
    pair(
      tx("Headings (optional)"),
      tx("Shown only when start screen headings are on (Messages)."),
      field(tx("Heading of the suggested questions"), f.suggestionsTitle),
      field(tx("Heading of the links"), f.linksTitle),
    ),
    row(noticeField, field(tx("Notice link (optional)"), f.noticeUrl)),
    privacyNotice,
    narrow(aiNotice),
    field(
      tx("Line while a person answers (optional)"),
      f.humanNotice,
      tx("Under the input box while someone from the team handles the conversation. Empty: the built-in line."),
      tx("For example which documents to send, or which office answers. The privacy notice link follows it. It goes away when the assistant answers again."),
    ),
    f.privacyAck.el,
    f.links.el,
  ], () => look.refresh());
  // The preview shows the texts of the language whose tab is open here, as that language's visitors read them.
  // A version in the main texts' own language is not used: the main texts then.
  const previewCode = () => {
    const code = texts.bar.current();
    return code && code !== (f.locale.value || null) ? code : null;
  };
  look.previewIn({ code: previewCode, text: (key) => texts.bar.versions().get(previewCode())?.value()[key] });
  texts.bar.el.addEventListener("input", () => look.refresh());
  f.locale.addEventListener("change", () => {
    look.refresh();
    answerLanguages.refresh();
  });
  // The texts in other languages as the form opened them. Left so, a save does not send them: versions someone else
  // saved meanwhile are kept (the API keeps what is not sent).
  const openedTexts = w && JSON.stringify(versionTexts(texts.bar.versions()));
  // The revision this form started from: the server refuses a save over a newer one, and the person is asked first
  // (see savedMeanwhile).
  const base = w ? { revision: w.revision } : null;
  const notes = saveNotes();
  const msg = h("div");
  // Pause and Resume, at the top of General (they act at once, apart from Save): drawn once showNotice exists.
  const pauseSlot = h("div");
  // An item of the readiness check opened from Embed, fixed in this form: its category and field shown here, the check
  // closed, nothing typed lost (showField is set once the form is built).
  let showField = () => {};
  const fixHere = (item) => {
    const place = item.fix?.id === w?.id ? widgetFixPlace(item) : null;
    const label = place && cats.label(place.section);
    return label ? { text: tx("Open {0}", label), go: () => (place.field ? showField(place.field) : cats.select(place.section, true)) } : null;
  };
  const cats = widgetSections(f, w, { look, texts, signIn, accessField, fontField, fontStackField, resumeField, keepBox, teaserHelp, placementHelp, pauseSlot, section, fixHere, sharedBudget: shared });
  const form = h(
    "form",
    {
      class: "sf-form",
      onsubmit: (e) => busySubmit(e, async () => {
        msg.replaceChildren();
        const origins = allowedSites(f.origins);
        if (!origins) return void cats.reveal(f.origins);
        // A language listed twice is marked on the main texts' tab: shown, also when another language's tab is open.
        const twice = f.privacyAck.listedTwice();
        if (twice) {
          cats.reveal(twice, false);
          return texts.bar.reveal(twice);
        }
        const body = {
          name: f.name.value.trim(),
          assistantId: f.assistantId.value,
          allowedOrigins: origins,
          // PATCH replaces theme and features as a whole: start from the saved ones, so fields this form
          // does not show are sent back unchanged. An undefined value is left out (the style decides).
          theme: {
            ...w?.theme,
            preset: f.preset.value,
            accentColor: f.accent.value,
            mode: f.mode.value,
            position: f.position.value,
            radius: Number(f.radius.value),
            // The fonts of 1.0.49: left out at their defaults, so the public config stays as it was.
            font: f.font.value || undefined,
            fontStack: f.font.value === "custom" ? (textOrNull(f.fontStack) ?? undefined) : undefined,
            textSize: f.textSize.value || undefined,
            feedbackStyle: f.feedbackStyle.value || undefined,
            messageMeta: f.messageMeta.value || undefined,
            // When the line under messages shows (1.0.50): left out at its default, on hover or tap.
            messageMetaShow: f.messageMetaShow.value || undefined,
            // The picture beside answers and what a chat opened again shows (1.0.50): left out at their defaults.
            messageAvatar: f.messageAvatar.value || undefined,
            // Always sent: absent, the API takes a widget with a welcome picture for the welcome page.
            welcomeStyle: f.welcomeStyle.value,
            resumeConversation: f.resumeConversation.value || undefined,
            resumeAfterMinutes: f.resumeAfterMinutes.value.trim() === "" ? undefined : Math.round(Number(f.resumeAfterMinutes.value)),
            sections: f.sections.value ? f.sections.value === "true" : undefined,
            ...look.value(),
            launcherShape: f.launcherShape.value || undefined,
            // The pictures of 1.0.49: left out when empty, so the public config stays as it was.
            headerIconUrl: textOrNull(f.headerIconUrl) ?? undefined,
            messageIconUrl: textOrNull(f.messageIconUrl) ?? undefined,
            welcomeImageUrl: textOrNull(f.welcomeImageUrl) ?? undefined,
            launcherLabel: textOrNull(f.launcherLabel),
            // The button settings of 1.0.47: left out at their defaults, so the widget stays as it was.
            launcherStyle: f.launcherStyle.value || undefined,
            launcherLabelMode: f.launcherLabelMode.value || undefined,
            launcherSize: f.launcherSize.value ? Number(f.launcherSize.value) : undefined,
            teaser: textOrNull(f.teaser),
            teaserDelay: Number(f.teaserDelay.value) || 0,
            teaserMode: f.teaserMode.value || undefined,
            // Left out where it says what absent says (on for a picture, off for the others); a saved "on" stays.
            teaserOnHover: f.teaserOnHover.checked === PICTURES.includes(f.launcherStyle.value) ? (f.teaserOnHover.checked && t.teaserOnHover === true) || undefined : f.teaserOnHover.checked,
            teaserPlacement: f.teaserPlacement.value || undefined,
            teaserClosable: f.teaserClosable.checked ? undefined : false,
            zIndex: numberOrNull(f.zIndex),
            zIndexOpen: numberOrNull(f.zIndexOpen),
            offsetX: numberOrNull(f.offsetX),
            offsetY: numberOrNull(f.offsetY),
            subtitle: textOrNull(f.subtitle),
            intro: textOrNull(f.intro),
            suggestionsTitle: textOrNull(f.suggestionsTitle),
            linksTitle: textOrNull(f.linksTitle),
            notice: textOrNull(f.notice),
            noticeUrl: textOrNull(f.noticeUrl),
            privacyUrl: textOrNull(f.privacyUrl),
            aiNotice: f.aiNotice.value,
            humanNotice: textOrNull(f.humanNotice),
            privacyAck: f.privacyAck.value(),
            links: f.links.value(),
            keepAskQuestion: textOrNull(f.keepAskQuestion),
            keepAskText: textOrNull(f.keepAskText),
            keepAskYes: textOrNull(f.keepAskYes),
            keepAskNo: textOrNull(f.keepAskNo),
            keepAskReplaces: textOrNull(f.keepAskReplaces),
          },
          defaultLocale: f.locale.value || null,
          answerLanguages: answerLanguages.value(),
          texts: versionTexts(texts.bar.versions()),
          dailyTokenBudget: f.budget.value ? Number(f.budget.value) : null,
          access: f.access.value,
          signInUrl: textOrNull(f.signInUrl),
          signInMessage: textOrNull(f.signInMessage),
          features: {
            ...w?.features,
            feedback: f.feedback.checked,
            sources: f.sources.checked,
            history: f.history.checked,
            storage: f.storage.value,
            keep: f.keep.checked,
            // Hidden: what was saved stays (a value typed there never blocks saving); empty: the default.
            keepDays: f.keepDays.disabled ? w?.features.keepDays : f.keepDays.value === "" ? undefined : Number(f.keepDays.value),
            keepAsk: f.keepAsk.checked,
            voice: f.voice.checked,
            attachments: f.attachments.checked,
            attachmentsToPerson: f.attachmentsToPerson.checked,
            helpCenter: f.helpCenter.checked,
            contactForm: f.contactForm.checked,
            largerText: aidValue("largerText"),
            readAloud: aidValue("readAloud"),
          },
        };
        if (JSON.stringify(body.texts) === openedTexts) delete body.texts;
        try {
          const r = w
            ? await savedMeanwhile("PATCH", `/widgets/${w.id}`, body, base, {
                ask: tx("Someone else saved this widget meanwhile. Replace their version with yours? To see their changes, close this window and open the widget again."),
                notSaved: tx("Not saved. To see their changes, close this window and open the widget again."),
              }, msg)
            : await api("POST", "/widgets", body);
          if (!r) return;
          dlg.close();
          done();
          if (!w) {
            // Nothing signs with the new identity secret yet: closing without copying it asks nothing (Rotate secret
            // makes another), so the readiness check's buttons lead on at once. The focus goes to the next step.
            const copySnippet = copyButton(r.embedSnippet);
            modal(
              tx("Widget created"),
              h("div", {}, h("p", { text: tx("Embed snippet:") }), h("pre", { text: r.embedSnippet }), copySnippet, secretBox(r.identitySecret, { close: null }), h("h3", { class: "rd-heading", text: tx("Readiness check") }), readinessBox(r.widget.id)),
              { wide: true },
            );
            copySnippet.focus();
          } else {
            const at = clock();
            saidOnce(tx("Saved at {0}", at), showReadinessIfOpen({ widgetId: w.id, said: tx("Widget saved at {0}", at) })).catch(showError);
          }
        } catch (err) {
          msg.replaceChildren(errorNotice(err, form));
          // A refused value: its category is shown, and its language's tab when it is a text of another language.
          const bad = form.querySelector('[aria-invalid="true"]');
          if (bad) {
            cats.reveal(bad, false);
            texts.bar.reveal(bad);
            bad.focus();
          }
        }
      }),
    },
    cats.el,
    sectionFoot(notes, msg, canWrite ? h("button", { class: "btn primary", type: "submit", text: w ? tx("Save") : tx("Create") }) : null, null, { create: !w }),
  );
  // Tab names, counts and the notes follow the form.
  const sync = () => {
    texts.bar.refresh();
    notes.show(texts.notes());
    // After the fields' own listeners: a row whose fields are all hidden now takes no room.
    syncRows(form);
  };
  form.addEventListener("input", sync);
  form.addEventListener("change", sync);
  sync();
  // Read-only roles see the settings without being able to change them.
  if (canWrite) guardUnsaved(form);
  else readOnly(form);
  // The Notice field, on the main texts' tab: where "Pause and add a notice" sends the person, with what it does after.
  const showNotice = () => {
    noticeStays.hidden = false;
    cats.reveal(f.notice, false);
    texts.bar.reveal(f.notice);
  };
  // Pause and Resume act at once, apart from Save: the list behind follows.
  if (w) pauseSlot.append(pauseBox(w, done, showNotice));
  // A field a link names (the readiness check's, lib/readiness.js WIDGET_FIELDS): its category and language shown, the
  // field in view with the focus. Any other name in the address is ignored.
  const LINKED_FIELDS = ["origins", "privacyUrl"];
  showField = (name) => {
    const control = LINKED_FIELDS.includes(name) ? f[name] : null;
    if (control instanceof HTMLElement && cats.reveal(control)) texts.bar.reveal(control);
  };
  const dlg = modal(w ? (canWrite ? tx("Edit widget") : tx("Widget")) : tx("New widget"), form, { full: true, subtitle: w?.name ?? null });
  return { showNotice, showField };
}

/**
 * The widget's settings in categories (lib/sections.js), as mature consoles group them: general, appearance, the button
 * and its hint, images, texts, messages, privacy choices, the code to embed. `section`: the category to show first.
 * Each category follows the console's form pattern (lib/form.js, docs/console-form-pattern.md): what most widgets set
 * first, the settings most never change under «Advanced settings» at its end, closed; one short line under a field and
 * the details behind the «?» after its label. A category's hints stay whole (`fullHelp`): they are one line each.
 */
function widgetSections(f, w, { look, texts, signIn, accessField, fontField, fontStackField, resumeField, keepBox, teaserHelp, placementHelp, pauseSlot, section, fixHere, sharedBudget }) {
  const toTexts = h("button", { type: "button", class: "btn small", text: tx("Open Texts for visitors"), onclick: () => cats.select("texts", true) });
  const embed = h("div", { class: "sf-embed" });
  // The accent colour says what the chat does with it right under the field, in the field (so the row stays level).
  const accentField = field(
    tx("Accent color"),
    f.accent,
    tx("Buttons, links and highlights of the chat."),
    tx("The Institutional style takes the site's colour when the site declares one. The other styles always use this one, unless the embed code has data-accent-color=\"auto\"."),
  );
  accentField.append(...look.warnings);
  // An empty list may be saved (the widget kept, shown nowhere): what it means shows under the field while it is empty.
  const noSites = note(tx("Without allowed websites the chat shows on no site."));
  // Only this console's address (a new widget starts with it, for the sample page): the chat is not on the site yet.
  const consoleOnly = note(tx("Only this console's address is allowed: the chat shows on its sample page, not on your website. Add your website's address."));
  const syncNoSites = () => {
    const sites = lines(f.origins.value);
    noSites.hidden = sites.length > 0;
    consoleOnly.hidden = !(sites.length === 1 && siteOrigin(sites[0]) === location.origin);
  };
  f.origins.addEventListener("input", syncNoSites);
  syncNoSites();
  const items = [
    {
      key: "general",
      label: tx("General"),
      content: [
        pauseSlot,
        group(
          null,
          null,
          row(field(tx("Name"), f.name), field(tx("Assistant"), f.assistantId)),
          field(tx("Allowed websites"), f.origins, tx("The chat shows only on these sites. One address per line."), tx("https:// is added when missing. https://*.example.com covers the subdomains. * alone allows every site: for testing only.")),
          noSites,
          consoleOnly,
        ),
        group(
          tx("Access"),
          null,
          accessField,
          signIn,
        ),
        advanced(
          group(
            null,
            null,
            // Empty: the limit in Settings, as its placeholder says.
            narrow(
              tellAnswers(
                field(
                  tx("Daily token budget (optional)"),
                  f.budget,
                  null,
                  tx("Once it reaches the limit, the widget answers only with quotes from your knowledge. The count starts again every day at {0}.", utcMidnightClock(LANG)),
                ),
                f.budget,
                sharedBudget,
              ),
            ),
          ),
        ),
      ],
    },
    {
      key: "appearance",
      label: tx("Appearance"),
      intro: tx("Style, colors and text of the chat."),
      content: [
        group(
          null,
          null,
          field(
            tx("Style"),
            f.preset,
            tx("Fonts, shapes and layout of the chat."),
            `${tx("Institutional: for public administration sites, with the look of Bootstrap Italia and the site's own brand color.")} ${tx("Mascot: a character as the button's picture, its mark in the header and beside the answers, the character above the greeting. The pictures are those below, else the ones this installation provides.")}`,
          ),
          row(accentField, field(tx("Theme"), f.mode)),
          narrow(
            field(
              tx("Start of the conversation"),
              f.welcomeStyle,
              tx("How the chat opens."),
              tx("Welcome message: the greeting and the introduction are the chat's first messages. Welcome page: a large picture, the greeting as a heading and the introduction under it."),
            ),
          ),
        ),
        advanced(
          group(
            null,
            null,
            row(
              fontField,
              field(tx("Text size"), f.textSize, tx("On top of the text size each visitor has set.")),
            ),
            fontStackField,
            narrow(field(tx("Corner radius"), unit(f.radius, "px"), tx("Only for the Default style."))),
          ),
        ),
      ],
    },
    {
      key: "button",
      label: tx("Button and hint"),
      intro: tx("The button that opens the chat, and the hint that invites visitors to ask."),
      content: [
        group(tx("Button"), null, ...look.button, ...look.label),
        group(tx("Hint"), null, field(tx("Hint message (optional)"), f.teaser, tx("Invites visitors to ask, next to the button."), teaserHelp)),
        advanced(
          group(tx("Button"), null, ...look.buttonMore, narrow(field(tx("Position"), f.position))),
          group(
            tx("Hint"),
            null,
            row(
              field(
                tx("How the hint shows"),
                f.teaserMode,
                null,
                tx("With the suggested questions: the hint message, then the assistant's suggested questions in the visitor's language, 4 seconds each, at most three rounds, on the first page of the visit only. A click on a question asks it. Closing the hint or opening the chat stops it; for visitors who reduce motion, only the hint message shows."),
              ),
              field(tx("Hint position"), f.teaserPlacement, placementHelp),
            ),
            narrow(field(tx("Show the hint after"), unit(f.teaserDelay, tx("seconds")))),
            tick(
              f.teaserOnHover,
              tx("Show the hint message on hover"),
              tx("On for a picture button: a picture alone does not say what it is."),
              tx("When the pointer is on the button, and when it has the keyboard focus: the same lines as the hint, in turn. When the pointer leaves it finishes its line and goes; Esc hides it at once. On for a picture button unless you turn it off: a picture alone does not say what it is."),
            ),
            tick(
              f.teaserClosable,
              tx("Show close button on hint"),
              null,
              tx("With focus on the widget, Esc dismisses the hint. Turned off, neither the hint nor the text beside a picture shows one; on touch screens the hint keeps it, as a finger can neither hover over it nor press Esc."),
            ),
          ),
          optionalGroup(
            tx("Position on the page"),
            tx("Empty: as in the style."),
            pair(
              tx("Distance from the window's edges"),
              tx("From 0 to 400 px, to keep the button clear of other floating buttons, such as accessibility tools or \"back to top\"."),
              field(tx("From the side"), unit(f.offsetX, "px")),
              field(tx("From the bottom"), unit(f.offsetY, "px")),
            ),
            row(
              field(
                keepWhole(tx("Stacking order (z-index)"), f.zIndex),
                f.zIndex,
                tx("Of the button."),
                tx("Empty: 1035 for the Institutional style, otherwise above everything on the page. Set it if the button covers cookie banners or menus, or they cover it."),
              ),
              field(
                keepWhole(tx("Stacking order of the open chat (z-index)"), f.zIndexOpen),
                f.zIndexOpen,
                null,
                tx("Empty: above accessibility tools and cookie banners, so nothing covers the open chat. Set a lower value only if something on the site must stay on top of it."),
              ),
            ),
          ),
        ),
      ],
    },
    {
      key: "images",
      label: tx("Images"),
      intro: tx("Pictures inside the chat: in the header, beside the answers and on the start screen."),
      content: [group(null, null, ...look.images)],
    },
    {
      key: "texts",
      label: tx("Texts for visitors"),
      intro: tx("Header, start screen, notice, privacy notice and links, in each language."),
      content: [texts.bar.el],
    },
    {
      key: "messages",
      label: tx("Messages"),
      intro: tx("What the conversation shows around the questions and answers."),
      content: [
        group(
          null,
          null,
          tick(f.feedback, tx("Feedback buttons")),
          tick(f.sources, tx("Show sources")),
          tick(f.history, tx("Conversation history")),
          tick(f.helpCenter, tx("Help center tabs"), tx("Home, Messages and Help tabs at the bottom of the chat."), tx("Help lists the knowledge as articles visitors can browse, search and read.")),
          narrow(field(tx("Start screen headings"), f.sections, tx("Headings over the suggested questions and over the links."))),
        ),
        group(
          tx("Reading aids"),
          tx("On to begin with for the Institutional style."),
          tick(f.largerText, tx("Larger text (A+)"), tx("Visitors choose the text size in the chat's menu."), tx("Normal, large or extra large, kept on their device for their next visits.")),
          tick(
            f.readAloud,
            tx("Read answers aloud"),
            tx("A speaker button under each answer reads it with a voice of the visitor's device."),
            tx("The text is not sent anywhere. Where the device has no voice for the chat's language, the button does not show."),
          ),
        ),
        advanced(
          group(
            null,
            null,
            row(
              field(tx("Answer rating"), f.feedbackStyle, tx("Used when Feedback buttons is checked."), tx("Text: «Was this answer helpful? Yes / No» under each answer.")),
              field(tx("Assistant picture beside answers"), f.messageAvatar, tx("Hidden: answers use the whole width."), tx("The icon or the image beside the answers (Images).")),
            ),
            row(
              field(tx("Under the visitor's messages"), f.messageMeta, tx("The time, or their name and the time."), tx("Answers and replies always show who wrote them.")),
              field(
                tx("When author and time show"),
                f.messageMetaShow,
                tx("Who wrote each message and when."),
                tx("On hover: hidden until the pointer, the keyboard focus or a tap reaches the message; screen readers always read it."),
              ),
            ),
          ),
        ),
      ],
    },
    {
      key: "privacy",
      label: tx("Privacy and features"),
      intro: tx("How conversations are kept and what visitors can send. Remember to state in your privacy notice what you turn on here."),
      content: [
        group(
          tx("Conversation"),
          null,
          narrow(field(tx("Where the conversation is kept"), f.storage, tx("In the browser: kept after closing it. Only in the open tab: for shared computers."), tx("The conversation is forgotten when the visitor closes the tab, so on shared computers, as in libraries and at public counters, the next person does not see it."))),
          keepBox,
          row(
            resumeField,
            field(
              tx("New conversation after inactivity (optional)"),
              unit(f.resumeAfterMinutes, tx("minutes")),
              tx("Then it starts afresh without asking. 0: never."),
              tx("After this time without activity, the chat opens with a new conversation."),
            ),
          ),
        ),
        group(
          tx("Features"),
          tx("Off until you turn them on."),
          tick(f.voice, tx("Voice input"), tx("Chrome and Edge send the audio to their maker to recognize it."), tx("It uses the browser's speech recognition; Safari may process it on the device.")),
          tick(f.attachments, tx("Attachments"), tx("PDF, Word, text files and screenshots."), tx("Files work with any model; images need a model that supports them (AI models).")),
          tick(
            f.attachmentsToPerson,
            tx("Files to the team"),
            tx("The visitor can send files to the operator handling the conversation."),
            tx("Images and documents (PDF, Word, text), also ones the assistant cannot read. They are kept with the conversation."),
          ),
          tick(
            f.contactForm,
            tx("Leave-a-contact form"),
            tx("When nobody answers, the visitor can leave a contact and a message."),
            tx("After the wait limit, or outside operator hours: an e-mail or phone number and a short message, shown in the Inbox."),
          ),
        ),
        group(tx("Privacy notice"), tx("The privacy notice and its read confirmation are under Texts for visitors."), h("div", { class: "row" }, toTexts)),
      ],
    },
    {
      key: "embed",
      label: tx("Embed code"),
      hidden: !w,
      intro: tx("The code to paste on the pages of an allowed website, and what may still be missing."),
      content: [embed],
      // Read when the category is first shown.
      onShow: () => w && embedCode(w, embed, fixHere),
    },
  ];
  const cats = sections({
    start: section,
    // One hint line under a field, the details behind the «?» after its label: no hint is cut to a line with a second «?».
    items: items.map((item) => ({ ...item, fullHelp: true })),
    // The preview beside every category: what the button and the header look like as the form is now.
    aside: [
      h("p", { class: "sf-aside-title", text: tx("Preview") }),
      look.preview,
      w ? h("a", { class: "btn small", href: `/demo?widget=${encodeURIComponent(w.id)}&locale=${encodeURIComponent(w.defaultLocale ?? LANG)}`, target: "_blank", rel: "noopener", text: tx("Try the saved widget") }) : null,
    ],
  });
  return cats;
}

/**
 * The readiness check opened from the editor's Embed: an item fixed in this form links to its category and field there
 * (`fixHere`), closing the check; other items link to their pages.
 */
function readinessHere(w, fixHere) {
  let dlg = null;
  const inPlace = fixHere && ((item) => {
    const local = fixHere(item);
    // After the check's own close (the focus back on its button), so the field keeps the focus.
    return local && { ...local, go: () => (dlg.addEventListener("close", local.go, { once: true }), dlg.close()) };
  });
  dlg = modal(tx("Readiness check"), readinessBox(w.id, { here: "widgets", inPlace }), { wide: true, subtitle: w.name });
}

/** The widget's code to embed, with Copy, the readiness check and the attributes for developers. */
async function embedCode(w, box, fixHere = null) {
  box.replaceChildren(h("p", { class: "muted", text: tx("Loading…") }));
  try {
    const { html } = await api("GET", `/widgets/${w.id}/snippet`);
    box.replaceChildren(
      group(
        null,
        null,
        h("p", { text: tx("Paste before </body> on any page of an allowed website:") }),
        h("pre", { text: html }),
        h("div", { class: "row" }, copyButton(html), h("button", { type: "button", class: "btn", text: tx("Readiness check"), onclick: () => readinessHere(w, fixHere) })),
      ),
      disclosure(
        tx("For developers"),
        h("p", { class: "small muted", text: tx("Optional attributes: data-locale, data-position, data-preset (default, institutional, minimal, rounded, mascot), data-accent-color (a color, or \"auto\" for the site's brand color), data-mode, data-z-index, data-z-index-open, data-offset-x and data-offset-y (distance in px from the side and the bottom), data-storage (local, or session to forget the conversation when the tab is closed), data-nonce (CSP nonce for the widget's styles; default: the script's own), data-icon, data-icon-url, data-launcher-label, data-teaser, data-teaser-delay, data-open, data-launcher=\"false\". An attribute on the page wins over the settings saved here. JavaScript API: window.MAiA (open, close, toggle, ask, setContext, identify, on).") }),
      ),
    );
  } catch (err) {
    box.replaceChildren(errorNotice(err));
  }
}

/**
 * The allowed websites of the field, one per line, as origins (lib/addresses.js; the field shows what
 * is saved). null, with the line marked, when one is listed twice.
 */
function allowedSites(input) {
  const origins = lines(input.value).map(siteOrigin);
  input.value = origins.join("\n");
  const twice = origins.find((o, i) => origins.indexOf(o) !== i);
  if (twice) {
    markField(input, tx("{0} is listed twice: keep it once.", twice));
    input.focus();
    return null;
  }
  return origins;
}

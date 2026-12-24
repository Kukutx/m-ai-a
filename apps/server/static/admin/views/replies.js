// ------------------------------------------------------------------ quick replies (1.0.51)
// Texts the team sends often, as in mature help desks (macros, templates): the team's and each person's own, per
// language. In the Inbox they open with a button or by typing "/" at the start of the reply; {operator} is filled in
// when inserted. This page creates, edits, orders and deletes them.
import { allowed, me } from "../lib/auth.js";
import { LANG, LANGS, tx } from "../lib/i18n.js";
import { installation, languageName as ownName } from "../lib/languages.js";
import { route } from "../lib/nav.js";
import { gap } from "../lib/readiness.js";
import { onIdentityChange } from "../lib/session.js";
import { announce, api, ApiError, busy, busySubmit, confirmAction, DeletedMeanwhile, deleteItem, errorNotice, formActions, guardUnsaved, h, helpLine, icon, modal, notice, opener, present, safely, savedMeanwhile, ask, rowAction } from "../lib/ui.js";
import { check, field, row, saveBar } from "../lib/form.js";
import { toast } from "../lib/saving.js";

/** The variables a reply may hold, and what they become. Only names visitors may see: never a site's internal name. */
export const VARIABLES = () => [["{operator}", tx("your name, as people see it")]];
/** «Variables: {operator} your name, as people see it.» and the gap before the next sentence (none in Chinese). */
const variables = () => [
  tx("Variables:"),
  gap(),
  ...VARIABLES().flatMap(([v, what], i) => [i ? tx("; ") : "", h("code", { text: v }), ` ${what}`]),
  tx("."),
  gap(),
];

/** The Inbox's last address in this tab (its view, channel and open request), kept by the Inbox as it is drawn. */
export const INBOX_LAST = "m-ai-a-admin-inbox-last";
/** Where «← Inbox» goes back to: the Inbox's last address in this tab, else the Inbox. Only an Inbox address is followed. */
export const inboxBack = () => {
  const last = sessionStorage.getItem(INBOX_LAST) ?? "";
  return /^#\/inbox(\?[^#]*)?$/.test(last) ? last : "#/inbox";
};

// The list, read once and kept a minute: the picker opens at once, a change on the page shows at the next opening.
let cache = null;
const load = () => {
  if (!cache || Date.now() - cache.at > 60_000) cache = { at: Date.now(), list: api("GET", "/saved-replies").catch((err) => ((cache = null), Promise.reject(err))) };
  return cache.list;
};
const forget = () => (cache = null);
// Someone else signs in: the list kept (or still on its way) and where the Inbox was are the one before's.
onIdentityChange(() => {
  forget();
  try {
    sessionStorage.removeItem(INBOX_LAST);
  } catch {}
});

/** The console's language and replies for every language first, then the others. */
const ordered = (list) => [...list].sort((a, b) => Number(!(a.language === null || a.language === LANG)) - Number(!(b.language === null || b.language === LANG)));

/** Fills in the variables; an unknown one is left as written, for the person to see. */
export function fill(text, vars) {
  return text.replace(/\{(operator)\}/g, (all, name) => {
    const v = vars[name]?.();
    return v ? v : all;
  });
}

const matches = (r, q) => !q || r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q);

/**
 * The picker of the Inbox composer: `button` opens it with a search field; "/" at the start of the reply opens it
 * and searches what follows. Arrows move, Enter inserts, Escape closes. Nothing is sent: the text goes into the reply.
 */
export function quickReplies(input, vars) {
  let open = false;
  let fromSlash = false;
  let shown = [];
  let at = 0;
  const search = h("input", { type: "search", class: "qr-search", placeholder: tx("Search quick replies"), "aria-label": tx("Search quick replies"), autocomplete: "off" });
  const list = h("div", { class: "qr-list", role: "listbox", id: `qr-${Math.random().toString(36).slice(2, 8)}`, "aria-label": tx("Quick replies") });
  const picker = h(
    "div",
    { class: "qr-pop", hidden: true },
    search,
    list,
    // A reply that is only «/word», held back (unchosen): a second Send sends it as typed («/servizi» is a path, say).
    h("p", { class: "qr-again", hidden: true, text: tx("Send again to send it as typed.") }),
    h("div", { class: "qr-foot" }, h("span", { class: "qr-keys", text: tx("↑↓ to choose, Enter to insert, Esc to close") }), h("a", { href: "#/replies", text: tx("Manage") })),
  );
  const again = picker.querySelector(".qr-again");
  // What the list says when it shows none: said again to screen readers when a reply is held back.
  let said = "";
  // On a narrow reply box only the icon shows, so the actions and Send fit on one row.
  const button = h("button", { class: "btn ghost ib-tool", type: "button", "aria-label": tx("Quick replies"), "aria-haspopup": "listbox", "aria-expanded": "false", title: `${tx("Quick replies")}\n${tx("Or type / at the start of the reply")}` }, icon("actions"), h("span", { class: "ib-tool-text", text: tx("Quick replies") }));

  const select = (i) => {
    at = Math.max(0, Math.min(shown.length - 1, i));
    list.querySelectorAll(".qr-item").forEach((el, j) => el.setAttribute("aria-selected", String(j === at)));
    const el = list.children[at];
    el?.scrollIntoView?.({ block: "nearest" });
    const active = el?.id ?? "";
    for (const box of [search, input]) active && open ? box.setAttribute("aria-activedescendant", active) : box.removeAttribute("aria-activedescendant");
  };
  const draw = async (q) => {
    let all;
    try {
      all = await load();
    } catch (err) {
      said = tx("The quick replies could not be loaded.");
      list.replaceChildren(notice(said, true));
      return 0;
    }
    const query = q.trim().toLowerCase();
    shown = ordered(all).filter((r) => matches(r, query)).slice(0, 50);
    if (!shown.length) {
      said = all.length ? tx("No quick reply matches.") : tx("No quick replies yet.");
      // «Manage» is already at the foot; with none yet, a way to add some.
      list.replaceChildren(h("div", { class: "qr-empty" }, said, ...(all.length ? [] : [" ", h("a", { href: "#/replies", text: tx("Add some") })])));
      return 0;
    }
    list.replaceChildren(
      ...shown.map((r, i) =>
        h(
          "button",
          { class: "qr-item", type: "button", role: "option", id: `${list.id}-${i}`, tabindex: "-1", onmousedown: (e) => e.preventDefault(), onclick: () => insert(r) },
          h("b", { dir: "auto" }, r.title, r.personal ? h("span", { class: "qr-tag", text: tx("mine") }) : null, r.language && r.language !== LANG ? h("span", { class: "qr-tag", text: r.language }) : null),
          h("span", { dir: "auto", text: r.body.replace(/\s+/g, " ") }),
        ),
      ),
    );
    select(0);
    return shown.length;
  };
  // Shown once its list is drawn (1.0.56), at the height it keeps: the first time the replies are asked for before.
  const show = async (slash, query = slash ? (slashQuery() ?? "") : "") => {
    open = true;
    fromSlash = slash;
    button.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-controls", list.id);
    const n = await draw(query);
    // Closed meanwhile, or asked for the other way.
    if (!open || fromSlash !== slash) return n;
    search.hidden = slash;
    // Within the conversation, whose edge would cut it in a low window, and under the console's bar where there is one (a
    // phone), over the request's title when there is no room for it below (inbox.css).
    const pane = picker.closest(".ib-pane");
    const box = (el) => el.getBoundingClientRect();
    const bar = Math.max(0, document.querySelector(".mobilebar")?.getBoundingClientRect().bottom ?? 0);
    const place = (down) => {
      const room = Math.max(160, Math.floor(box(picker.parentElement).top + down - Math.max(bar, box(pane).top) - 2));
      picker.style.setProperty("--qr-down", `${down}px`);
      picker.style.setProperty("--qr-room", `${room}px`);
      return room;
    };
    const room = pane && place(0);
    picker.hidden = false;
    // Two replies, or the only one, do not fit there for want of room: with a search of its own it covers the reply box's
    // text too, until it closes; never its own button and those beside it, which a low window has in the text's row.
    if (pane && bar && !slash && box(picker).height >= room - 1 && box(list.children[1] ?? list.firstElementChild).bottom > box(list).bottom + 1) {
      place(Math.max(0, Math.floor(Math.min(box(input).bottom, box(button).top) - box(picker.parentElement).top) - 6));
    }
    if (!slash) {
      search.value = "";
      search.focus();
    }
    return n;
  };
  const hide = (focus = true) => {
    if (!open) return;
    open = false;
    picker.hidden = true;
    again.hidden = true;
    button.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    search.removeAttribute("aria-activedescendant");
    if (focus) input.focus();
  };
  // "/word" at the start of the reply, with the caret in it: the text to search, or null.
  const slashQuery = () => {
    const m = /^\/(\S{0,40})$/.exec(input.value.slice(0, input.selectionStart));
    return m && !/\s/.test(input.value.slice(input.selectionStart).split("\n")[0].slice(0, 1)) ? m[1] : null;
  };
  const insert = (r) => {
    const text = fill(r.body, vars);
    let start = input.selectionStart;
    let end = input.selectionEnd;
    if (fromSlash && slashQuery() !== null) {
      start = 0;
      end = input.selectionStart;
    }
    input.setRangeText(text, start, end, "end");
    hide();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    // A part still to fill in ("[…]") is selected, ready to type over.
    const gap = input.value.indexOf("[", start);
    if (gap >= 0 && gap < start + text.length) {
      const close = input.value.indexOf("]", gap);
      if (close > gap) input.setSelectionRange(gap, close + 1);
    }
    announce(tx("Inserted: {0}", r.title));
  };
  const keys = (e) => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      select(at + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      if (!shown[at]) return false;
      e.preventDefault();
      insert(shown[at]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      hide();
    } else return false;
    return true;
  };
  button.addEventListener("click", () => (open && !fromSlash ? hide() : show(false)));
  // Asked for as the button is reached, so the list is there when it is pressed.
  for (const on of ["pointerenter", "focus"]) button.addEventListener(on, () => void load().catch(() => {}));
  search.addEventListener("input", () => draw(search.value));
  search.addEventListener("keydown", keys);
  input.addEventListener("keydown", (e) => fromSlash && keys(e));
  input.addEventListener("input", () => {
    const q = slashQuery();
    if (q !== null) return open && fromSlash ? draw(q) : show(true);
    if (open && fromSlash) hide(false);
  });
  // A click elsewhere closes it.
  document.addEventListener("pointerdown", function away(e) {
    if (!picker.isConnected) return document.removeEventListener("pointerdown", away);
    if (open && !picker.contains(e.target) && !button.contains(e.target) && e.target !== input) hide(false);
  });
  /**
   * A reply that is only «/word» asks for a quick reply: never sent as typed, or the person would get «/word». The list
   * shows the ones that match it, or that none does. True when held back.
   */
  let held = null;
  input.addEventListener("input", () => {
    held = null;
    again.hidden = true;
  });
  const unchosen = () => {
    const text = input.value.trim();
    const word = /^\/(\S{0,40})$/.exec(text);
    // Held back once already, unchanged: sent as typed.
    if (!word || held === text) return ((held = null), false);
    held = text;
    input.focus();
    (open && fromSlash ? draw(word[1]) : show(true, word[1])).then((n) => {
      again.hidden = !open;
      announce(`${n ? tx("↑↓ to choose, Enter to insert, Esc to close") : said} ${tx("Send again to send it as typed.")}`);
    });
    return true;
  };
  return { button, picker, unchosen };
}

// ------------------------------------------------------------------ the page
const languageName = (code) => (code ? (LANGS[code] ?? code) : tx("Every language"));

function replyForm(r, onSaved) {
  const teamAllowed = allowed("config:write");
  const title = h("input", { required: true, maxlength: 120, value: r?.title ?? "" });
  const body = h("textarea", { required: true, maxlength: 4000, rows: 6, dir: "auto" });
  body.value = r?.body ?? "";
  const language = h(
    "select",
    {},
    h("option", { value: "", text: tx("Every language") }),
    Object.entries(LANGS).map(([code, name]) => h("option", { value: code, text: name, selected: (r ? r.language : LANG) === code })),
  );
  // An admin key has no replies of its own; people who cannot change the team's keep their own.
  const keyOnly = me?.type !== "user";
  const personal = h("input", { type: "checkbox", checked: r ? r.personal : !teamAllowed, disabled: !teamAllowed || keyOnly || !!r });
  const out = h("div");
  const rev = r ? { revision: r.revision } : null;
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          out.replaceChildren();
          const data = { title: title.value.trim(), body: body.value.trim(), language: language.value || null };
          try {
            // An edit goes with the revision the form started from (see savedMeanwhile).
            if (r) {
              if (!(await savedMeanwhile("PATCH", `/saved-replies/${encodeURIComponent(r.id)}`, data, rev, { ask: tx("Someone else saved this quick reply meanwhile. Replace their version with yours? To see their changes, close this window and open the quick reply again."), notSaved: tx("Not saved. To see their changes, close this window and open the quick reply again.") }, out))) return;
            } else await api("POST", "/saved-replies", { ...data, personal: personal.checked });
            saved();
            forget();
            onSaved();
          } catch (err) {
            out.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    // The title and the language are short: side by side, then the text.
    row(field(tx("Title"), title, tx("Short, to find it when searching.")), field(tx("Language"), language)),
    field(
      tx("Text"),
      body,
      h("span", {}, ...variables(), tx("Parts in square brackets, such as [date], are selected after inserting, ready to type over.")),
    ),
    keyOnly
      ? teamAllowed
        ? null
        : h("span", { class: "hint", text: tx("Replies for the whole team are added by admins.") })
      : check(personal, tx("Only for me"), teamAllowed ? null : tx("Replies for the whole team are added by admins.")),
    // «Cancel» beside it, as in the other dialogs: it closes the dialog (asking first about what was typed), as Esc does.
    formActions(h("button", { class: "btn primary", type: "submit", text: r ? tx("Save") : tx("Add") }), { msg: out }),
  );
  // Closed with changes typed and not saved, the dialog asks first, as the other forms do.
  const saved = guardUnsaved(form);
  return form;
}

/**
 * The greeting a person sends by themselves on taking a request over (1.0.51): on or off for the organization, and its
 * text per language behind a click. Sent as that person, never as the assistant.
 */
function greetingCard(g) {
  const canEdit = allowed("config:write");
  // Every language the server greets in (and any with a text of its own), the console's first: saving sends them all.
  const langs = [...new Set([...Object.keys(g.defaults), ...Object.keys(g.texts)])].sort((a, b) => Number(b === LANG) - Number(a === LANG));
  const enabled = h("input", { type: "checkbox", checked: g.enabled, disabled: !canEdit });
  const texts = Object.fromEntries(langs.map((code) => [code, h("textarea", { rows: 2, maxlength: 500, dir: "auto", lang: code, placeholder: g.defaults[code] ?? "", "data-placeholder": "default", disabled: !canEdit })]));
  for (const code of langs) texts[code].value = g.texts[code] ?? "";
  // The example in the console's language, as saved: its own text, else the built-in one.
  const exampleOf = (own) => (own || g.defaults[LANG] || "").replace("{operator}", "Marco");
  const example = h("q", { dir: "auto", text: exampleOf(g.texts[LANG]) });
  const out = h("div");
  const form = h(
    "form",
    {
      class: "form",
      // Settings: an empty text is the default one, which its placeholder shows; none is marked optional.
      "data-all-optional": "",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          out.replaceChildren();
          const body = { enabled: enabled.checked, texts: Object.fromEntries(langs.map((c) => [c, texts[c].value.trim()]).filter(([, v]) => v)) };
          try {
            await api("PUT", "/saved-replies/greeting", body);
            // Not drawn again: what was typed while it saved stays, unsaved.
            saved();
            if (LANG in texts) example.textContent = exampleOf(body.texts[LANG]);
            bar?.saved();
          } catch (err) {
            out.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    check(
      enabled,
      tx("Greet the person when someone takes a request over"),
      h("span", {}, tx("Sent in the name of whoever takes it over, in the person's language, for example:"), " ", example),
    ),
    h(
      "details",
      { class: "fm-more fm-more-inline" },
      h("summary", { text: tx("Change the text") }),
      h(
        "div",
        { class: "form", style: "margin-top:8px" },
        h("span", { class: "hint" }, ...variables(), tx("Empty: the text shown in grey. Other languages get the built-in text.")),
        langs.map((code) => field(ownName(code), texts[code])),
      ),
    ),
  );
  // Save with its state, as every page form (lib/saving.js); leaving with a text changed asks first.
  const bar = canEdit ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg: out }) : null;
  form.append(bar ? bar.el : h("span", { class: "hint", text: tx("Admins change it.") }));
  const saved = canEdit ? guardUnsaved(form) : () => {};
  return h("div", { class: "card" }, h("h2", { text: tx("Greeting when taking over") }), form);
}

/** What the examples are, for the organization's sector (1.0.55): the set for a public office, or the one for any organization. */
export const examplesText = (sector) =>
  sector === "public"
    ? tx("Seven short replies for a public office: greeting, checking, an appointment, no personal data in chat, closing. Change them as you like.")
    : tx("Seven short replies: greeting, checking, an appointment, no personal data in chat, closing. Change them as you like.");

export async function replies(main) {
  // installation(): each language under its own name in the greeting's texts.
  const [list, greeting] = await Promise.all([api("GET", "/saved-replies"), api("GET", "/saved-replies/greeting").catch(() => null), installation()]);
  // The examples are offered only while there are no quick replies: which set the server adds, by the organization's sector.
  const sector = list.length ? null : (await api("GET", "/saved-replies/examples").catch(() => null))?.sector;
  const teamAllowed = allowed("config:write");
  const mayChange = (r) => r.personal || teamAllowed;
  const open = (r) => {
    const dlg = modal(r ? tx("Edit quick reply") : tx("New quick reply"), replyForm(r, () => (dlg.close(), route())));
  };
  // Edit reads the reply as saved now (from the list: there is no read of one reply), not as this page read it: a save
  // made meanwhile shows in the form, and after Cancel the advice «close this window and open it again» shows it.
  // Deleted meanwhile, it says so and the list is drawn again (see readItem).
  const forms = { opening: false };
  const edit = (r) => opener(async (e, signal) => {
    const now = (await api("GET", "/saved-replies")).find((x) => x.id === r.id);
    if (signal.aborted) return;
    if (!now) throw new DeletedMeanwhile(tx("The quick reply “{0}” was deleted meanwhile.", r.title));
    open(now);
  }, forms);
  // Under safely(), which keeps the clicked button busy until the handler ends: a busy() of its own on that button
  // would find it busy and do nothing. The order is made from the list as saved now, as Edit reads it: one deleted or
  // added meanwhile by someone else is not sent back, or left out. Deleted meanwhile itself, it says so (see readItem).
  const move = (r, by) => async () => {
    const group = (await api("GET", "/saved-replies")).filter((x) => x.personal === r.personal);
    const ids = group.map((x) => x.id);
    const at = ids.indexOf(r.id);
    if (at < 0) throw new DeletedMeanwhile(tx("The quick reply “{0}” was deleted meanwhile.", r.title));
    if (ids[at + by]) {
      ids.splice(at, 1);
      ids.splice(at + by, 0, r.id);
      try {
        await api("PUT", "/saved-replies/order", { ids });
        announce(by < 0 ? tx("Quick reply “{0}” moved up.", r.title) : tx("Quick reply “{0}” moved down.", r.title));
      } catch (err) {
        // Deleted in the moment between: the list is drawn again as it is now.
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
    }
    forget();
    route();
  };
  const item = (r, i, group) =>
    h(
      "div",
      // A row of its own (admin.js keepFocus): after a move the focus stays with this reply's buttons.
      { class: "rp-item", "data-row": r.id },
      // The language only when it is not the console's own: the usual case says nothing.
      h("div", { class: "row" }, h("b", { dir: "auto", text: r.title }), r.language === LANG ? null : h("span", { class: "badge", text: languageName(r.language) })),
      h("div", { class: "rp-body", dir: "auto", text: r.body }),
      mayChange(r)
        ? h(
            "div",
            { class: "rp-tools row-acts" },
            h("button", { class: "btn", type: "button", text: "↑", disabled: i === 0, "aria-label": tx("Move up: {0}", r.title), onclick: safely(move(r, -1)) }),
            h("button", { class: "btn", type: "button", text: "↓", disabled: i === group.length - 1, "aria-label": tx("Move down: {0}", r.title), onclick: safely(move(r, 1)) }),
            rowAction("edit", tx("Edit"), { "aria-label": tx("Edit: {0}", r.title), onclick: edit(r) }),
            rowAction("trash", tx("Delete"), {
              danger: true,
              "aria-label": tx("Delete: {0}", r.title),
              // Busy until deleted through safely(), as the move buttons.
              onclick: safely(async () => {
                if (!(await confirmAction(ask(tx("Delete the quick reply «{0}»?"), r.title), tx("Delete")))) return;
                await deleteItem(`/saved-replies/${encodeURIComponent(r.id)}`);
                toast(tx("Quick reply “{0}” deleted.", r.title));
                forget();
                route();
              }),
            }),
          )
        : null,
    );
  const section = (title, group, hint) =>
    group.length ? h("div", { class: "card" }, h("h2", { text: title }), hint ? h("p", { class: "muted small", style: "margin-top:-6px", text: hint }) : null, h("div", { class: "rp-list" }, group.map(item))) : null;
  const team = list.filter((r) => !r.personal);
  const mine = list.filter((r) => r.personal);
  const examples = (language) =>
    h("button", {
      class: "btn",
      type: "button",
      text: LANGS[language],
      onclick: (e) =>
        busy(e.currentTarget, async () => {
          await api("POST", "/saved-replies/examples", { language, personal: !teamAllowed });
          forget();
          toast(tx("Examples added."));
          route();
        }),
    });
  main.append(
    ...present(
    // A page of its own, not a dialog (1.0.54): a list to order and edit, and the greeting. The way back to the Inbox,
    // where it is opened from, is at hand.
    h("a", { class: "btn ghost rp-back", href: inboxBack(), text: `← ${tx("Inbox")}` }),
    h(
      "div",
      { class: "row", style: "justify-content:space-between;margin-bottom:16px" },
      h("div", { style: "flex:1 1 16rem;min-width:0;max-width:62ch" }, helpLine(tx("Answers the team gives often."), tx("In the Inbox, insert one with Quick replies or by typing / at the start of the reply, then change it if needed before sending."), "muted")),
      h("button", { class: "btn primary", type: "button", text: tx("New quick reply"), onclick: () => open(null) }),
    ),
    list.length
      ? null
      : h(
          "div",
          { class: "card" },
          h("h2", { text: tx("Start with the examples") }),
          h("p", { class: "muted", text: examplesText(sector) }),
          h("div", { class: "row" }, Object.keys(LANGS).sort((a, b) => Number(b === LANG) - Number(a === LANG)).map(examples)),
        ),
    section(tx("Team"), team, teamAllowed ? tx("Everyone in the team sees these.") : tx("Everyone in the team sees these; admins change them.")),
    section(tx("Mine"), mine, tx("Only you see these.")),
    greeting ? greetingCard(greeting) : null,
    ),
  );
}

// ------------------------------------------------------------------ groups of people who answer requests (1.0.55)
// «Uffici» for a public office, «Gruppi» otherwise (the word is a setting the public-services setup chooses). Each
// group: a name, one sentence on what it handles (the assistant proposes a group from it; visitors never see it), the
// topics it handles (1.0.56: a request about one goes to it when the organization lets requests find their group), its members, its hours (its own week, or the general hours) and the contacts a visitor gets when nobody of it can answer.
// Without groups everything works as before. Also here: the Inbox's move to another group and a request's history.
import { allowed, me } from "../lib/auth.js";
import { tx } from "../lib/i18n.js";
import { route } from "../lib/nav.js";
import { announce, api, ask, busySubmit, confirmAction, deleteItem, errorNotice, fewNames, fmtDate, fmtNumber, formActions, guardUnsaved, h, headRow, helpToggle, markUnsaved, modal, notice, periodPick, present, rowAction, rowMenu, safely, savedMeanwhile, viewerZone } from "../lib/ui.js";
import { check, field, narrow, row } from "../lib/form.js";
import { toast } from "../lib/saving.js";
import { DAY_KEYS, savedRanges, stateOf, weekBox, whenText, zoneSelect } from "./hours.js";
import { colleagueOption, colleaguesOf, guardNote } from "./inboxNotes.js";

/** The console's words for groups, by the organization's choice: offices or groups. */
export function teamWords(label = me?.teams?.label) {
  return label === "offices"
    ? {
        title: tx("Offices"),
        one: tx("Office"),
        add: tx("New office"),
        edit: tx("Edit office"),
        mine: tx("My offices"),
        mineAlso: tx("also without an office"),
        mineTip: tx("The requests of your offices and those without one, the ones you handle, and those of an office where nobody can answer."),
        history: tx("Office history"),
        all: tx("All offices"),
        none: tx("No office (general queue)"),
        transfer: tx("Transfer to…"),
        intro: tx("Each request for a person goes to one office and reaches its people. Without offices every request reaches everyone who can answer."),
        choice: tx("Who chooses the office"),
        visitor: tx("The assistant shows the list of offices and marks one only when it clearly fits."),
        auto: tx("The request goes to the office it clearly concerns. When it is not clear, the person who writes chooses; with an assistant that does not ask first, it goes to the general queue."),
      }
    : {
        title: tx("Groups"),
        one: tx("Group"),
        add: tx("New group"),
        edit: tx("Edit group"),
        mine: tx("My groups"),
        mineAlso: tx("also without a group"),
        mineTip: tx("The requests of your groups and those without one, the ones you handle, and those of a group where nobody can answer."),
        history: tx("Group history"),
        all: tx("All groups"),
        none: tx("No group (general queue)"),
        transfer: tx("Transfer to…"),
        intro: tx("Each request for a person goes to one group and reaches its people. Without groups every request reaches everyone who can answer."),
        choice: tx("Who chooses the group"),
        visitor: tx("The assistant shows the list of groups and marks one only when it clearly fits."),
        auto: tx("The request goes to the group it clearly concerns. When it is not clear, the person who writes chooses; with an assistant that does not ask first, it goes to the general queue."),
      };
}

/** After a change: the menu and the Inbox know the word and whether there are groups, without reading /me again. */
function keep(list) {
  if (me) me.teams = { label: list.label, count: list.teams.length, mine: list.teams.filter((t) => t.memberIds.includes(me.id)).length };
  const names = { teams: teamWords(list.label).title, hours: list.teams.length ? tx("General hours") : tx("Operator hours") };
  for (const [view, name] of Object.entries(names)) {
    const item = document.querySelector(`.nav [data-view="${view}"] span`);
    if (item) item.textContent = name;
  }
}

/** Whether someone of the group can answer now, as a short line. */
function statusLine(t) {
  const back = !t.status.open && t.status.opensAt ? whenText(t.status.opensAt, t.hours?.timeZone ?? viewerZone()) : null;
  const more = t.status.open ? (t.status.online ? tx("{0} online", t.status.online) : null) : back ? tx("opens {0}", back) : null;
  return [
    h("span", { class: `badge${t.status.open ? " ok" : ""}`, text: t.status.open ? tx("Available now") : tx("Not available now") }),
    // When it opens again, or how many are there: under the pill, which stays one line.
    more ? h("div", { class: "small muted", text: more }) : null,
  ];
}

/** How many of a group's topics the list shows before «+n». */
const TOPICS_SHOWN = 8;

/** A group's topics: the first ones, and a button for the rest of a long list. */
function topicList(t) {
  if (!t.topics.length) return null;
  // One more than those takes no more room than the button that would hide it.
  const shown = t.topics.length === TOPICS_SHOWN + 1 ? t.topics.length : TOPICS_SHOWN;
  const items = t.topics.map((text, i) => h("li", { dir: "auto", text, hidden: i >= shown }));
  const rest = items.slice(shown);
  const more = h("button", { class: "btn ghost tm-more", type: "button", "aria-expanded": "false", text: tx("{0} more", rest.length) });
  more.addEventListener("click", () => {
    const open = more.getAttribute("aria-expanded") !== "true";
    for (const item of rest) item.hidden = !open;
    more.setAttribute("aria-expanded", String(open));
    more.textContent = open ? tx("Show less") : tx("{0} more", rest.length);
  });
  return h("ul", { class: "tm-topics", "aria-label": tx("Topics") }, items, rest.length ? h("li", { class: "tm-rest" }, more) : null);
}

/** How many of the requests first sent to a group stayed there, in the period shown. */
const stayedText = (t) => (t.requests.sent ? tx("Stayed here: {0} of {1}", fmtNumber(t.requests.stayed), fmtNumber(t.requests.sent)) : tx("No requests"));

/**
 * Saves a setting changed at once, one request at a time: what is chosen while one is being saved follows it, so the last
 * choice holds however late an answer comes. `done` runs once nothing is left to save, or it failed: the page then shows
 * what the server has. True for the change that saved, false for one that was left to it.
 */
function lastWins(save, done) {
  let wanted;
  let running = false;
  return async (value) => {
    wanted = value;
    if (running) return false;
    running = true;
    try {
      let sent;
      do await save((sent = wanted));
      while (sent !== wanted);
      return true;
    } finally {
      running = false;
      done();
    }
  };
}

/**
 * The requests that stayed in the group they first went to: `counts`, one cell per group in the list's order, and `period`,
 * the days they are counted over (the numbers change in place; only the period asked for last counts).
 */
function requestCounts(list) {
  let asked = 0;
  const counts = list.teams.map((t) => h("td", { class: "small tm-line", "data-label": tx("Requests"), text: stayedText(t) }));
  const days = periodPick(list.days, (n, e) =>
    safely(async () => {
      const mine = ++asked;
      const read = await api("GET", `/teams?days=${n}`).catch((err) => {
        if (mine === asked) throw err;
      });
      if (mine !== asked) return;
      const now = new Map(read.teams.map((t) => [t.id, t]));
      list.teams.forEach((t, i) => now.has(t.id) && (counts[i].textContent = stayedText(now.get(t.id))));
      days.show(n);
      announce(tx("{0} days", n));
    })(e),
  );
  const help = helpToggle(tx("Of the requests that first went there, how many stayed: neither the person who wrote nor an operator moved them."));
  const period = h("div", { class: "tm-period" }, h("span", { class: "tm-period-name" }, h("span", { class: "muted small", text: tx("Requests of the last") }), help.button), days.el, help.text);
  return { counts, period };
}

/** Who chooses a request's group: the person who writes, or its topics. Saved at once. */
function choiceBox(list, W, write) {
  const save = lastWins(
    async (choice) => (list.choice = (await api("PUT", "/team-settings", { choice })).choice),
    // Not saved: the choice in force stays marked.
    () => box.querySelectorAll("input").forEach((r) => (r.checked = r.value === list.choice)),
  );
  const choose = (value, text, hint, more) => {
    const input = h("input", { type: "radio", name: "choice", value, checked: list.choice === value, disabled: !write });
    input.addEventListener("change", safely(async () => (await save(value)) && toast(tx("Saved."))));
    return check(input, text, hint, more);
  };
  const box = h(
    "fieldset",
    { class: "tm-choice" },
    h("legend", {}, h("h2", { text: W.choice })),
    choose("visitor", tx("The person who writes"), W.visitor),
    choose("auto", tx("Automatic, by topic"), W.auto, tx("Only the topics decide, or the name when the person asks for that one. The person reads where the request goes and can change it, also before sending it, until someone answers.")),
  );
  return box;
}

/** The group's dialog: name, what it handles, its topics, members, hours, contacts. */
function teamForm(t, list, onSaved) {
  const name = h("input", { name: "name", required: true, maxlength: 60, value: t?.name ?? "", dir: "auto" });
  const description = h("textarea", { name: "description", rows: 2, maxlength: 200, dir: "auto" });
  description.value = t?.description ?? "";
  // As tall as the topics there are, up to ten.
  const topics = h("textarea", { name: "topics", rows: Math.min(10, Math.max(4, (t?.topics.length ?? 0) + 1)), dir: "auto" });
  topics.value = (t?.topics ?? []).join("\n");
  const people = list.people ?? [];
  const boxes = people.map((p) => h("input", { type: "checkbox", value: p.id, checked: !!t?.memberIds.includes(p.id) }));
  const members = h(
    "fieldset",
    { class: "box", name: "memberIds" },
    h("legend", { text: tx("People") }),
    people.length
      ? h("div", { class: "tm-people" }, people.map((p, i) => check(boxes[i], h("span", { dir: "auto", text: p.name }))))
      : h("p", { class: "muted small", style: "margin:0", text: tx("Nobody in the team may reply to visitors yet.") }),
    h("p", { class: "muted small", style: "margin:0", text: tx("They get its requests' alerts. Everyone still sees every request.") }),
  );
  // Hours: the general ones, or its own week in its time zone (the general special days still hold).
  const s = stateOf(t?.hours ?? null);
  s.always = !t?.hours;
  const zone = zoneSelect(s.timeZone, { name: "hours.timeZone", required: true });
  zone.addEventListener("input", () => (s.timeZone = zone.value));
  const week = weekBox(s, { write: true, changed: () => markUnsaved(form) });
  const own = h("div", { class: "hours-schedule" }, narrow(field(tx("Time zone"), zone)), week.el, h("p", { class: "muted small", style: "margin:0", text: tx("The special days of the general hours hold here too, unless this week says otherwise.") }));
  const mode = (general, label) => {
    const input = h("input", { type: "radio", name: "team-hours", value: general ? "general" : "own", checked: s.always === general });
    input.addEventListener("change", () => {
      s.always = general;
      own.hidden = general;
    });
    return h("label", { class: "check" }, input, h("span", { text: label }));
  };
  own.hidden = s.always;
  const hours = h("fieldset", { class: "box" }, h("legend", { text: tx("Opening hours") }), mode(true, tx("Same as the general hours")), mode(false, tx("Its own hours")), own);
  // Contacts for when nobody of it can answer; empty: the assistant's.
  const url = h("input", { name: "contacts.url", type: "url", maxlength: 2048, value: t?.contacts?.url ?? "", placeholder: tx("e.g. {0}", "https://www.example.com/contacts") });
  const phone = h("input", { name: "contacts.phone", type: "tel", maxlength: 40, value: t?.contacts?.phone ?? "" });
  const email = h("input", { name: "contacts.email", type: "email", maxlength: 320, value: t?.contacts?.email ?? "" });
  const contacts = h(
    "fieldset",
    { class: "box" },
    h("legend", { text: tx("Contacts when nobody can answer") }),
    h("p", { class: "muted small", style: "margin:0", text: tx("Shown to people who chose it while nobody of it can answer. Empty: the assistant's contacts.") }),
    field(tx("Contact page (optional)"), url),
    row(field(tx("Phone (optional)"), phone), field(tx("E-mail (optional)"), email, tx("Also gets the e-mails about its waiting requests, when e-mail to the office is on."))),
  );
  const msg = h("div");
  const base = t ? { revision: t.revision } : null;
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const body = {
            name: name.value.trim(),
            description: description.value.trim(),
            topics: topics.value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean),
            memberIds: boxes.filter((b) => b.checked).map((b) => b.value),
            hours: s.always ? null : { timeZone: s.timeZone, weekly: Object.fromEntries(DAY_KEYS.map((d) => [d, savedRanges(s.weekly[d])])), exceptions: t?.hours?.exceptions ?? [] },
            contacts: { url: url.value.trim() || null, phone: phone.value.trim() || null, email: email.value.trim() || null },
          };
          try {
            if (t) {
              const texts =
                list.label === "offices"
                  ? { ask: tx("Someone else saved this office meanwhile. Replace their version with yours? To see their changes, close this window and open the office again."), notSaved: tx("Not saved. To see their changes, close this window and open the office again.") }
                  : { ask: tx("Someone else saved this group meanwhile. Replace their version with yours? To see their changes, close this window and open the group again."), notSaved: tx("Not saved. To see their changes, close this window and open the group again.") };
              if (!(await savedMeanwhile("PUT", `/teams/${encodeURIComponent(t.id)}`, body, base, texts, msg))) return;
            } else await api("POST", "/teams", body);
            saved();
            announce(tx("Saved."));
            onSaved();
          } catch (err) {
            const general = err.details?.reason === "team_topic" && err.details.topics?.[0];
            msg.replaceChildren(errorNotice(general ? Object.assign(new Error(tx("“{0}” fits any request: name a subject, e.g. identity card.", general)), { field: topics }) : err, form));
          }
        }),
    },
    field(tx("Name"), name, tx("As people who write see it.")),
    field(tx("What it handles (optional)"), description, tx("One sentence, e.g. local taxes and payments. It puts the likelier ones at the top of the list; for requests to arrive by themselves, add topics. People who write do not see it.")),
    field(
      tx("Topics (optional)"),
      topics,
      tx("One per line. The more precise, the safer: “change of residence” rather than “residence”. “Visit”, “refund” or “certificates” alone are too general: better “guided visit”, “waste tax refund”, “birth certificate”."),
      tx("When the choice is automatic, a request that names one of them comes here. When the person who writes chooses, they help the assistant suggest the right one. People who write do not see them."),
    ),
    members,
    hours,
    contacts,
    formActions(h("button", { class: "btn primary", type: "submit", text: t ? tx("Save") : tx("Add") }), { msg }),
  );
  const saved = guardUnsaved(form);
  return form;
}

export async function teams(main) {
  const list = await api("GET", "/teams");
  keep(list);
  const W = teamWords(list.label);
  const write = allowed("config:write");
  const open = (t) => {
    const dlg = modal(t ? W.edit : W.add, teamForm(t, list, () => (dlg.close(), route())), { wide: true });
  };
  // One move at a time, until the page shows it: a second one worked out from the order before would undo it.
  let moving = false;
  const move = (t, by) => async () => {
    const ids = list.teams.map((x) => x.id);
    const at = ids.indexOf(t.id);
    if (moving || !ids[at + by]) return;
    ids.splice(at, 1);
    ids.splice(at + by, 0, t.id);
    moving = true;
    try {
      await api("PUT", "/team-order", { ids });
    } catch (err) {
      moving = false;
      throw err;
    }
    announce(by < 0 ? tx("“{0}” moved up.", t.name) : tx("“{0}” moved down.", t.name));
    route();
  };
  const names = new Map((list.people ?? []).map((p) => [p.id, p.name]));
  const requests = requestCounts(list);
  const remove = async (t) => {
    const offices = list.label === "offices";
    const question = offices ? ask(tx("Delete the office «{0}»? Its requests go back to the general queue."), t.name) : ask(tx("Delete the group «{0}»? Its requests go back to the general queue."), t.name);
    const limited = h("p", { text: offices ? tx("An assistant that offers only this office will offer none.") : tx("An assistant that offers only this group will offer none.") });
    if (!(await confirmAction(question, tx("Delete"), { details: limited }))) return;
    await deleteItem(`/teams/${encodeURIComponent(t.id)}`);
    announce(offices ? tx("Office “{0}” deleted.", t.name) : tx("Group “{0}” deleted.", t.name));
    route();
  };
  const item = (t, i) => {
    const run = (action) => (trigger) => safely(action)({ currentTarget: trigger });
    return h(
      "tr",
      { "data-row": t.id },
      h("td", {}, h("b", { dir: "auto", text: t.name }), t.description ? h("div", { class: "small muted", dir: "auto", text: t.description }) : null, topicList(t)),
      h("td", { class: "tm-line", "data-label": tx("Status") }, statusLine(t)),
      h("td", { "data-label": tx("People"), dir: "auto" }, t.memberIds.length ? fewNames(t.memberIds.map((id) => names.get(id) ?? "—")) : tx("Everyone who may reply")),
      h("td", { class: "tm-line", "data-label": tx("Opening hours") }, t.hours ? tx("Its own hours") : tx("General hours"), t.contacts ? h("div", { class: "small muted", text: tx("Own contacts") }) : null),
      requests.counts[i],
      write
        ? h(
            "td",
            { class: "row keep-line" },
            rowAction("edit", tx("Edit"), { "aria-label": tx("Edit: {0}", t.name), onclick: () => open(t) }),
            rowMenu(tx("More actions for {0}", t.name), [
              i > 0 ? { glyph: "up", label: tx("Move up"), run: run(move(t, -1)) } : null,
              i < list.teams.length - 1 ? { glyph: "down", label: tx("Move down"), run: run(move(t, 1)) } : null,
              { glyph: "trash", label: tx("Delete"), danger: true, run: run(() => remove(t)) },
            ]),
          )
        : null,
    );
  };
  // The word: «Offices» or «Groups».
  const label = h("select", { name: "label", disabled: !write }, h("option", { value: "groups", text: tx("Groups"), selected: list.label === "groups" }), h("option", { value: "offices", text: tx("Offices"), selected: list.label === "offices" }));
  const saveLabel = lastWins(
    async (word) => (list.label = (await api("PUT", "/team-settings", { label: word })).label),
    () => (label.value = list.label),
  );
  label.addEventListener("change", safely(async () => {
    if (!(await saveLabel(label.value))) return;
    // The page's title and the tab's read the word before the page asks for its groups again.
    keep(list);
    announce(tx("Saved."));
    route();
  }));
  main.append(
    ...present(
      h("p", { class: "muted", style: "margin-top:0", text: W.intro }),
      h(
        "div",
        { class: "row tm-bar" },
        write ? h("button", { class: "btn primary", type: "button", text: W.add, onclick: () => open(null) }) : null,
        // The word the whole console uses for them: one choice, beside the button instead of in a card of its own.
        h("label", { class: "tm-word", title: tx("Offices suits a public office; groups any other team.") }, h("span", { text: tx("Name in the console") }), label),
      ),
      ...(list.teams.length ? [h("div", { class: "card" }, choiceBox(list, W, write))] : []),
      h(
        "div",
        { class: "card" },
        list.teams.length
          ? [
              requests.period,
              h("table", { class: "stacked" }, headRow(W.one, tx("Status"), tx("People"), tx("Opening hours"), tx("Requests"), ...(write ? [""] : [])), h("tbody", {}, list.teams.map(item))),
            ]
          : h("p", { class: "muted", style: "margin:0", text: tx("None yet: every request is in the general queue.") }),
      ),
    ),
  );
}

/**
 * «Transfer to…» in the Inbox: another group (or the general queue) or a colleague, and a note for who gets it. In
 * a group's queue a request a person handles leaves them and waits; a colleague has it at once, so that it is always
 * somebody's. The visitor reads that it moved. `done(person)` after it moved, `person`: to a colleague. `move` runs the
 * request to the server, sent by a button of the dialog, for a page that follows what changes it. `until`: by when a reply
 * still reaches the person, where the channel has a limit: whoever gets it must be there before.
 */
export async function transferDialog(conv, done, move = (send) => send(), until = null) {
  const [list, people] = await Promise.all([api("GET", "/teams"), colleaguesOf(conv.id)]);
  const current = conv.team?.id ?? null;
  const queues = [...list.teams.map((t) => ({ id: t.id, name: t.name, open: t.status.open })), { id: null, name: tx("General queue"), open: true }].filter((t) => t.id !== current);
  const colleagues = people.filter((p) => p.id !== conv.assignee?.id);
  const options = [...queues.map((t) => ({ ...t, body: { teamId: t.id } })), ...colleagues.map((p) => ({ ...p, person: true, body: { userId: p.id } }))];
  // None chosen for one: a press too many would send it to the first.
  const radios = options.map((o, i) => h("input", { type: "radio", name: "to", value: String(i), required: true }));
  const picked = () => options[radios.findIndex((r) => r.checked)];
  const note = h("textarea", { name: "note", rows: 3, maxlength: 500, dir: "auto" });
  const msg = h("div");
  /** What becomes of the request with the choice made; until then, what to do. */
  const words = (to) =>
    !to
      ? tx("Choose who gets it.")
      : !to.person
        ? conv.mode === "human"
          ? tx("The request leaves you and waits in that queue. The person who wrote is told it was passed on.")
          : tx("The request moves to that queue and goes on waiting.")
        : present(
            tx("The request goes to {0} at once. The person who wrote sees their name.", to.name),
            to.state === "away"
              ? tx("They show as away now: until they open it, the list says that they have not.")
              : to.state === "available"
                ? null
                : tx("They are not connected now: until they open it, the list says that they have not."),
          ).join(" ");
  // The place of the longest one from the start, so that a choice moves neither the note nor the buttons.
  const longest = [null, ...options].map(words).reduce((a, b) => (b.length > a.length ? b : a));
  const what = h("div", { class: "ib-outcome" });
  const form = h(
    "form",
    {
      class: "form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          msg.replaceChildren();
          const to = picked();
          if (!to) return;
          const body = {
            ...to.body,
            fromTeamId: current,
            ...(note.value.trim() ? { note: note.value.trim() } : {}),
            // As the caller saw it: nobody (waiting) or the person handling it; an API key's request is not checked. And the
            // group it was in: a colleague's move meanwhile stands.
            ...(conv.mode !== "human" ? { ifHandledBy: null } : conv.assignee?.id ? { ifHandledBy: conv.assignee.id } : {}),
          };
          try {
            await move(() => api("POST", `/conversations/${encodeURIComponent(conv.id)}/transfer`, body), e.submitter);
            saved();
            dlg.close();
            announce(tx("Transferred to {0}.", to.name));
            done(!!to.person);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
            // Moved or taken by a colleague meanwhile: the list behind shows it as it is now.
            if (err.status === 409) done();
          }
        }),
    },
    options.length
      ? h(
          "fieldset",
          { class: "box", "data-unsaved": "ignore" },
          h("legend", { text: tx("Pass it to") }),
          queues.map((t, i) => h("label", { class: "check" }, radios[i], h("span", {}, h("span", { dir: "auto", text: t.name }), t.open ? null : h("span", { class: "muted small", text: ` · ${tx("Not available now")}` })))),
          // Named only beside groups: alone they need no heading.
          colleagues.length ? h("div", { class: "ib-people", role: "group", "aria-label": tx("Colleagues") }, queues.length ? h("p", { class: "small muted ib-people-of", text: tx("Colleagues") }) : null, colleagues.map((p, i) => colleagueOption(radios[queues.length + i], p))) : null,
        )
      : notice(tx("Nobody else can answer requests of this channel.")),
    field(tx("Note (optional)"), note, tx("For the people who get it, e.g. what was already checked. People who write do not see it.")),
    options.length ? what : null,
    until ? h("p", { class: "hint", text: until }) : null,
    formActions(h("button", { class: "btn primary", type: "submit", disabled: !options.length, text: tx("Transfer") }), { msg, saves: false }),
  );
  const say = () => what.replaceChildren(h("div", { class: "notice", "aria-hidden": "true", text: longest }), notice(words(picked())));
  form.addEventListener("change", say);
  say();
  const saved = guardNote(form);
  const dlg = modal(tx("Transfer the request"), form);
}

/** What happened to a request's group, read once for both places that show it (the header and the details beside it). */
export const teamEventsOf = (id) => api("GET", `/conversations/${encodeURIComponent(id)}/teams`).catch(() => []);

/** A request passed on, to a group or to a colleague. */
const handed = (e) => e.kind === "transferred" || e.kind === "passed";

/** What happened to a request, in a line. */
function eventLine(e) {
  const to = e.team?.name ?? tx("the general queue");
  if (e.kind === "passed") return tx("{0} passed it to {1}", e.actor?.name ?? "—", e.to?.name ?? "—");
  if (e.kind === "returned") return tx("{0} can no longer answer: it is waiting again", e.to?.name || "—");
  if (e.kind === "proposed") return tx("The assistant suggested {0}", to);
  if (e.kind === "assigned") return e.note ? tx("It went to {0} by itself, for the topic “{1}”", to, e.note) : tx("It went to {0} by itself", to);
  if (e.kind === "chosen" && e.from) return tx("The person who wrote moved it from {0} to {1}", e.from.name, to);
  if (e.kind === "chosen") return e.team ? tx("The person who wrote chose {0}", to) : tx("The person who wrote chose the general queue");
  return e.from ? tx("{0} moved it from {1} to {2}", e.actor?.name ?? "—", e.from.name, to) : tx("{0} moved it to {1}", e.actor?.name ?? "—", to);
}

/** The notes a request was passed on with, for its thread: when each was written, and its card (inboxNotes.js noteCard's look). */
export const passedNotes = (events) =>
  (events ?? [])
    .filter((e) => handed(e) && e.note)
    .map((e) => ({
      createdAt: e.at,
      card: (when) =>
        h(
          "div",
          { class: "ib-internal ib-passed", role: "note", "aria-label": eventLine(e), "data-at": e.at },
          h("div", { class: "ib-msg-who" }, h("b", { dir: "auto", text: eventLine(e) }), h("time", { datetime: e.at, title: fmtDate(e.at), text: when })),
          h("div", { class: "ib-internal-text", dir: "auto", text: e.note }),
        ),
    }));

/**
 * A request's group and what happened to it (proposed, chosen, gone there by itself, moved or passed to a colleague with a note), once `events` (teamEventsOf) is read:
 * the latest note for the people who get it, then the history, folded. `team`: also a line naming its group (the header
 * on a narrower screen, which has no details column).
 */
export function teamHistory(events, team) {
  const W = teamWords();
  const box = h("div", { class: "ib-team-history" });
  if (team !== undefined) box.append(h("div", { class: "ib-team-line" }, h("span", { class: "muted", text: `${W.one}: ` }), h("span", { dir: "auto", text: team?.name ?? W.none })));
  events.then((list) => {
    if (!list.length) return;
    const last = [...list].reverse().find(handed);
    box.append(
      ...present(
        last?.note ? h("div", { class: "ib-team-note", role: "note" }, h("b", { text: tx("Note from {0}:", last.actor?.name ?? "—") }), " ", h("span", { dir: "auto", text: last.note })) : null,
        h(
          "details",
          { class: "ib-team-events" },
          h("summary", { text: me?.teams?.count ? W.history : tx("What happened to it") }),
          h("ol", {}, list.map((e) => h("li", {}, h("span", { dir: "auto", text: eventLine(e) }), handed(e) && e.note && e !== last ? h("q", { dir: "auto", text: e.note }) : null, h("span", { class: "muted", text: ` · ${fmtDate(e.at)}` })))),
        ),
      ),
    );
  });
  return box;
}

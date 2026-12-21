// ------------------------------------------------------------------ operator hours (when people answer requests for a person)
// A thin page over GET and PUT /v1/admin/operator-hours: the server checks the schedule and computes whether it is open now.
import { allowed, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { announce, api, busySubmit, errorNotice, guardUnsaved, h, markUnsaved, notice, present, readOnly, viewerZone, helpLine } from "../lib/ui.js";
import { field, narrow } from "../lib/form.js";

/** As the server: at most this many ranges on a day, and this many special days. */
const MAX_RANGES = 4;
const MAX_EXCEPTIONS = 200;
export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** Week day names in the console's language, Monday first (1 January 2024 was a Monday). */
const dayName = (i) => {
  const name = new Intl.DateTimeFormat(LANG, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i)));
  return name.charAt(0).toLocaleUpperCase(LANG) + name.slice(1);
};

/** A day in a time zone as YYYY-MM-DD. */
const dayIn = (at, timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const clockIn = (at, timeZone) => new Intl.DateTimeFormat(LANG, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

/** When something happens, in the schedule's time zone: "today at 09:00", "tomorrow at 09:00", "Monday 15 December at 09:00". */
export function whenText(iso, timeZone, now = new Date()) {
  const at = new Date(iso);
  const days = Math.round((Date.parse(dayIn(at, timeZone)) - Date.parse(dayIn(now, timeZone))) / 86_400_000);
  const time = clockIn(at, timeZone);
  if (days === 0) return tx("today at {0}", time);
  if (days === 1) return tx("tomorrow at {0}", time);
  return tx("{0} at {1}", new Intl.DateTimeFormat(LANG, { timeZone, weekday: "long", day: "numeric", month: "long" }).format(at), time);
}

/** The saved schedule's state now, as GET says it (null: no schedule, always open). */
export function statusText(status, timeZone, now = new Date()) {
  // No schedule: the choice «At any time» above says it already.
  if (!status) return null;
  if (status.open) {
    if (!status.closesAt) return tx("Now: someone from the team is available.");
    const closes = new Date(status.closesAt);
    return dayIn(closes, timeZone) === dayIn(now, timeZone)
      ? tx("Now: someone from the team is available until {0}.", clockIn(closes, timeZone))
      : tx("Now: someone from the team is available. Next closing: {0}.", whenText(status.closesAt, timeZone, now));
  }
  return status.opensAt ? tx("Now: outside hours. Next opening: {0}.", whenText(status.opensAt, timeZone, now)) : tx("Now: outside hours, with no opening in the next 400 days.");
}

/** The Inbox's line while the saved schedule is closed; null while open or without a schedule. */
export function outsideHoursBanner(view, now = new Date()) {
  if (!view?.hours || !view.status || view.status.open) return null;
  const tz = view.hours.timeZone;
  const when = view.status.opensAt ? whenText(view.status.opensAt, tz, now) : null;
  const text =
    view.hours.outsideHours === "message"
      ? when
        ? tx("Outside operator hours. Requests received now will be answered from {0}.", when)
        : tx("Outside operator hours. Requests received now wait here until the team is back.")
      : when
        ? tx("Outside operator hours, next opening {0}. Whoever asks for a person now gets the contacts, and no request comes in here.", when)
        : tx("Outside operator hours. Whoever asks for a person now gets the contacts, and no request comes in here.");
  return h("p", { class: "notice warn", role: "status" }, text, " ", h("a", { href: "#/hours", text: tx("Operator hours") }));
}

/** An end at midnight: the server's "24:00", "00:00" in the form's state (its list shows it as 24:00, timeSelect). */
const shownEnd = (to) => (to === "24:00" ? "00:00" : to);
const savedEnd = (to) => (to === "00:00" ? "24:00" : to);
/** A day's ranges as the API takes them (1.0.55: also a group's own week). */
export const savedRanges = (list) => list.map((r) => ({ from: r.from, to: savedEnd(r.to) }));
const copyRanges = (ranges) => ranges.map((r) => ({ from: r.from, to: r.to }));

/** The day's times in quarter hours, 00:00 to 23:45. */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

/**
 * A start or an end of a range, picked from the day's quarter hours in the 24-hour clock, whatever the browser's
 * language (a time field follows the browser's and shows 09:00 AM in an English one), as working hours are set in
 * Google Calendar and Zendesk. An end runs from 00:15 to 24:00, midnight, which the form's state keeps as "00:00"
 * (stateOf); a saved time between quarters (08:50) is kept in the list at its place.
 */
export function timeSelect(value, end, attrs) {
  const minutes = (t) => (end && t === "00:00" ? 1440 : Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const times = end ? [...QUARTERS.slice(1), "00:00"] : QUARTERS;
  const list = value && !times.includes(value) ? [...times, value].sort((a, b) => minutes(a) - minutes(b)) : times;
  const el = h(
    "select",
    { ...attrs, style: "width:auto" },
    // A new range without a time yet: nothing chosen, and the form asks for it on saving.
    value ? null : h("option", { value: "", text: "--:--" }),
    list.map((t) => h("option", { value: t, text: end && t === "00:00" ? "24:00" : t })),
  );
  el.value = value ?? "";
  return el;
}

/** A time zone's offset from UTC now, as "UTC+01:00" (UTC±00:00 for none). */
function offsetOf(zone, at) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
    return name === "GMT" ? "UTC±00:00" : name.replace(/^GMT/, "UTC");
  } catch {
    return "";
  }
}

/**
 * The time zones the browser knows (IANA names), each with its offset now, the saved one kept even when the browser
 * does not list it: a list to pick from (GitHub's and Google Calendar's time zone settings), searchable by typing its
 * first letters, instead of a name to type.
 */
export function zoneSelect(value, attrs) {
  const known = Intl.supportedValuesOf?.("timeZone") ?? [];
  const zones = value && !known.includes(value) ? [...known, value].sort() : known;
  const now = new Date();
  const el = h(
    "select",
    attrs,
    zones.map((z) => {
      const offset = offsetOf(z, now);
      return h("option", { value: z, text: offset ? `${z} (${offset})` : z });
    }),
  );
  el.value = value;
  return el;
}

/** The form's state from a saved schedule, or a starting one: Monday to Friday 9:00–17:00 in the browser's time zone. */
export function stateOf(hours) {
  return {
    always: !hours,
    timeZone: hours?.timeZone ?? (viewerZone() === "UTC" ? "Europe/Rome" : viewerZone()),
    weekly: Object.fromEntries(DAY_KEYS.map((d, i) => [d, hours ? (hours.weekly?.[d] ?? []).map((r) => ({ from: r.from, to: shownEnd(r.to) })) : i < 5 ? [{ from: "09:00", to: "17:00" }] : []])),
    exceptions: (hours?.exceptions ?? []).map((e) => ({ date: e.date, yearly: !!e.yearly, ranges: e.ranges.map((r) => ({ from: r.from, to: shownEnd(r.to) })), note: e.note ?? "" })),
    outsideHours: hours?.outsideHours ?? "contact",
    message: hours?.message ?? "",
    // Versions in other languages (set through the API): kept as they are.
    messages: hours?.messages,
  };
}

/** PUT /operator-hours's body from the form's state. */
export function inputOf(s) {
  if (s.always) return { hours: null };
  const ranges = (list) => list.map((r) => ({ from: r.from, to: savedEnd(r.to) }));
  return {
    hours: {
      timeZone: s.timeZone.trim(),
      weekly: Object.fromEntries(DAY_KEYS.map((d) => [d, ranges(s.weekly[d])])),
      exceptions: s.exceptions.map((e) => ({ date: e.date, yearly: e.yearly, ranges: ranges(e.ranges), note: e.note.trim() || null })),
      outsideHours: s.outsideHours,
      message: s.message.trim() || null,
      ...(s.messages ? { messages: s.messages } : {}),
    },
  };
}

/**
 * The week's ranges (operator hours, and a group's own, 1.0.55): `s.weekly` changes in place, `changed` after each
 * change. `rangesBox` draws one day's ranges (also a special day's).
 */
export function weekBox(s, { write, changed }) {
  /** A day's ranges (week day or special day): times, Remove, Add a range; "Closed" when none. */
  const rangesBox = (ranges, name, label) => {
    const box = h("div", { class: "hours-ranges" });
    const redraw = (focusLast = false) => {
      box.replaceChildren(
        ...present(ranges.map((r, i) => {
          const from = timeSelect(r.from, false, { name: `${name}.${i}.from`, required: true, "aria-label": tx("{0}, range {1}: from", label, i + 1), "data-label": tx("{0}, range {1}: from", label, i + 1) });
          const to = timeSelect(r.to, true, { name: `${name}.${i}.to`, required: true, "aria-label": tx("{0}, range {1}: to", label, i + 1), "data-label": tx("{0}, range {1}: to", label, i + 1) });
          from.addEventListener("input", () => (r.from = from.value));
          to.addEventListener("input", () => (r.to = to.value));
          return h(
            "span",
            { class: "hours-range" },
            from,
            h("span", { "aria-hidden": "true", text: "–" }),
            to,
            write
              ? h("button", {
                  class: "btn ghost small",
                  type: "button",
                  text: tx("Remove"),
                  "aria-label": tx("Remove range {0} of {1}", i + 1, label),
                  onclick: () => {
                    ranges.splice(i, 1);
                    redraw();
                    changed();
                    box.querySelector("select, button")?.focus();
                  },
                })
              : null,
          );
        }),
        ranges.length ? null : h("span", { class: "muted", text: tx("Closed") }),
        write && ranges.length < MAX_RANGES
          ? h("button", {
              class: "btn small",
              type: "button",
              text: tx("Add a range"),
              "aria-label": tx("Add a range to {0}", label),
              onclick: () => {
                const last = ranges.at(-1);
                ranges.push(!last ? { from: "09:00", to: "13:00" } : last.to && last.to <= "14:00" && last.to !== "00:00" ? { from: "14:00", to: "17:00" } : { from: "", to: "" });
                redraw(true);
                changed();
              },
            })
          : null,
        ),
      );
      if (focusLast) box.querySelectorAll("select")[ranges.length * 2 - 2]?.focus();
    };
    redraw();
    return { el: box, redraw };
  };

  // Week days.
  const dayBoxes = {};
  const days = h(
    "fieldset",
    { class: "box", name: "hours.weekly" },
    h("legend", { text: tx("Weekly hours") }),
    DAY_KEYS.map((d, i) => {
      dayBoxes[d] = rangesBox(s.weekly[d], `hours.weekly.${d}`, dayName(i));
      return h("div", { class: "hours-day" }, h("strong", { text: dayName(i) }), dayBoxes[d].el);
    }),
    write
      ? h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn small",
            type: "button",
            text: tx("Copy Monday's hours to Tuesday–Friday"),
            onclick: () => {
              for (const d of ["tue", "wed", "thu", "fri"]) {
                s.weekly[d].splice(0, s.weekly[d].length, ...copyRanges(s.weekly.mon));
                dayBoxes[d].redraw();
              }
              changed();
              announce(tx("Monday's hours copied to Tuesday–Friday."));
            },
          }),
        )
      : null,
    h("p", { class: "muted small", style: "margin:0", text: tx("To stay open past midnight, end the day at 24:00 and start the next day at 00:00.") }),
  );
  return { el: days, rangesBox };
}

export async function hours(main) {
  const [view, mail] = await Promise.all([api("GET", "/operator-hours"), api("GET", "/handoff-mail")]);
  // The schedule redraws its own box after a save; the e-mail to the office is a form of its own below it.
  const box = h("div");
  main.append(box, mailCard(mail));
  draw(box, view);
}

function draw(main, view, savedNotice = false) {
  const write = allowed("config:write");
  const s = stateOf(view.hours);
  const msg = h("div", {}, savedNotice ? notice(tx("Saved.")) : null);
  // Adding or removing a range is a change too (no input event): the form is made below, before any click.
  const changed = () => markUnsaved(form);

  const { el: days, rangesBox } = weekBox(s, { write, changed });

  // Special days (holidays, days with other hours).
  const exceptionList = h("div");
  const addException = h("button", {
    class: "btn small",
    type: "button",
    text: tx("Add a special day"),
    onclick: () => {
      s.exceptions.push({ date: "", yearly: false, ranges: [], note: "" });
      drawExceptions();
      changed();
      exceptionList.querySelectorAll("input[type=date]")[s.exceptions.length - 1]?.focus();
    },
  });
  const drawExceptions = () => {
    exceptionList.replaceChildren(
      ...present(s.exceptions.map((e, i) => {
        const label = e.date ? tx("Special day {0} ({1})", i + 1, e.date) : tx("Special day {0}", i + 1);
        const date = h("input", { type: "date", name: `hours.exceptions.${i}.date`, value: e.date, required: true, "aria-label": tx("Special day {0}: date", i + 1), "data-label": tx("Special day {0}: date", i + 1) });
        date.addEventListener("input", () => (e.date = date.value));
        const yearly = h("input", { type: "checkbox", name: `hours.exceptions.${i}.yearly`, checked: e.yearly });
        yearly.addEventListener("change", () => (e.yearly = yearly.checked));
        const note = h("input", { name: `hours.exceptions.${i}.note`, value: e.note, maxlength: 100, placeholder: tx("e.g. Christmas"), "aria-label": tx("Special day {0}: note for the team (optional)", i + 1), "data-label": tx("Special day {0}: note for the team", i + 1) });
        note.addEventListener("input", () => (e.note = note.value));
        return h(
          "div",
          { class: "hours-day" },
          h("div", { class: "hours-date" }, date, h("label", { class: "check small" }, yearly, tx("Every year"))),
          h(
            "div",
            { class: "hours-date" },
            rangesBox(e.ranges, `hours.exceptions.${i}.ranges`, label).el,
            h(
              "div",
              { class: "row" },
              h("span", { style: "flex:1 1 200px" }, note),
              write
                ? h("button", {
                    class: "btn ghost small",
                    type: "button",
                    text: tx("Remove the day"),
                    "aria-label": tx("Remove {0}", label),
                    onclick: () => {
                      s.exceptions.splice(i, 1);
                      drawExceptions();
                      changed();
                      addException.focus();
                    },
                  })
                : null,
            ),
          ),
        );
      }),
      s.exceptions.length ? null : h("p", { class: "muted small", style: "margin:0", text: tx("No special days.") }),
      ),
    );
    addException.hidden = !write || s.exceptions.length >= MAX_EXCEPTIONS;
  };
  drawExceptions();
  const exceptions = h(
    "fieldset",
    { class: "box", name: "hours.exceptions" },
    h("legend", { text: tx("Special days") }),
    h("p", { class: "muted small", style: "margin:0", text: tx("Holidays and days with other hours. A day without ranges is closed. A date of one year wins over the same day every year.") }),
    exceptionList,
    h("div", { class: "row" }, addException),
  );

  // Outside hours.
  const message = h("textarea", { name: "hours.message", rows: 3, maxlength: 1000, dir: "auto", value: s.message });
  message.addEventListener("input", () => (s.message = message.value));
  // Optional, said in its label (GOV.UK); the hint says what an empty one gives.
  const messageField = field(
    tx("Message outside hours (optional)"),
    message,
    tx("Empty: a built-in text in the visitor's language."),
    tx("The built-in text says that nobody is available now and when the team is back. The contacts of the assistant's handoff settings follow the message."),
  );
  const outsideOption = (value, label, hint) => {
    const input = h("input", { type: "radio", name: "hours.outsideHours", value, checked: s.outsideHours === value });
    input.addEventListener("change", () => {
      s.outsideHours = value;
      messageField.hidden = value !== "contact";
    });
    return h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
  };
  messageField.hidden = s.outsideHours !== "contact";
  const outside = h(
    "fieldset",
    { class: "box" },
    h("legend", { text: tx("When a visitor asks for a person outside these hours") }),
    h(
      "div",
      { class: "choices" },
      outsideOption("contact", tx("Show the contacts"), tx("Nothing reaches the team. The visitor reads that nobody is available now, when the team is back, and the office's contacts.")),
      outsideOption("message", tx("Record the request"), tx("The request waits in the Inbox, marked as left outside hours. The visitor reads when the team will reply.")),
    ),
    messageField,
  );

  // Time zone.
  const zone = zoneSelect(s.timeZone, { name: "hours.timeZone", required: true });
  zone.addEventListener("input", () => (s.timeZone = zone.value));
  // A time zone's name is short: its field is as wide as the name needs. The list shows the zone chosen: the hint
  // says only what the name does not.
  const zoneField = narrow(field(tx("Time zone"), zone, tx("Changes of summer time are followed.")));

  const schedule = h("div", { class: "hours-schedule" }, zoneField, days, exceptions, outside);
  const modeOption = (always, label, hint) => {
    const input = h("input", { type: "radio", name: "hours-mode", value: always ? "always" : "schedule", checked: s.always === always });
    input.addEventListener("change", () => {
      s.always = always;
      schedule.hidden = always;
    });
    return h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
  };
  schedule.hidden = s.always;

  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const saved = await api("PUT", "/operator-hours", inputOf(s));
            done();
            announce(tx("Saved."));
            main.replaceChildren();
            draw(main, saved, true);
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h(
      "fieldset",
      { class: "field" },
      h("legend", { text: tx("When requests for a person are answered") }),
      h(
        "div",
        { class: "choices" },
        modeOption(true, tx("At any time"), tx("Requests come in at any hour.")),
        modeOption(false, tx("On a weekly schedule"), tx("Outside these hours people are told that nobody is available and when you are back.")),
      ),
    ),
    schedule,
    msg,
    write ? h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") })) : null,
  );
  const done = guardUnsaved(form);
  if (!write) readOnly(form);

  main.append(
    h(
      "div",
      { class: "card" },
      helpLine(tx("When your team answers requests."), tx("For every assistant with handoff to a person on. The chat tells people whether someone is available, and the Inbox says when it is outside hours."), "muted"),
      // With groups (1.0.55): these are the general hours, for the general queue and every group without its own.
      me?.teams?.count ? h("p", { class: "muted small", text: tx("These are the general hours: for requests in no group, and for groups that do not have their own. A group's own hours are set on its page.") }) : null,
      view.status ? h("p", { class: `notice${view.status.open ? "" : " warn"}`, role: "status", text: statusText(view.status, view.hours?.timeZone ?? "UTC") }) : null,
      write ? null : h("p", { class: "muted small", text: tx("Your role can see the operator hours but not change them.") }),
      form,
    ),
  );
}

// ------------------------------------------------------------------ e-mail to the office (1.0.55)
// GET and PUT /v1/admin/handoff-mail: the office's addresses get an e-mail when someone waits and nobody has the console
// open, or leaves a contact, and one reminder; POST .../test sends a test to the saved addresses.

/** The reminder's choices, in minutes; a value saved through the API that is not among them is offered too. */
const REMINDERS = [5, 10, 15, 30, 60, 120, 240];

/** The addresses typed, one per line or separated by commas or spaces, lower case, each once. */
export const addressesOf = (text) => [...new Set(text.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean))];

/** "After 15 minutes", "After 1 hour", "After 4 hours" (the API takes 5 to 240 minutes). */
const reminderLabel = (m) => (m === 60 ? tx("After 1 hour") : m % 60 === 0 ? tx("After {0} hours", m / 60) : tx("After {0} minutes", m));

export function mailCard(saved) {
  const write = allowed("config:write");
  const card = h("div", { class: "card", id: "handoff-mail" });
  const drawCard = (view, savedNotice = null) => {
    const msg = h("div", {}, savedNotice ? notice(savedNotice) : null);
    const list = h("textarea", { name: "addresses", rows: 3, dir: "ltr", spellcheck: "false", autocomplete: "off", value: view.addresses.join("\n"), placeholder: tx("e.g. {0}", "ufficio@example.org") });
    const choices = [...new Set([...REMINDERS, ...(view.reminderMinutes ? [view.reminderMinutes] : [])])].sort((a, b) => a - b);
    const reminder = h(
      "select",
      { name: "reminderMinutes" },
      choices.map((m) => h("option", { value: String(m), text: reminderLabel(m), selected: view.reminderMinutes === m })),
      h("option", { value: "", text: tx("No reminder"), selected: view.reminderMinutes === null }),
    );
    const test = h("button", {
      class: "btn",
      type: "button",
      text: tx("Send a test e-mail"),
      disabled: !view.mailConfigured || !view.addresses.length,
      onclick: async () => {
        // The test goes to the saved addresses: typed ones are saved first.
        if (addressesOf(list.value).join(" ") !== view.addresses.join(" ")) {
          msg.replaceChildren(notice(tx("Save the addresses first: the test goes to the saved ones."), true));
          return;
        }
        test.disabled = true;
        try {
          const r = await api("POST", "/handoff-mail/test");
          msg.replaceChildren(
            r.failed
              ? notice(tx("Test e-mail sent to {0} of {1} addresses. The mail server refused the others: whoever runs the server finds why in its log.", r.sent, r.sent + r.failed), true)
              : notice(plural(r.sent, tx("Test e-mail sent. Check the inbox, and the spam folder."), tx("Test e-mail sent to {0} addresses. Check their inboxes, and the spam folder.", r.sent))),
          );
          announce(r.failed ? tx("Some test e-mails were not sent.") : tx("Test e-mail sent."));
        } catch (err) {
          msg.replaceChildren(errorNotice(err));
        } finally {
          test.disabled = false;
        }
      },
    });
    const form = h(
      "form",
      {
        onsubmit: (e) =>
          busySubmit(e, async () => {
            try {
              const next = await api("PUT", "/handoff-mail", { addresses: addressesOf(list.value), reminderMinutes: reminder.value ? Number(reminder.value) : null });
              done();
              announce(tx("Saved."));
              drawCard(next, tx("Saved."));
            } catch (err) {
              msg.replaceChildren(errorNotice(err, form));
            }
          }),
      },
      // Two short fields, one under the other: each one column wide, as the time zone above.
      narrow(field(tx("Addresses (optional)"), list, tx("One per line. Empty: no e-mail."))),
      narrow(field(tx("Reminder if nobody takes the request"), reminder)),
      msg,
      write ? h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), view.mailConfigured ? test : null) : null,
    );
    const done = guardUnsaved(form);
    if (!write) readOnly(form);
    // replaceChildren() writes a null as the text "null": the warning is left out of the list instead.
    card.replaceChildren(
      ...[
        h("h2", { text: tx("E-mail to the office") }),
        helpLine(
          tx("When someone waits for a person and nobody has the console open."),
          tx("One e-mail when someone starts waiting and nobody who answers has the console open, or when someone leaves a contact; one reminder if nobody takes the request. Requests close together come in one e-mail. It names the channel, the time and a link to the request, never what the person wrote."),
        ),
        view.mailConfigured
          ? null
          : h("p", { class: "notice warn", role: "status", text: tx("This server does not send e-mail: the addresses are saved, but nothing goes out. Ask whoever runs the server to set up e-mail.") }),
        form,
      ].filter(Boolean),
    );
  };
  drawCard(saved);
  return card;
}

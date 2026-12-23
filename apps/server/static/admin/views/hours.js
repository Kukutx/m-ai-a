// ------------------------------------------------------------------ operator hours (when people answer requests for a person)
// A thin page over GET and PUT /v1/admin/operator-hours: the server checks the schedule and computes whether it is open now.
import { allowed, me } from "../lib/auth.js";
import { LANG, plural, tx } from "../lib/i18n.js";
import { announce, api, busySubmit, changedWhileSaving, errorNotice, guardUnsaved, h, icon, markField, markUnsaved, notice, present, readOnly, viewerZone, helpLine, rowAction } from "../lib/ui.js";
import { field, narrow, saveBar } from "../lib/form.js";
import { toast } from "../lib/saving.js";
import { zoneSelect } from "../lib/timezones.js";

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

/**
 * The saved schedule's state now, as GET says it (null: no schedule, always open). `visitors` (1.0.55): what visitors
 * are told now; within the hours with nobody who answers online and available, it says that instead.
 */
export function statusText(status, timeZone, now = new Date(), visitors = status) {
  // No schedule: the choice «At any time» above says it already.
  if (!status) return null;
  if (status.open && visitors && !visitors.open) return tx("Now: within the hours, but no operator is online and available: visitors read that nobody is available right now.");
  if (status.open) {
    if (!status.closesAt) return tx("Now: someone from the team is available.");
    const closes = new Date(status.closesAt);
    return dayIn(closes, timeZone) === dayIn(now, timeZone)
      ? tx("Now: someone from the team is available until {0}.", clockIn(closes, timeZone))
      : tx("Now: someone from the team is available. Next closing: {0}.", whenText(status.closesAt, timeZone, now));
  }
  return status.opensAt ? tx("Now: outside hours. Next opening: {0}.", whenText(status.opensAt, timeZone, now)) : tx("Now: outside hours, with no opening in the next 400 days.");
}

/**
 * The Inbox's line while the saved schedule is closed; null while open or without a schedule. `short`: one or two lines
 * above the list, with the whole of it in its tip.
 */
export function outsideHoursBanner(view, now = new Date(), { short = false } = {}) {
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
  if (short) {
    const line =
      view.hours.outsideHours === "message"
        ? when
          ? tx("Outside hours. Requests are answered from {0}.", when)
          : tx("Outside hours. Requests wait here.")
        : when
          ? tx("Outside hours. No new requests until {0}.", when)
          : tx("Outside hours. No new requests come in here.");
    return h("p", { class: "notice warn", role: "status", title: text }, line, " ", h("a", { href: "#/hours", text: tx("Opening hours") }));
  }
  return h("p", { class: "notice warn", role: "status" }, text, " ", h("a", { href: "#/hours", text: tx("Operator hours") }));
}

/** An end at midnight: the server's "24:00", "00:00" in the form's state (its list shows it as 24:00, timeSelect). */
const shownEnd = (to) => (to === "24:00" ? "00:00" : to);
const savedEnd = (to) => (to === "00:00" ? "24:00" : to);
/** A day's ranges as the API takes them (1.0.55: also a group's own week). */
export const savedRanges = (list) => list.map((r) => ({ from: r.from, to: savedEnd(r.to) }));
const copyRanges = (ranges) => ranges.map((r) => ({ from: r.from, to: r.to }));
/** Minutes since midnight of a time of the form's state; an end at "00:00" is midnight, 1440. */
const minutesOf = (t, end = false) => (end && t === "00:00" ? 1440 : Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
const clock = (m) => (m >= 1440 ? "00:00" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);

/**
 * What «Add a range» proposes after a day's `ranges`: the morning on a closed day, the afternoon after a morning, else
 * the two hours after the latest end, up to 24:00. A day that ends at 24:00 gets the morning or the afternoon if they
 * are free, else the two hours (or less) before the first range that has free time before it. `{ room: false }` when
 * no time of the day is free; `{ incomplete }` (a range's index) when a range has no start or end yet.
 */
export function nextRange(ranges) {
  if (!ranges.length) return { range: { from: "09:00", to: "13:00" } };
  const incomplete = ranges.findIndex((r) => !r.from || !r.to);
  if (incomplete >= 0) return { incomplete };
  const taken = ranges.map((r) => [minutesOf(r.from), minutesOf(r.to, true)]).sort((a, b) => a[0] - b[0]);
  const end = Math.max(...taken.map(([, to]) => to));
  if (end <= 14 * 60) return { range: { from: "14:00", to: "17:00" } };
  if (end < 1440) return { range: { from: clock(end), to: clock(Math.min(end + 120, 1440)) } };
  const free = (from, to) => taken.every(([a, b]) => to <= a || from >= b);
  for (const [from, to] of [[9 * 60, 13 * 60], [14 * 60, 17 * 60]]) if (free(from, to)) return { range: { from: clock(from), to: clock(to) } };
  // The free time before each range, after the ranges before it.
  let before = 0;
  for (const [from, to] of taken) {
    if (from - before >= 15) return { range: { from: clock(Math.max(before, from - 120)), to: clock(from) } };
    before = Math.max(before, to);
  }
  return { room: false };
}

/** The day's times in quarter hours, 00:00 to 23:45. */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

/** The list's last choice: a time typed instead, to the minute. */
const TYPED = "typed";

/**
 * A time typed as people write it, "8:55", "08.55" or "0855", as "08:55"; an end may be 24:00 (kept as "00:00", as in
 * the form's state). Null when it is no time of the day.
 */
export function typedTime(text, end = false) {
  const m = /^(\d{1,2})(?:[:.h]?(\d{2}))?$/.exec(text.trim().replace(/\s+/g, ""));
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  if (end && hours === 24 && minutes === 0) return "00:00";
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * A start or an end of a range, picked from the day's quarter hours in the 24-hour clock, whatever the browser's
 * language (a time field follows the browser's and shows 09:00 AM in an English one), as working hours are set in
 * Google Calendar and Zendesk. An end runs from 00:15 to 24:00, midnight, which the form's state keeps as "00:00"
 * (stateOf); a saved time between quarters (08:50) is kept in the list at its place. «Other time…», last, opens a
 * field in its place for a time to the minute (HH:MM): once typed it joins the list at its place; Esc, or leaving the
 * field empty, puts the list back as it was.
 */
export function timeSelect(value, end, attrs) {
  const minutes = (t) => (end && t === "00:00" ? 1440 : Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const times = end ? [...QUARTERS.slice(1), "00:00"] : QUARTERS;
  // As wide as a time, not as «Other time…», the longest choice, which shows only in the open list (admin.css
  // .hours-time); never narrower, so the time reads whole.
  const el = h("select", { ...attrs, class: "hours-time" });
  const fill = (v) => {
    const list = v && !times.includes(v) ? [...times, v].sort((a, b) => minutes(a) - minutes(b)) : times;
    el.replaceChildren(
      // A new range without a time yet: nothing chosen, and the form asks for it on saving.
      ...present(
        v ? null : h("option", { value: "", text: "--:--" }),
        list.map((t) => h("option", { value: t, text: end && t === "00:00" ? "24:00" : t })),
        h("option", { value: TYPED, text: tx("Other time…") }),
      ),
    );
    el.value = v ?? "";
  };
  fill(value);
  // The time chosen before «Other time…»: the list shows it again while the field is open, and after Esc.
  let chosen = el.value;
  let opening = false;
  const typed = h("input", {
    type: "text",
    inputmode: "numeric",
    autocomplete: "off",
    maxlength: 5,
    size: 5,
    class: "hours-typed",
    placeholder: tx("e.g. {0}", end ? "17:55" : "08:55"),
    "aria-label": attrs?.["aria-label"],
    "data-label": attrs?.["data-label"],
  });
  // Whether the field is in the list's place. Closed once: taking the focus from it, or out of the page, fires its blur
  // and change, which find it closed already.
  let open = false;
  const close = (focus = true) => {
    if (!open) return;
    open = false;
    el.hidden = false;
    if (focus) el.focus();
    typed.remove();
  };
  /** Takes the time typed; one that is none stays in the field, said at once on Enter, else on saving (`report`). */
  const commit = (report) => {
    const text = typed.value.trim();
    if (!text) return close();
    const t = typedTime(text, end);
    if (!t) {
      typed.setCustomValidity(end ? tx("Type a time from 00:01 to 24:00, for example 17:55.") : tx("Type a time from 00:00 to 23:59, for example 08:55."));
      if (report) typed.reportValidity();
      return;
    }
    fill(t);
    chosen = t;
    close();
    // As if picked from the list: the form takes it and counts it as a change.
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  typed.addEventListener("input", () => typed.setCustomValidity(""));
  typed.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      // Not the form's Save: the time is taken first.
      e.preventDefault();
      commit(true);
    } else if (e.key === "Escape") {
      // Not the dialog's or the page's Esc.
      e.preventDefault();
      e.stopPropagation();
      typed.value = "";
      close();
    }
  });
  // Left with a time: taken; the focus stays where the person moved it.
  typed.addEventListener("change", () => open && commit(false));
  // Left empty (no change event): the list again, as it was; the focus goes where the person moved it.
  typed.addEventListener("blur", () => open && !typed.value.trim() && close(false));
  // Its input and change are no change of the time: the list keeps the time chosen and the field opens.
  el.addEventListener("input", (e) => {
    if (el.value !== TYPED) return void (chosen = el.value);
    e.stopImmediatePropagation();
    opening = true;
    el.value = chosen;
    typed.value = "";
    typed.setCustomValidity("");
    el.hidden = true;
    el.after(typed);
    open = true;
    typed.focus();
  });
  el.addEventListener("change", (e) => {
    if (!opening) return;
    opening = false;
    e.stopImmediatePropagation();
  });
  return el;
}

// The time zone picker lives in lib/timezones.js, shared by every page that asks for a zone; still exported here for
// the views that import it from this file.
export { zoneSelect };

/**
 * The time zone most of the organization's assistants answer in (their `style.timeZone`; the first by name on a tie),
 * null when none sets one: the organization's own zone while it has no operator hours.
 */
export function teamZone(assistants) {
  const counts = new Map();
  for (const a of Array.isArray(assistants) ? assistants : []) {
    const zone = typeof a?.style?.timeZone === "string" ? a.style.timeZone.trim() : "";
    if (zone) counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  return [...counts].sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0))[0]?.[0] ?? null;
}

/**
 * The zone a new schedule starts in: the browser's, unless it reports UTC (a server, a remote desktop or a privacy
 * setting), then the organization's own (`orgZone`, teamZone), Europe/Rome only when it has none.
 */
export const startZone = (viewer, orgZone) => (viewer && viewer !== "UTC" ? viewer : orgZone || "Europe/Rome");

/**
 * The form's state from a saved schedule, or a starting one: Monday to Friday 9:00–17:00 in the browser's time zone
 * (startZone, with the organization's own `orgZone`).
 */
export function stateOf(hours, orgZone = null) {
  return {
    always: !hours,
    timeZone: hours?.timeZone ?? startZone(viewerZone(), orgZone),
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
 * A range left without its start or end, or with a time typed wrong: said under it (instead of the browser's bubble,
 * gone in seconds, at the screen's top edge), with the field to fix focused where it can be seen. `what`: the field
 * the browser found wrong, else the range's first empty one.
 */
function markIncomplete(range, what = null, focus = true) {
  if (!range) return;
  const typed = range.querySelector(".hours-typed");
  const el = what ?? typed ?? [...range.querySelectorAll("select")].find((x) => !x.value) ?? range.querySelector("select");
  const text = el === typed && typed?.validationMessage ? typed.validationMessage : tx("Choose the start and the end of this range.");
  if (!range.nextElementSibling?.matches("[data-field-error]")) markField(el, text, range);
  if (!focus) return;
  const to = el.hidden ? (typed ?? el) : el;
  to.focus({ preventScroll: true });
  to.scrollIntoView({ block: "center" });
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
            // Its refusals are said and focused here (markIncomplete), not by the console's general handler (lib/ui.js).
            // One line on a phone with larger text (390 px at 125 %); on a narrower one it wraps, its times whole.
            // Named by its API path and labelled, so that a refusal of the whole range (one that overlaps another of the
            // same day) names it, with its day, and takes the focus to it (lib/ui.js errorNotice).
            { class: "hours-range", "data-own-validity": "", role: "group", name: `${name}.${i}`, "data-label": tx("{0}, range {1}", label, i + 1), "aria-label": tx("{0}, range {1}", label, i + 1), tabindex: "-1" },
            // Two parts that each keep together: where the range has not the room for one line, its end goes under
            // its start with the × beside it, never the × alone.
            h("span", {}, from, h("span", { "aria-hidden": "true", text: "–" })),
            h(
              "span",
              {},
              to,
              // A × after the range, as working hours are edited elsewhere (Google Calendar, Calendly): one line with its
              // times on a phone, where the word went under the end time alone and read as removing only that.
              write
                ? h("button", {
                  class: "btn ghost small icon-btn",
                  type: "button",
                  title: tx("Remove"),
                  "aria-label": tx("Remove range {0} of {1}", i + 1, label),
                  onclick: () => {
                    ranges.splice(i, 1);
                    redraw();
                    changed();
                    box.querySelector("select, button")?.focus();
                  },
                }, icon("close"))
                : null,
            ),
          );
        }),
        ranges.length ? null : h("span", { class: "muted", text: tx("Closed") }),
        // «+», as a calendar's working hours have it; its name says which day.
        write && ranges.length < MAX_RANGES
          ? rowAction("plus", tx("Add a range"), {
              class: "small",
              "aria-label": tx("Add a range to {0}", label),
              onclick: (e) => {
                const next = nextRange(ranges);
                if (next.range) {
                  ranges.push(next.range);
                  redraw(true);
                  return changed();
                }
                // A range without its times: said under it, and the person is taken there.
                if (next.incomplete !== undefined) return markIncomplete(box.querySelectorAll(".hours-range")[next.incomplete]);
                const full = tx("No free time left on this day for another range.");
                e.currentTarget.nextElementSibling?.remove();
                e.currentTarget.after(h("span", { class: "small muted", role: "status", text: full }));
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
  // Without hours and with a browser on UTC, a new schedule starts in the organization's own zone (startZone).
  const orgZone = !view.hours && viewerZone() === "UTC" ? await api("GET", "/assistants").then(teamZone, () => null) : null;
  // The schedule redraws its own box after a save; the e-mail to the office is a form of its own below it.
  const box = h("div");
  main.append(box, mailCard(mail));
  draw(box, view, null, orgZone);
}

function draw(main, view, savedAt = null, orgZone = null) {
  const write = allowed("config:write");
  const s = stateOf(view.hours, orgZone);
  const msg = h("div");
  // Adding or removing a range is a change too (no input event): the form is made below, before any click.
  const changed = () => markUnsaved(form);

  const { el: days, rangesBox } = weekBox(s, { write, changed });

  // Special days (holidays, days with other hours): each in the same columns (admin.css .hours-special), so the dates,
  // the hours, the notes and the remove buttons line up from one day to the next; one line where the list is wide enough.
  const exceptionList = h("div", { class: "hours-exceptions" });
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
          { class: "hours-day hours-special" },
          // The date and the note each in a box of their own in the row's grid: a refusal (empty, a day twice) stands
          // right under its field, not in a cell of its own somewhere in the grid.
          h("div", { class: "hours-date" }, date),
          h("label", { class: "check small hours-yearly" }, yearly, tx("Every year")),
          rangesBox(e.ranges, `hours.exceptions.${i}.ranges`, label).el,
          h("div", { class: "hours-note" }, note),
          write
            ? h("button", {
                class: "btn ghost small hours-remove",
                type: "button",
                text: tx("Remove the day"),
                // Its name starts with what it shows (WCAG 2.5.3), then which day.
                "aria-label": tx("Remove the day: {0}", label),
                onclick: () => {
                  s.exceptions.splice(i, 1);
                  drawExceptions();
                  changed();
                  addException.focus();
                },
              })
            : null,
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
      showSchedule();
    });
    return h("label", { class: "choice" }, input, h("span", {}, h("strong", { text: label }), h("span", { class: "small muted", text: hint })));
  };
  // The schedule is off as well as hidden while requests come in at any time: kept for when it is chosen again, and
  // not checked on saving (inputOf leaves it out). A role that may only read keeps it all off (readOnly).
  const showSchedule = () => {
    schedule.hidden = s.always;
    if (write) for (const el of schedule.querySelectorAll("input, select, textarea, button")) el.disabled = s.always;
  };
  showSchedule();

  const form = h(
    "form",
    {
      class: "hours-form",
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const saved = await api("PUT", "/operator-hours", inputOf(s));
            // Changed while it saved: not drawn again, so what was typed stays, unsaved.
            if (changedWhileSaving(form)) {
              done();
              msg.replaceChildren();
              bar?.saved();
              return;
            }
            done();
            // Drawn again from what the server saved, with «Saved at …» by the button and the message at the bottom.
            main.replaceChildren();
            draw(main, saved, new Date(), orgZone);
            toast(tx("Saved."));
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    h(
      "fieldset",
      { class: "field hours-mode" },
      h("legend", { text: tx("When requests for a person are answered") }),
      h(
        "div",
        { class: "choices" },
        modeOption(true, tx("At any time"), tx("Requests come in at any hour.")),
        modeOption(false, tx("On a weekly schedule"), tx("Outside these hours people are told that nobody is available and when you are back.")),
      ),
    ),
    schedule,
  );
  // Save with its state, in view at the bottom while the week is longer than the window.
  const bar = write ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg, savedAt }) : null;
  form.append(bar ? bar.el : msg);
  const done = guardUnsaved(form);
  if (!write) readOnly(form);
  // Saving with a range left without its times: each one said under it, the first focused (markIncomplete). Only the
  // first wrong field of the form gets the focus, as the browser gives it.
  let firstWrong = null;
  form.addEventListener(
    "invalid",
    (e) => {
      const first = !firstWrong;
      if (first) {
        firstWrong = e.target;
        setTimeout(() => (firstWrong = null));
      }
      const range = e.target.closest?.(".hours-range");
      if (!range) return;
      e.preventDefault();
      markIncomplete(range, e.target.hidden ? null : e.target, first);
    },
    true,
  );

  main.append(
    h(
      "div",
      { class: "card" },
      // What the hours are is the form's first legend («When requests for a person are answered»): here, what they apply to.
      helpLine(tx("Applies to every assistant with handoff to a person on."), tx("The chat tells people whether someone is available, and the Inbox says when it is outside hours."), "muted"),
      // With groups (1.0.55): these are the general hours, for the general queue and every group without its own.
      me?.teams?.count ? h("p", { class: "muted small", text: tx("These are the general hours: for requests in no group, and for groups that do not have their own. A group's own hours are set on its page.") }) : null,
      view.status
        ? h("p", { class: `notice${view.status.open && view.visitors?.open !== false ? "" : " warn"}`, role: "status", text: statusText(view.status, view.hours?.timeZone ?? "UTC", new Date(), view.visitors) })
        : null,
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

/** With groups (1.0.55): the reminder also alerts the administrators a group's request did not reach. */
const escalationHint = () =>
  me?.teams?.count
    ? me.teams.label === "offices"
      ? tx("If nobody takes an office's request, administrators outside the office also get an alert on their device.")
      : tx("If nobody takes a group's request, administrators outside the group also get an alert on their device.")
    : null;

export function mailCard(saved) {
  const write = allowed("config:write");
  const card = h("div", { class: "card", id: "handoff-mail" });
  // `savedAt`: drawn again after its save, «Saved at …» by its button, as every console save says.
  const drawCard = (view, savedAt = null) => {
    const msg = h("div");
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
              // Changed while it saved: not drawn again, so what was typed stays, unsaved.
              if (changedWhileSaving(form)) {
                done();
                msg.replaceChildren();
                bar?.saved();
                return;
              }
              done();
              drawCard(next, new Date());
              toast(tx("Saved."));
            } catch (err) {
              msg.replaceChildren(errorNotice(err, form));
            }
          }),
      },
      // Two short fields, one under the other: each one column wide, as the time zone above.
      narrow(field(tx("Addresses (optional)"), list, tx("One per line. Empty: no e-mail."))),
      narrow(field(tx("Reminder if nobody takes the request"), reminder, escalationHint())),
    );
    // Its own Save with its state, the test beside it; not kept in view (the hours' bar above is).
    const bar = write ? saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg, savedAt, sticky: false, extra: view.mailConfigured ? test : null }) : null;
    form.append(bar ? bar.el : msg);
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

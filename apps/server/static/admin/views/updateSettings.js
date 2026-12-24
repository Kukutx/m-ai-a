// ------------------------------------------------------------------ settings: updates of the installation
import { tx } from "../lib/i18n.js";
import { api, busySubmit, errorNotice, fmtDate, guardUnsaved, h, technicalDetails, viewerZone } from "../lib/ui.js";
import { check, field, narrow, row, saveBar } from "../lib/form.js";
import { timeSelect, zoneSelect } from "./hours.js";

/** A host script that asks every quarter of an hour counts as set up while it asked within the last hour. */
const HOST_QUIET_MS = 3_600_000;
/** A run still going after this long told no outcome: the server counts it as interrupted (NIGHT_RUN_LIMIT_MS). */
const RUN_LIMIT_MS = 2 * 3_600_000;

/** A sentence of the card with, folded under it, what whoever runs the server looks for; spaced as a paragraph. */
const told = (cls, text, technical) => h("div", { class: cls, style: "margin-block:1em" }, text, technicalDetails(technical));

/** The last nightly update in one sentence, and what whoever runs the server looks for; null before the first. */
function lastRunText(run, running, now = Date.now()) {
  if (!run) return null;
  const interrupted = run.step === "interrupted" || (run.outcome === "running" && now - Date.parse(run.startedAt) >= RUN_LIMIT_MS);
  if (interrupted) return [tx("The nightly update to version {0} started on {1} was interrupted before it told how it went: the server tries this version again in the next window.", run.version, fmtDate(run.startedAt))];
  if (run.outcome === "running") return [tx("Nightly update to version {0} started on {1}.", run.version, fmtDate(run.startedAt))];
  if (run.outcome === "ok") return [tx("Last nightly update: from version {0} to {1}, on {2}.", run.from, run.version, fmtDate(run.finishedAt ?? run.startedAt))];
  // The new version runs, but a step of the update after its start failed.
  if (run.step === "update" && (run.running ?? running) === run.version) return [tx("The nightly update installed version {0} on {1}, but one of its steps failed: whoever manages the server checks the messages of the update.", run.version, fmtDate(run.finishedAt ?? run.startedAt)), "upgrade.sh"];
  return [
    run.step === "backup"
      ? tx("The nightly update to version {0} on {1} did not start: the database backup failed.", run.version, fmtDate(run.finishedAt ?? run.startedAt))
      : tx("The nightly update to version {0} on {1} did not succeed: the server went back to the previous version.", run.version, fmtDate(run.finishedAt ?? run.startedAt)),
  ];
}

/** The version the nightly update leaves for some days after its release: which, and from when it installs it. */
const waitText = ({ version, until }) =>
  until
    ? tx("Version {0} came out a short time ago: the server installs it at night from {1} on. If a newer one comes out before then, the wait starts again.", version, fmtDate(until))
    : tx("Version {0} is out, but when it came out is not known: the server does not install it at night, and whoever manages the server updates it.", version);

/** Whether the host's update script asks (it does every quarter of an hour where it is set up). */
const hostAsks = (night, now = Date.now()) => !!night.hostAskedAt && now - Date.parse(night.hostAskedAt) < HOST_QUIET_MS;

/**
 * Updates of the installation (GET/PATCH /settings/updates): the version it runs and «Update automatically at night»,
 * off until someone turns it on. The server records the choice; the host's update script does the update.
 */
export function updatesCard(view) {
  const night = view.night;
  const ro = !night.editable;
  // Until one is saved: the browser's, which is most often the office's.
  const zone = zoneSelect(night.timeZone ?? viewerZone(), { name: "nightTimeZone", required: true });
  // Turned on only where whoever runs the server allows it; once on, it can always be turned off.
  const enabled = h("input", { type: "checkbox", name: "nightEnabled", checked: night.enabled, disabled: ro || (!night.allowed && !night.enabled) });
  const hostOff = night.allowed
    ? null
    : told("notice small", tx("Whoever manages the server has not allowed the nightly update yet: until then it cannot be turned on."), "NIGHT_UPDATE=true (.env)");
  // On the 24-hour clock in quarter hours, as the operators' hours (a time field would show AM/PM in some browsers).
  const from = timeSelect(night.from, false, { name: "nightFrom", required: true });
  const to = timeSelect(night.to, true, { name: "nightTo", required: true });
  const hostWarning = told("notice warn small", tx("The server's update script has not asked yet, so nothing is updated: whoever manages the server sets it up, as the guide of this installation says."), "install.sh");
  // Said once it is turned on: until then the paragraph above says how to turn the check on.
  const checkWarning = told("notice warn small", tx("The nightly update needs the check for newer versions: whoever manages the server turns it on."), "UPDATE_CHECK=true (.env)");
  const showCheckWarning = () => (checkWarning.hidden = view.checking || !enabled.checked);
  enabled.addEventListener("change", showCheckWarning);
  showCheckWarning();
  const waiting = h("p", { class: "small", "data-waits": "" });
  const last = told("muted small", "");
  const show = (n) => {
    hostWarning.hidden = !(n.enabled && !hostAsks(n));
    // Without the host's script nothing is installed from any day on: the warning above says so.
    waiting.hidden = !n.waiting || !hostWarning.hidden;
    waiting.textContent = n.waiting ? waitText(n.waiting) : "";
    const [text, script] = lastRunText(n.lastRun, view.version) ?? [];
    last.hidden = !text;
    last.replaceChildren(...[text, technicalDetails(script)].filter(Boolean));
  };
  show(night);
  const msg = h("div");
  const form = h(
    "form",
    {
      onsubmit: (e) =>
        busySubmit(e, async () => {
          try {
            const next = await api("PATCH", "/settings/updates", { enabled: enabled.checked, from: from.value, to: to.value, timeZone: zone.value });
            done();
            show(next.night);
            msg.replaceChildren();
            bar.saved();
          } catch (err) {
            msg.replaceChildren(errorNotice(err, form));
          }
        }),
    },
    check(
      enabled,
      tx("Update automatically at night"),
      tx("When a newer version has been out for a few days, the server updates itself within the hours below, after a backup of the database. A version whose notes list steps to take before updating is left to a person."),
      tx("If the new version does not start, the server goes back to the previous one and tries it no more. Owners and admins receive the outcome by e-mail."),
    ),
    hostOff,
    checkWarning,
    // The window, then the clock it is read on: a short value alone, so one column wide (as in the operators' hours).
    row(field(tx("Window start"), from), field(tx("Window end"), to)),
    narrow(field(tx("Time zone"), zone, tx("Changes of summer time are followed."))),
    hostWarning,
    waiting,
    last,
  );
  const bar = ro ? null : saveBar(form, h("button", { class: "btn primary", type: "submit", text: tx("Save") }), { msg });
  if (bar) form.append(bar.el);
  const done = guardUnsaved(form);
  return h(
    "section",
    { class: "card set-updates", "aria-labelledby": "updates-title" },
    h("h2", { id: "updates-title", text: tx("Updates") }),
    h("p", { class: "muted", text: `${tx("This installation runs version {0}.", view.version)} ${view.checking ? tx("Newer versions are looked for once a day.") : tx("This server does not look for newer versions.")}` }),
    // Off by default: how to turn it on, for whoever passes it on to the person who runs the server.
    view.checking || ro
      ? null
      : told("small", tx("To be told here and on the Overview when one is out, whoever manages the server turns on the check for newer versions: once a day the server then asks the product's release page, which sees the server's address."), "UPDATE_CHECK=true (.env)"),
    ro ? h("p", { class: "notice small", text: tx("The operator of this server updates it.") }) : null,
    ro ? null : form,
  );
}

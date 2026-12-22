// Time zones to pick from: the IANA names the browser knows, each with its offset now. Shared by the pages that ask for
// one (operator hours, a widget's settings).
import { h } from "./ui.js";

/**
 * A time zone's offset from UTC at `at`, short: "UTC+1", "UTC+5:30", "UTC-3", "UTC+0" for none (so that «Europe/Rome
 * (UTC+1)» reads whole in its list on a phone with larger text); "" for a name the browser does not know.
 */
export function offsetOf(zone, at = new Date()) {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
    return name === "GMT" ? "UTC+0" : name.replace(/^GMT/, "UTC");
  } catch {
    return "";
  }
}

/**
 * A list of the time zones the browser knows, «Europe/Rome (UTC+1)», the saved `value` chosen and kept even when the
 * browser does not list it: picked and found by typing its first letters (GitHub's and Google Calendar's time zone
 * settings) instead of a name to type. `attrs`: the select's own (name, required, id…). `empty`: when given, a first
 * choice with no value and this text (a zone that may be left unset, e.g. «Il fuso orario del browser»).
 */
export function zoneSelect(value, attrs = {}, { empty = null } = {}) {
  const known = Intl.supportedValuesOf?.("timeZone") ?? [];
  const zones = value && !known.includes(value) ? [...known, value].sort() : known;
  const now = new Date();
  const el = h(
    "select",
    attrs,
    empty === null ? null : h("option", { value: "", text: empty }),
    zones.map((z) => {
      const offset = offsetOf(z, now);
      return h("option", { value: z, text: offset ? `${z} (${offset})` : z });
    }),
  );
  el.value = value ?? "";
  return el;
}

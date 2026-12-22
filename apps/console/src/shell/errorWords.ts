/**
 * What a refused or failed call says to the person (the classic console's errorParts, lib/ui.js): a plain sentence in
 * the console's language from the server's stable code and reason, one per field a form sent wrong, and the server's
 * own text, for whoever runs the server, only where the sentence had to be a generic one.
 */
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { formats } from "../format";
import { PLATFORM_ROLE } from "../platform/words";
import { ApiError } from "../session/api";
import { CODE_WORDS, codeRefusal } from "./codes";

type Words = Pick<I18n, "t" | "lang">;

export interface ErrorWords {
  text: string;
  /** For whoever runs the server; null when the sentence says it all. */
  technical: string | null;
  /** The fields at fault, by their API path, each with its sentence (a refused form). */
  fields: { path: string; text: string }[];
}

/** A save refused because someone else saved meanwhile (the revision check, 409 `changed`). */
export const changedMeanwhile = (err: unknown): boolean => err instanceof ApiError && err.status === 409 && err.reason === "changed";

const ROLES: Record<string, string> = {
  owner: msg("Owner"),
  admin: msg("Admin"),
  editor: msg("Editor"),
  analyst: msg("Analyst"),
  agent: msg("Agent"),
  viewer: msg("Viewer"),
  ...PLATFORM_ROLE,
};

/** Plain texts for the API's error codes (stable). */
const CODES: Record<string, string> = {
  bad_request: msg("Some values are not valid."),
  unauthorized: msg("Your session ended or the key was revoked: sign in again."),
  session_ended: msg("Your session ended or the key was revoked: sign in again, then try again."),
  invalid_key: msg("This key is wrong or has been revoked. Check it, or ask your administrator for a new one."),
  forbidden: msg("Your role does not allow this. Ask an administrator."),
  not_found: msg("Not found: it may have been deleted in the meantime. Reload the page."),
  conflict: msg("This clashes with something that already exists or is in progress."),
  rate_limited: msg("Too many requests. Wait a moment and try again."),
  busy: msg("The server is busy. Try again in a moment."),
  budget_exceeded: msg("The daily token budget is used up."),
  model_unavailable: msg("No AI model can answer right now. Try again in a moment, or check AI models."),
  internal_error: msg("Something went wrong on the server. Try again; if it keeps happening, tell whoever runs the server."),
  unreachable: msg("The server cannot be reached. Check the connection and try again."),
  timeout: msg("The server did not answer in time. Try again."),
  file_empty: msg("The file is empty."),
  file_unreadable: msg("The file could not be read: it may be damaged or protected by a password, or have no text in it."),
  file_type: msg("This kind of file is not accepted, or its content does not match its name."),
  file_too_large: msg("The file is too large."),
  storage_full: msg("The storage for files is full. Ask whoever manages the server to raise the limit."),
  files_unavailable: msg("Files cannot be added here."),
};

/** Why something clashed (409 `details.reason`). */
const CONFLICTS: Record<string, string> = {
  user_exists: msg("A person with this e-mail address is already in the team."),
  last_owner: msg("The team needs at least one Owner who is not disabled: make someone else an Owner first."),
  no_password: msg("This person has no password yet: send them an invitation link."),
  has_password: msg("This person already has a password: send them a link to set a new one."),
  passwords_off: msg("This organization does not allow passwords: people sign in with single sign-on."),
  user_disabled: msg("This person is disabled: enable them first."),
  password_changed: msg("Your password was changed meanwhile (in another tab, or with a link): sign in again with the new one."),
  no_session: msg("Your session has ended: sign in again, then add the passkey."),
  email_shared: msg("This e-mail also signs in to another organization on this server: its held attempts end on their own."),
  sso_required: msg("Set up and enable single sign-on first: otherwise people could sign in only with admin keys."),
  sso_owner_required: msg("An Owner must sign in with single sign-on first: otherwise no Owner could sign in."),
  last_sso_owner: msg("While passwords are off, at least one Owner must be able to sign in with single sign-on: turn passwords on first."),
  name_taken: msg("This name is already in use: choose another one."),
  already_handled: msg("Someone else has already handled this. Reload the page to see the current state."),
  not_open: msg("This item is not open any more: it changed meanwhile. Close this window to see the list as it is now."),
  // The revision check (B7): the page keeps what was typed and offers to read the saved version again.
  changed: msg("Someone else saved a change meanwhile, so this was not saved. Reload to see the current version."),
  already_running: msg("This is already running or waiting to run. Try again once it has finished."),
  not_connected: msg("Connect the channel before switching it on."),
  missing_fields: msg("Fill in the required fields before switching the channel on."),
};

/** Why a value was refused when the server gives a reason for the whole request (400 `details.reason`), not per field. */
const REFUSALS: Record<string, string> = {
  suggestions_full: msg("This list already has the most suggested questions it can hold (6): remove one in Assistants first."),
  language_no_version: msg("The assistant no longer has a version in this language. Close this window and try again."),
  suggestion_too_long: msg("The question is longer than 120 characters once personal data is masked: shorten it."),
};

/** Actions only an Owner may take (403 `owner_only`, by `details.action`); without one, the admin keys. */
const OWNER_ONLY: Record<string, string> = {
  "settings.retention": msg("Only an Owner can change how long conversations are kept."),
  "assistants.delete": msg("Only an Owner can delete an assistant."),
  "widgets.delete": msg("Only an Owner can delete a widget."),
  "keys.admin": msg("Only an Owner can manage keys with full admin access."),
  "sso.issuer": msg("Only an Owner can change or remove the single sign-on provider."),
  "sso.disable": msg("Only an Owner can switch single sign-on off."),
  "sso.settings": msg("Only an Owner can change single sign-on."),
  "settings.local-passwords": msg("Only an Owner can turn passwords on or off."),
  "users.sign-in-reset": msg("Only an Owner can send a set-password link to an Owner or Admin, or reset their two-step verification."),
};

/** The refusals (403 `details.reason`) that are about what the person may do; without a reason, a refusal is one of these too. */
const MISSING_RIGHT: readonly string[] = ["platform_permission", "cannot_answer", "team_reply", "security_manage", "site_scope"];

/** What the console calls a value, by its API path, when the form does not say it. */
const FIELD_LABELS: Record<string, string> = {
  name: msg("Name"),
  title: msg("Label"),
  description: msg("Description"),
  url: msg("URL"),
  email: msg("E-mail"),
  greeting: msg("Greeting"),
  suggestions: msg("Suggested questions"),
  allowedOrigins: msg("Allowed websites"),
  dailyTokenBudget: msg("Daily token budget"),
  retentionDays: msg("Delete conversations after (days)"),
  supportContact: msg("Support contact"),
  "brand.supportContact": msg("Support contact"),
  "style.timeZone": msg("Time zone"),
  inputPricePerMillion: msg("Price per million input tokens"),
  outputPricePerMillion: msg("Price per million output tokens"),
  contextTokens: msg("Context window (tokens)"),
  model: msg("Model"),
  aliases: msg("Answers for these types"),
  question: msg("Question"),
  signInUrl: msg("Sign-in page address"),
  signInMessage: msg("Message for visitors who are not signed in"),
  "theme.links": msg("Links on the start screen"),
  apiKey: msg("API key"),
  headers: msg("Headers (JSON, stored encrypted)"),
  "config.headers": msg("Headers (JSON, stored encrypted)"),
  "feed.headers": msg("Headers (JSON, stored encrypted)"),
  clientSecret: msg("Client secret"),
};

type Issue = { path?: string; code?: string; message?: string; reason?: string; origin?: string; format?: string; inclusive?: boolean; maximum?: number; minimum?: number; label?: string };

/** Refinements with a stable reason (`details[].reason`). */
function reasonText(t: I18n["t"], num: (n: unknown) => string, d: Issue, f: string): string | null {
  switch (d.reason) {
    case "origin_format":
      return t("{0}: write each website as an address such as https://www.example.com.", f);
    case "origin_wildcard":
      return t("{0}: an address with * must look like https://*.example.com.", f);
    case "origin_public_suffix":
      return t("{0}: * cannot cover a shared ending such as .co.uk or .github.io, where anyone can have a site: use your own domain, such as https://*.example.co.uk.", f);
    case "private_external":
      return t("A model outside your network can answer for Private only when it is approved for confidential data.");
    case "no_model_left":
      return t("At least one model that can answer now must stay in this type.");
    case "time_zone":
      return t("{0}: not a known time zone (for example Europe/Rome).", f);
    case "contact_scheme":
      return t("{0}: a link must be an https:// address or an e-mail address.", f);
    case "logo_type":
      return t("{0}: the image must be PNG, JPEG or WebP.", f);
    case "logo_size":
      return t("{0}: the image is too large.", f);
    case "logo_invalid":
      return t("{0}: the image is damaged or incomplete.", f);
    case "unknown_feed":
      return t("{0}: this feed no longer exists. Choose another, or None.", f);
    case "sort_needs_waiting":
      return t("The oldest-first order is only for requests that are waiting.");
    case "text_unstorable":
      return t("{0}: contains characters that cannot be saved.", f);
    case "text_not_visible":
      return t("{0}: contains invisible characters, or nothing visible.", f);
    case "web_url":
      return t("{0}: only web addresses starting with https:// or http:// are accepted.", f);
    case "url_parentheses":
      return t("{0}: parentheses in the address must come in pairs.", f);
    case "privacy_url_needed":
      return t("To ask visitors to confirm they have read the privacy notice, enter its address.");
    case "secret_origin_changed":
      return t("{0}: what is saved is sent only to the address it was saved for. Enter it again to use this address.", f);
    case "placeholder_in_host":
      return t("{0}: write the site in the address. Only the path and the query may take values from the arguments.", f);
    case "country":
      return t("{0}: choose a country from the list.", f);
    case "range_empty":
      return t("The end of the period must come after its start.");
    case "hours_time":
      return t("{0}: write a time such as 09:00 (24-hour clock).", f);
    case "hours_order":
      return t("{0}: the end must come after the start, on the same day. To stay open past midnight, end the day at 00:00 and start the next day at 00:00.", f);
    case "hours_overlap":
      return t("{0}: overlaps another range of the same day.", f);
    case "hours_date":
      return t("{0}: not a day of the calendar.", f);
    case "hours_duplicate_date":
      return t("{0}: this day is already in the list.", f);
    case "hours_never_open":
      return t("Add at least one range, on a week day or a special day. To stop requests for a person altogether, turn off human handoff in the assistant.");
    case "speaks_as_ai":
      return t("{0}: a person answers under this name: not a name for the AI assistant or a bot.", f);
    case "name_is_email":
      return t("{0}: visitors would see this e-mail address: write a name.", f);
    case "range_too_long":
      return t("This period is too long for these figures: at most {0} days. Choose a longer step (a day or a month) or a shorter period.", num(d.maximum));
    case "font_stack_needed":
      return t("For a custom font, write the font names.");
    case "greeting_variable":
      return t("{0}: only {operator} can be used as a placeholder.", f);
    case "image_path":
      return t("{0}: must be a path on this server starting with /, such as /images/logo.png.", f);
    case "language_code":
      return t("{0}: write a language code such as it, en or zh, in lowercase and without a region.", f);
    case "languages_duplicate":
      return t("{0}: each language may be listed only once.", f);
    case "languages_empty":
      return t("List at least one language, or answer in the visitor's language.");
    case "languages_max":
      return t("{0}: too many languages.", f);
    case "theme_unknown":
      return t("{0}: choose one of the available themes.", f);
    case "time":
      return t("{0}: write a day such as 2026-11-01, or a moment with its offset such as 2026-11-01T09:00+01:00.", f);
    case "tools_repeated":
      return t("{0}: each tool may be listed only once.", f);
    default:
      return null;
  }
}

/** One validation problem in words, or null when its kind is unknown. */
function issueText(t: I18n["t"], num: (n: unknown) => string, d: Issue, label: string | null): string | null {
  const f = label ?? t("A value");
  const number = d.origin === "number" || d.origin === "int" || d.origin === "bigint";
  const list = d.origin === "array" || d.origin === "set";
  switch (d.code) {
    case "too_big":
      if (d.origin === "string") return t("{0}: too long (at most {1} characters).", f, num(d.maximum));
      if (list) return t("{0}: too many (at most {1}).", f, num(d.maximum));
      if (number) return d.inclusive === false ? t("{0}: must be less than {1}.", f, num(d.maximum)) : t("{0}: must be at most {1}.", f, num(d.maximum));
      return null;
    case "too_small":
      if (d.origin === "string") return Number(d.minimum) <= 1 ? t("{0}: required.", f) : t("{0}: too short (at least {1} characters).", f, num(d.minimum));
      if (list) return Number(d.minimum) <= 1 ? t("{0}: add at least one.", f) : t("{0}: too few (at least {1}).", f, num(d.minimum));
      if (number) return d.inclusive === false ? t("{0}: must be more than {1}.", f, num(d.minimum)) : t("{0}: must be at least {1}.", f, num(d.minimum));
      return null;
    case "invalid_type":
      return t("{0}: missing or not valid.", f);
    case "invalid_format":
    case "invalid_string":
      if (d.format === "url") return t("{0}: not a valid web address.", f);
      if (d.format === "email") return t("{0}: not a valid e-mail address.", f);
      return t("{0}: not in the expected format.", f);
    case "invalid_value":
    case "invalid_enum_value":
      return t("{0}: not one of the allowed choices.", f);
    default:
      return reasonText(t, num, d, f);
  }
}

/** The label of the value at `path`: the form's own (`labels`), a known one, or "<list>, line N". */
function pathLabel(t: I18n["t"], path: string, labels: Readonly<Record<string, string>>): string | null {
  if (labels[path]) return labels[path]!;
  if (FIELD_LABELS[path]) return t(FIELD_LABELS[path]!);
  const link = /^theme\.links\.(\d+)(?:\.(\w+))?$/.exec(path);
  if (link) {
    const n = Number(link[1]) + 1;
    return link[2] === "url" ? t("Start screen link {0}: address", n) : link[2] === "label" ? t("Start screen link {0}: label", n) : t("Start screen link {0}", n);
  }
  const item = /^(.+)\.(\d+)$/.exec(path);
  if (item) {
    const base = pathLabel(t, item[1]!, labels);
    if (base) return t("{0}, line {1}", base, Number(item[2]) + 1);
  }
  return null;
}

/**
 * An error in words. `labels`: the form's own names of its fields, by API path, for the sentences about them.
 */
export function errorWords({ t, lang }: Words, err: unknown, labels: Readonly<Record<string, string>> = {}): ErrorWords {
  if (!(err instanceof ApiError)) return { text: t("Something went wrong. Try again."), technical: err instanceof Error ? err.message : null, fields: [] };
  const num = (n: unknown) => Number(n ?? 0).toLocaleString(lang);
  const d = err.details as unknown;
  const detail = (d && typeof d === "object" && !Array.isArray(d) ? d : {}) as Record<string, unknown>;
  const raw = [err.message, d && typeof d === "object" ? JSON.stringify(d) : d].filter(Boolean).join("\n") || null;
  const only = (text: string, technical: string | null = null): ErrorWords => ({ text, technical, fields: [] });

  if (err.status === 0) return only(t(CODES.unreachable!));
  if (err.code === "bad_request" && Array.isArray(d) && d.length) {
    const fields: { path: string; text: string; generic: boolean }[] = [];
    const unknown: string[] = [];
    for (const x of d as Issue[]) {
      const path = x.path ?? "";
      // The caller may name the value itself (x.label), such as one item of a list it sent.
      const label = x.label ?? pathLabel(t, path, labels);
      const known = x.code ? issueText(t, num, x, label) : null;
      if (!known) unknown.push(`${x.path || "body"}: ${x.message ?? ""}`);
      // One sentence per field: the first one this console can say in words.
      const same = fields.find((f) => f.path === path);
      if (same) {
        if (known && same.generic) Object.assign(same, { text: known, generic: false });
        continue;
      }
      fields.push({ path, text: known ?? t("{0}: this value is not valid.", label ?? t("A value")), generic: !known });
    }
    return { text: [...new Set(fields.map((x) => x.text))].join("\n"), technical: unknown.join("\n") || null, fields: fields.map(({ path, text }) => ({ path, text })) };
  }
  if (err.code === "bad_request" && err.reason && REFUSALS[err.reason]) return only(t(REFUSALS[err.reason]!));
  const code = codeRefusal(err);
  if (code) return only(t(CODE_WORDS[code]));
  if (err.code === "forbidden" && err.reason === "step_up") return only(t("The current password or code is wrong."));
  // Approving MCP tools, entering a customer's console: a person, not an admin key.
  if (err.code === "forbidden" && (err.reason === "person_only" || err.reason === "operator_required")) {
    return only(t("Only a person signed in to the console can do this, not an admin key."));
  }
  if (err.code === "forbidden" && err.reason === "owner_only") {
    const action = typeof detail.action === "string" ? detail.action : "keys.admin";
    return only(OWNER_ONLY[action] ? t(OWNER_ONLY[action]!) : t("Only an Owner can do this."));
  }
  if (err.code === "forbidden" && typeof detail.role === "string") {
    return only(t("Your role ({0}) does not allow this. Ask an administrator.", ROLES[detail.role] ? t(ROLES[detail.role]!) : detail.role));
  }
  // Refused for something else than the role: no advice that would send the person to an administrator for nothing.
  if (err.code === "forbidden" && err.reason && !MISSING_RIGHT.includes(err.reason)) return only(t("The server refused this step. The technical details say why."), raw);
  if (err.code === "conflict" && err.reason && CONFLICTS[err.reason]) return only(t(CONFLICTS[err.reason]!));
  if (err.code === "file_too_large" && typeof detail.limit === "number") {
    return only(t("The file is too large (at most {0}).", formats(lang).bytes(detail.limit)));
  }
  // A key, header or secret saved with another server key (SECRET_KEY): it must be entered again where it is edited.
  if (err.reason === "secret_unreadable") return only(t("A saved key or secret cannot be read: enter it again."), raw);
  if (err.code === "session_ended" || err.code === "unreachable") return only(t(CODES[err.code]!));
  if (CODES[err.code]) return only(t(CODES[err.code]!), err.code === "internal_error" ? null : raw);
  // A code this console does not know (an older or newer server, a proxy): a plain sentence, the rest folded away.
  return only(t("The server could not do this (error {0}). Try again; if it keeps happening, tell whoever runs the server.", err.status), [err.code, raw].filter(Boolean).join("\n") || null);
}

/**
 * The platform log's actions in words. Beside the provider's own (LOG_ACTION in words.ts) the log keeps what operators do
 * inside a customer during support access and what happens to their own accounts: any action of the audit log, named
 * `resource.verb` after its route. The words are the classic console's (static/admin/lib/auditLabels.js); the server's
 * test (consoleAuditLabels.test.ts) holds every action it can write to both.
 */
import { msg, type I18n } from "@m-ai-a/ui/i18n";
import { LOG_ACTION } from "./words";

const RESOURCES: Record<string, string> = {
  actions: msg("Action"),
  answers: msg("Verified answer"),
  assistants: msg("Assistant"),
  channels: msg("Channel"),
  conversations: msg("Conversation"),
  "console-frame": msg("Console frame"),
  "console-theme": msg("Console look"),
  documents: msg("Document"),
  evals: msg("Test set"),
  "eval-cases": msg("Test question"),
  "eval-runs": msg("Test run"),
  help: msg("Help"),
  insights: msg("Insights"),
  installation: msg("Language and organization"),
  keys: msg("API key"),
  "mcp-servers": msg("MCP server"),
  memories: msg("Visitor memory"),
  "model-connections": msg("AI model"),
  "model-orders": msg("Model order"),
  "operator-hours": msg("Operator hours"),
  outgoing: msg("Message to send"),
  "handoff-mail": msg("Office e-mail"),
  teams: msg("Group"),
  "team-order": msg("Group order"),
  "team-settings": msg("Group settings"),
  playbooks: msg("Playbook"),
  presence: msg("Available or away"),
  "public-name": msg("Name people see"),
  readiness: msg("Check before going live"),
  "saved-replies": msg("Quick reply"),
  settings: msg("Settings"),
  "sign-in-page": msg("Sign-in page"),
  sources: msg("Knowledge source"),
  sso: msg("Single sign-on"),
  subjects: msg("Visitor data"),
  tenant: msg("Organization"),
  users: msg("Console user"),
  vendor: msg("Vendor details"),
  webhooks: msg("Webhook"),
  widgets: msg("Widget"),
  updates: msg("Updates"),
  support: msg("Support access"),
  operators: msg("Provider operator"),
  "platform-keys": msg("Platform key"),
};

const VERBS: Record<string, string> = {
  create: msg("create"),
  update: msg("change"),
  delete: msg("delete"),
  upsert: msg("save"),
  test: msg("test"),
  sync: msg("sync"),
  refresh: msg("refresh"),
  "rotate-secret": msg("rotate secret"),
  revoke: msg("revoke"),
  erase: msg("erase"),
  upload: msg("upload"),
  assign: msg("take over"),
  release: msg("hand back or resolve"),
  reply: msg("reply"),
  draft: msg("AI draft"),
  cancel: msg("cancel"),
  run: msg("run"),
  "restore-version": msg("restore version"),
  preview: msg("try"),
  export: msg("export"),
  "analyze-topics": msg("analyze topics"),
  sources: msg("add source"),
  "list-models": msg("list models"),
  import: msg("import"),
  pause: msg("pause"),
  resume: msg("resume"),
  "shorter-list-applied": msg("shorter list applied"),
  "shorter-list-not-applied": msg("shorter list not applied"),
  "leave-out": msg("leave out of the answers"),
  "put-back": msg("use again"),
  "leave-out-moved": msg("left out at its new address"),
  "leave-out-by-address": msg("left out as its address already was"),
  suggestions: msg("add suggested question"),
  "hide-suggestion": msg("hide or show a suggested question"),
  approve: msg("approve"),
  check: msg("check"),
  connect: msg("connect"),
  register: msg("register"),
  reveal: msg("show the values to copy"),
  simulate: msg("simulate a message"),
  confirm: msg("confirm"),
  withdraw: msg("withdraw the confirmation"),
  retry: msg("send again"),
  suspend: msg("suspend"),
  reactivate: msg("reactivate"),
  transfer: msg("pass to a group or a colleague"),
  request: msg("request"),
  deny: msg("deny"),
  end: msg("end"),
  enter: msg("enter"),
  "extension-request": msg("more time asked"),
  invite: msg("invite"),
  remove: msg("remove"),
};

/** Actions whose name, made of the two above, does not read well. */
const NAMED: Record<string, string | readonly [string, string]> = {
  "auth.login": msg("Console sign-in"),
  "auth.logout": msg("Console sign-out"),
  "auth.login-denied": msg("Console sign-in refused"),
  "auth.locked": msg("Console sign-in attempts held off"),
  "auth.password-set": msg("Password set with a link"),
  "auth.password-reset-requested": msg("New password requested by e-mail"),
  "users.password-link": msg("Set-password link created"),
  "users.unlocked": msg("Console sign-in attempts let through again"),
  "users.second-factor-reset": msg("Two-step verification reset"),
  "auth.second-factor-added": msg("Two-step verification added"),
  "auth.second-factor-removed": msg("Two-step verification removed"),
  "auth.second-factor-setup": msg("Two-step verification setup started"),
  "auth.second-factor-postponed": msg("Two-step verification postponed"),
  "auth.recovery-code-used": msg("Recovery code used"),
  "auth.recovery-codes-generated": msg("New recovery codes made"),
  "auth.password-changed": msg("Password changed"),
  "auth.sessions-ended": msg("Other sessions signed out"),
  "auth.step-up": msg("Confirmed with password or code"),
  "auth.step-up-denied": msg("Confirmation with password or code refused"),
  "auth.passkey-renamed": msg("Passkey renamed"),
  "auth.recovery-cli": msg("Recovery command run on the server"),
  "auth.key-session": msg("Console opened with an admin key"),
  "auth.console-handover": msg("Opened the new console"),
  "auth.console-handover-denied": msg("Opening the new console refused"),
  "alerts.device-on": msg("Alerts turned on for a device"),
  "alerts.device-off": msg("Alerts turned off for a device"),
  "alerts.test-sent": msg("Test alert sent"),
  "search-glossary.upsert": msg("Search glossary saved"),
  "recoveries.cancel": msg("Recovery of access cancelled"),
  "help.asked": msg("Question asked in Help"),
  "examples.create": msg("Ready-made quick replies added"),
  "examples.delete": msg("Installation's examples deleted"),
  "examples.keep": msg("Installation's examples kept"),
  "greeting.upsert": [msg("Greeting when taking over"), msg("save")],
  "order.upsert": msg("Quick replies put in order"),
  "reminders.upsert": [msg("E-mail reminder"), msg("save")],
  "import-file.create": [msg("Verified answer"), msg("import")],
  "import.create": [msg("Verified answer"), msg("import")],
  "models.create": [msg("AI model"), msg("list models")],
  "test.create": [msg("AI model"), msg("test")],
  "test-api.create": [msg("Knowledge source"), msg("test")],
  "support.management-allow": msg("Entries by the provider's management allowed again"),
  "conversations.notes": [msg("Conversation"), msg("internal note")],
  "notes.delete": [msg("Internal note"), msg("delete")],
  "conversations.reply-email": [msg("Conversation"), msg("reply by e-mail")],
};

/** A dictionary's own entry ("constructor" is no action), else undefined. */
const own = <T,>(dict: Record<string, T>, key: string | undefined): T | undefined => (key !== undefined && Object.hasOwn(dict, key) ? dict[key] : undefined);

/** The texts an action is said with, or null when this console does not know it. */
function known(action: string): readonly string[] | null {
  const named = own(LOG_ACTION, action) ?? own(NAMED, action);
  if (named) return typeof named === "string" ? [named] : named;
  const parts = action.split(".");
  const [resource, verb] = [own(RESOURCES, parts[0]), own(VERBS, parts[1])];
  return parts.length === 2 && resource && verb ? [resource, verb] : null;
}

/** Whether an action has a name in words. */
export const knownLogAction = (action: string): boolean => known(action) !== null;
/** An action in words, never its code: one this console does not know yet is «Other change». */
export const logAction = (t: I18n["t"], action: string): string => (known(action) ?? [msg("Other change")]).map((x) => t(x)).join(": ");

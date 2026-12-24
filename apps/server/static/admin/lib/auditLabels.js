// ------------------------------------------------------------------ audit log: actions in words
import { tx } from "./i18n.js";

// Readable names of the audited actions. The server names them `resource.verb` after the admin route.
export const RESOURCES = {
  actions: tx("Action"), answers: tx("Verified answer"), assistants: tx("Assistant"), channels: tx("Channel"), conversations: tx("Conversation"),
  "console-frame": tx("Console frame"), "console-theme": tx("Console look"), documents: tx("Document"), evals: tx("Test set"), "eval-cases": tx("Test question"), "eval-runs": tx("Test run"),
  help: tx("Help"), insights: tx("Insights"), installation: tx("Language and organization"), keys: tx("API key"), "mcp-servers": tx("MCP server"), memories: tx("Visitor memory"),
  "model-connections": tx("AI model"), "model-orders": tx("Model order"), "operator-hours": tx("Operator hours"), outgoing: tx("Message to send"),
  "handoff-mail": tx("Office e-mail"), teams: tx("Group"), "team-order": tx("Group order"),
  "team-settings": tx("Group settings"), playbooks: tx("Playbook"), presence: tx("Available or away"), "public-name": tx("Name people see"),
  readiness: tx("Check before going live"), "saved-replies": tx("Quick reply"),
  settings: tx("Settings"), "sign-in-page": tx("Sign-in page"), sources: tx("Knowledge source"), sso: tx("Single sign-on"), subjects: tx("Visitor data"),
  tenant: tx("Organization"), users: tx("Console user"), vendor: tx("Vendor details"), webhooks: tx("Webhook"), widgets: tx("Widget"),
  updates: tx("Updates"),
  // The provider's own entries (1.0.55): support access, its operators and keys.
  support: tx("Support access"), operators: tx("Provider operator"), "platform-keys": tx("Platform key"),
};
const VERBS = {
  create: tx("create"), update: tx("update"), delete: tx("delete"), upsert: tx("save"), test: tx("test"), sync: tx("sync"),
  "leave-out": tx("leave out of the answers"), "put-back": tx("use again"), "leave-out-moved": tx("left out at its new address"), "leave-out-by-address": tx("left out as its address already was"),
  refresh: tx("refresh"), "rotate-secret": tx("rotate secret"), revoke: tx("revoke"), erase: tx("erase"), upload: tx("upload"),
  assign: tx("take over"), release: tx("hand back or resolve"), reply: tx("reply"), draft: tx("AI draft"), cancel: tx("cancel"),
  run: tx("run"), "restore-version": tx("restore version"), preview: tx("try"), export: tx("export"), "analyze-topics": tx("analyze topics"),
  sources: tx("add source"), "list-models": tx("list models"), import: tx("import"), pause: tx("pause"), resume: tx("resume"),
  "shorter-list-applied": tx("shorter list applied"), "shorter-list-not-applied": tx("shorter list not applied"),
  suggestions: tx("add suggested question"), "hide-suggestion": tx("hide or show a suggested question"),
  approve: tx("approve"), check: tx("check"), connect: tx("connect"), register: tx("register"), reveal: tx("show the values to copy"),
  simulate: tx("simulate a message"), confirm: tx("confirm"), withdraw: tx("withdraw the confirmation"), retry: tx("send again"),
  suspend: tx("suspend"), reactivate: tx("reactivate"), transfer: tx("pass to a group or a colleague"),
  request: tx("request"), deny: tx("deny"), end: tx("end"), enter: tx("enter"), "extension-request": tx("more time asked"),
  invite: tx("invite"), remove: tx("remove"),
};
// Routes whose generated name does not read well; the last four are older names of checks and imports
// (now "model-connections.list-models", "model-connections.test", "sources.test", "answers.import").
const NAMED = {
  "auth.login": tx("Console sign-in"),
  "auth.logout": tx("Console sign-out"),
  "auth.login-denied": tx("Console sign-in refused"),
  "auth.locked": tx("Console sign-in attempts held off"),
  "auth.password-set": tx("Password set with a link"),
  "auth.password-reset-requested": tx("New password requested by e-mail"),
  "users.password-link": tx("Set-password link created"),
  "users.unlocked": tx("Console sign-in attempts let through again"),
  "users.second-factor-reset": tx("Two-step verification reset"),
  "auth.second-factor-added": tx("Two-step verification added"),
  "auth.second-factor-removed": tx("Two-step verification removed"),
  "auth.second-factor-setup": tx("Two-step verification setup started"),
  "auth.second-factor-postponed": tx("Two-step verification postponed"),
  "auth.recovery-code-used": tx("Recovery code used"),
  "auth.recovery-codes-generated": tx("New recovery codes made"),
  "auth.password-changed": tx("Password changed"),
  "auth.sessions-ended": tx("Other sessions signed out"),
  "auth.step-up": tx("Confirmed with password or code"),
  "auth.step-up-denied": tx("Confirmation with password or code refused"),
  "auth.passkey-renamed": tx("Passkey renamed"),
  "auth.recovery-cli": tx("Recovery command run on the server"),
  "auth.key-session": tx("Console opened with an admin key"),
  "auth.console-handover": tx("Opened the new console"),
  "auth.console-handover-denied": tx("Opening the new console refused"),
  "examples.delete": tx("Installation's examples deleted"),
  "examples.keep": tx("Installation's examples kept"),
  "alerts.device-on": tx("Alerts turned on for a device"),
  "alerts.device-off": tx("Alerts turned off for a device"),
  "alerts.test-sent": tx("Test alert sent"),
  "tenant.create": tx("Organization created"),
  "search-glossary.upsert": tx("Search glossary saved"),
  // The provider's steps on the organization (1.0.55): its deletion, a recovery of access, the daily token ceiling.
  "tenant.deletion-schedule": tx("Deletion of the organization scheduled"),
  "tenant.deletion-cancel": tx("Deletion of the organization cancelled"),
  "tenant.recovery-start": tx("Recovery of access started"),
  "tenant.recovery-approve": tx("Recovery of access approved"),
  "tenant.recovery-link": tx("Recovery of access: link sent"),
  "tenant.recovery-cancel": tx("Recovery of access cancelled"),
  "recoveries.cancel": tx("Recovery of access cancelled"),
  "tenant.token-ceiling": tx("Daily token ceiling changed"),
  // Who asked the console's help and when: the question is not kept.
  "help.asked": tx("Question asked in Help"),
  // Quick replies: the ready-made ones for a public office, the greeting when taking over, their order.
  "examples.create": tx("Ready-made quick replies added"),
  "greeting.upsert": `${tx("Greeting when taking over")}: ${tx("save")}`,
  "order.upsert": tx("Quick replies put in order"),
  "reminders.upsert": `${tx("E-mail reminder")}: ${tx("save")}`,
  "import-file.create": `${tx("Verified answer")}: ${tx("import")}`,
  "import.create": `${tx("Verified answer")}: ${tx("import")}`,
  "models.create": `${tx("AI model")}: ${tx("list models")}`,
  "test.create": `${tx("AI model")}: ${tx("test")}`,
  "test-api.create": `${tx("Knowledge source")}: ${tx("test")}`,
  // How the provider looks after the organization (1.0.55).
  "tenant.management": tx("Management by the provider changed"),
  "support.management-allow": tx("Entries by the provider's management allowed again"),
  "conversations.notes": `${tx("Conversation")}: ${tx("internal note")}`,
  "notes.delete": `${tx("Internal note")}: ${tx("delete")}`,
  "conversations.reply-email": `${tx("Conversation")}: ${tx("reply by e-mail")}`,
};
/** A dictionary's own entry ("constructor" is no action), else undefined. */
const own = (dict, key) => (Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined);
/** An action's name in words, from NAMED or from exactly `resource.verb`; null when this console does not know it. */
const known = (action) => {
  const named = own(NAMED, String(action));
  if (named) return named;
  const parts = String(action).split(".");
  if (parts.length !== 2) return null;
  const resource = own(RESOURCES, parts[0]);
  const verb = own(VERBS, parts[1]);
  return resource && verb ? `${resource}: ${verb}` : null;
};
/** Whether an action has a name in words (the console's own test holds every action the server writes to it). */
export const knownAction = (action) => known(action) !== null;
/** An action in words; one this console does not know yet reads «Other change», its code stays in the technical details. */
export const actionLabel = (action) => known(action) ?? tx("Other change");

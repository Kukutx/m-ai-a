// Updates of the installation (1.0.55): the Overview's card when the product has published a newer version, with
// what changes (the notes for customers of the versions in between) and the command that updates this installation.
// Owners and admins only (settings); the server says nothing on an installation shared by several organisations.
import { allowed } from "./auth.js";
import { tx } from "./i18n.js";
import { showNotes } from "./help.js";
import { api, copyButton, h } from "./ui.js";

/** The card, or null when there is nothing to update (or the person may not see it). */
export async function updateCard() {
  if (!allowed("security:manage")) return null;
  const u = await api("GET", "/settings/updates");
  const next = u.available;
  if (!next) return null;
  const before = next.notes.some((v) => v.sections.some((s) => s.heading === "Prima di aggiornare"));
  return h(
    "section",
    { class: "card update-card", "aria-labelledby": "update-title" },
    h("h2", { id: "update-title", text: tx("Version {0} is available", next.version) }),
    h("p", { class: "muted", text: tx("This installation runs version {0}.", u.version) }),
    next.notes.length
      ? h(
          "p",
          { class: "row" },
          h("button", { class: "btn", type: "button", onclick: () => void showNotes(next.notes, next.version), text: tx("What changes") }),
          before ? h("span", { class: "small", text: tx("Before updating, read the part «Prima di aggiornare» of the notes.") }) : null,
        )
      : h(
          "p",
          { class: "small" },
          // The notes could not be read here: there may be steps before updating.
          tx("Before updating, read the notes of version {0}.", next.version),
          next.releaseUrl ? " " : null,
          next.releaseUrl ? h("a", { href: next.releaseUrl, target: "_blank", rel: "noopener noreferrer", text: tx("Notes of version {0}", next.version) }) : null,
        ),
    next.command
      ? h(
          "div",
          { class: "update-command" },
          h("p", { class: "small", text: tx("Whoever manages the server updates it with this command:") }),
          h("div", { class: "row" }, h("pre", {}, h("code", { text: next.command })), copyButton(next.command)),
        )
      : h("p", { class: "small", text: tx("Whoever manages the server updates it as the guide of this installation says.") }),
  );
}

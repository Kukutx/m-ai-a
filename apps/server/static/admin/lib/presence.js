// ------------------------------------------------------------------ my state for visitors (available or away, 1.0.55)
// A switch in the Inbox over GET and PUT /v1/admin/me/presence, as the away mode of mature help desks: off, the person
// does not count as online, so while nobody else who answers is, visitors are told that nobody is available and are
// offered no person. They still see and answer requests. Only for people who answer requests: nothing for others.
import { tx } from "./i18n.js";
import { announce, api, h } from "./ui.js";

/** The switch and, while away, what it means; empty until the state is read, and for those who do not answer. */
export function presenceBox() {
  const box = h("div", { class: "ib-presence", hidden: true });
  const input = h("input", { type: "checkbox", role: "switch" });
  const hint = h("span", { class: "ib-presence-hint small muted" });
  const error = h("span", { class: "ib-presence-hint small error", role: "alert", hidden: true });
  const draw = (state) => {
    box.hidden = !state.answers;
    input.checked = !state.away;
    box.dataset.away = String(state.away);
    hint.textContent = state.away ? tx("Away: visitors are not told that you are available. You still see and answer requests.") : "";
    hint.hidden = !state.away;
  };
  input.addEventListener("change", async () => {
    const away = !input.checked;
    input.disabled = true;
    error.hidden = true;
    try {
      draw(await api("PUT", "/me/presence", { away }));
      announce(away ? tx("You are away.") : tx("You are available."));
    } catch {
      // Not saved: the switch shows what is stored.
      input.checked = !away;
      error.textContent = tx("Not saved. Try again.");
      error.hidden = false;
    } finally {
      input.disabled = false;
    }
  });
  box.append(h("label", { class: "ib-foot-link ib-presence-switch" }, input, h("span", { class: "ib-presence-dot", "aria-hidden": "true" }), h("span", { text: tx("Available") })), hint, error);
  api("GET", "/me/presence")
    .then(draw)
    .catch(() => {});
  return box;
}

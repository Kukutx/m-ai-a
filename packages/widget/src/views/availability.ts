/**
 * Whether someone from the team can answer, on the start screen (1.0.55), before the visitor asks: the way to a person
 * as a row with its state under its name, «Parla con un operatore» over «Il team torna domani alle 9:00.», as the
 * messengers of mature help desks show it before anyone writes. The state and its text are the server's (operator hours
 * and whether someone who answers is online, the same rule that decides a request); without operator hours, without
 * handoff or while a request is open, there is no row. Pressing it is pressing the header's person button.
 */
import { availability } from "../chat/human.js";
import { I, h } from "../dom.js";
import type { Env } from "../state.js";

/** The row's class: every row on screen is kept in step by syncTeamRows. */
const ROW = "ga-team";

/** Whether the row shows: availability known, handoff on, nothing asked yet. */
function shown(env: Env, requested: boolean) {
  return requested ? null : availability(env);
}

/** Its name, its state's text and dot, as the settings last read say; hidden while there is none. */
function fill(row: HTMLElement, env: Env, requested: boolean) {
  const team = shown(env, requested);
  row.hidden = !team;
  if (!team) return;
  row.dataset.open = String(team.open);
  const name = env.cfg?.handoff?.label || env.t.talkToHuman;
  const [title, state] = row.querySelectorAll<HTMLElement>(".ga-team-text > *");
  if (title && title.textContent !== name) title.textContent = name;
  if (state && state.textContent !== team.text) state.textContent = team.text;
}

/**
 * The row for the start screen, or null without operator hours or with handoff off: a button that asks for a person as
 * the header's does (`ask`), hidden while a request is open (the header and the waiting line say it then).
 */
export function teamRow(env: Env, requested: boolean, ask: () => void): HTMLElement | null {
  if (!availability(env)) return null;
  const row = h(
    "button",
    { class: ROW, type: "button" },
    h("span", { class: "ga-team-icon", html: I.headset }),
    h("span", { class: "ga-team-text" }, h("b"), h("span")),
    h("span", { class: "ga-team-go", html: I.chevron }),
  );
  row.addEventListener("click", ask);
  fill(row, env, requested);
  return row;
}

/** The rows on screen, after the settings were read again or a request was made or ended. */
export function syncTeamRows(root: ParentNode, env: Env, requested: boolean) {
  for (const row of root.querySelectorAll<HTMLElement>(`.${ROW}`)) fill(row, env, requested);
}

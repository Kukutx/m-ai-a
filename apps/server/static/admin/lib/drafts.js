// ------------------------------------------------------------------ replies written and not sent
// Each waits in its own request: going elsewhere in the console loses nothing, so nothing asks, and the request opened
// again has its text. In this tab's memory only, never stored nor sent to the server: closing or reloading the page and
// signing out end it, and ask first (lib/ui.js mayLeave).
import { onIdentityChange } from "./session.js";

const drafts = new Map();
/** Never for whoever signs in next. */
onIdentityChange(() => drafts.clear());

/** What waits in the request `id`: { title, text, toFill, cursor }, or null. */
export const draftOf = (id) => drafts.get(id) ?? null;
/** Keeps `draft` for the request `id`; one without text is dropped. */
export const keepDraft = (id, draft) => void (draft.text.trim() ? drafts.set(id, draft) : drafts.delete(id));
/** Sent, given up, or its request closed. */
export const dropDraft = (id) => void drafts.delete(id);
/** The titles of the requests a reply waits in. */
export const draftTitles = () => [...drafts.values()].map((d) => d.title);
export const dropDrafts = () => drafts.clear();

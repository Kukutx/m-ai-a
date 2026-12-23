import type { SessionState } from "./session";

/**
 * Whether the pages lie under a sign-in (their session ended). The tab's title and colours are the sign-in's then: a page
 * that sets them waits, and does so again once this is false.
 */
export const covered = (state: SessionState | undefined): boolean => state?.status === "signed-in" && state.expired === true && state.me.type !== "support";

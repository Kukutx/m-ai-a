import type { SessionState } from "./session";

/**
 * Whether the pages are covered (their session ended). The tab's title, icon and colours are those of what covers them then:
 * a page that sets them waits, and does so again once this is false.
 */
export const covered = (state: SessionState | undefined): boolean => state?.status === "signed-in" && state.expired === true;

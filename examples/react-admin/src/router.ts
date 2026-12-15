import { useSyncExternalStore } from "react";

// A small hash router, enough for the example: #/, #/tickets, #/tickets/T-1042.
const subscribe = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};
const read = () => location.hash.replace(/^#/, "") || "/";

export const useRoute = (): string => useSyncExternalStore(subscribe, read, () => "/");
export const navigate = (path: string): void => {
  location.hash = path;
};

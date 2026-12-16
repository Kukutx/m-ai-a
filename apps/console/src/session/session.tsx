/**
 * Who is signed in, and the moves between signed out, signed in and "session ended".
 *
 * Whenever the person changes (sign-out, session ended, sign-in), every request still running is cancelled and every
 * answer kept in memory is dropped before anything is drawn for the next person, as TanStack Query advises for a
 * sign-out. And every key of the signed-in person's data starts with their organisation and themselves
 * (`useQueryKey`), so an answer for one person can never be read under another's.
 *
 * A session that ends on its own while signed in (it expired, or the key was revoked) keeps the pages as they are,
 * under a sign-in (`expired`), as the classic console's "Sign in again": the same person signing in again goes on
 * where they were, with what they typed; anyone else starts afresh.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Me } from "@m-ai-a/protocol";
import { abortDownloads, api, bridgeSignIn, bridgeSignOut, onSessionEnded } from "./api";

export type SessionState =
  | { status: "signed-out"; ended: boolean }
  | { status: "signed-in"; me: Me; expired?: boolean };

interface SessionApi {
  state: SessionState;
  /** Development bridge: the credential today's sign-in answered (a session token or a typed admin key). */
  signedIn: (credential: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** A permission of the signed-in caller (the menu is drawn from these; the server refuses as today). */
  can: (permission: string | null) => boolean;
}

const SessionContext = React.createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<SessionState>({ status: "signed-out", ended: false });
  const queryClient = useQueryClient();
  /**
   * Between two people: stop what is running for the last one (files too) and forget every answer they got.
   * Every later way to change person or organisation in place (an organisation switch, a "session gone" check of the
   * session module) calls this first: a page that keeps its previous answer while the next loads (`keepPreviousData`,
   * UsagePage) would otherwise show the last one's figures until the next one's arrive.
   */
  const forget = React.useCallback(async () => {
    abortDownloads();
    // clear() would cancel them too (TanStack removes each query): cancelling first says so and waits for it.
    await queryClient.cancelQueries();
    queryClient.clear();
  }, [queryClient]);

  React.useEffect(() => {
    onSessionEnded(() => setState((s) => (s.status === "signed-in" ? { ...s, expired: true } : s)));
    return () => onSessionEnded(null);
  }, []);

  const value = React.useMemo<SessionApi>(
    () => ({
      state,
      signedIn: async (credential) => {
        // A credential refused here is a failed sign-in, not an ended session: it is sent with this check only.
        const me = await api<Me>("/v1/admin/me", { credential });
        bridgeSignIn(credential);
        const before = state.status === "signed-in" && state.expired ? state.me : null;
        if (before && before.tenantId === me.tenantId && before.type === me.type && before.id === me.id) {
          // The same person again: the pages go on as they were, and read their data again.
          setState({ status: "signed-in", me });
          void queryClient.invalidateQueries();
          return;
        }
        await forget();
        setState({ status: "signed-in", me });
      },
      signOut: async () => {
        await api("/v1/admin/logout", { method: "POST" }).catch(() => undefined);
        bridgeSignOut();
        await forget();
        setState({ status: "signed-out", ended: false });
      },
      can: (permission) =>
        permission === null || (state.status === "signed-in" && (state.me.permissions as string[]).includes(permission)),
    }),
    [state, forget, queryClient],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const v = React.useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

/** The session where there is one; null outside its provider (a part shown on its own: the gallery, a test). */
export function useSessionIfAny(): SessionApi | null {
  return React.useContext(SessionContext);
}

/**
 * The key of a query for the signed-in person's data: their organisation and themselves first, then `parts`. Every
 * page builds its query keys here (a test checks it), so a late answer for one person lands where the next one
 * never reads.
 */
export function useQueryKey(): (...parts: readonly unknown[]) => readonly unknown[] {
  const { state } = useSession();
  const tenant = state.status === "signed-in" ? state.me.tenantId : null;
  const who = state.status === "signed-in" ? `${state.me.type}:${state.me.id}` : null;
  return React.useCallback((...parts: readonly unknown[]) => [tenant, who, ...parts], [tenant, who]);
}

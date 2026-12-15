/**
 * Who is signed in, and the moves between signed out, signed in and "session ended".
 *
 * Whenever the person changes (sign-out, session ended, sign-in), every request still running is cancelled and every
 * answer kept in memory is dropped before anything is drawn for the next person, as TanStack Query advises for a
 * sign-out. And every key of the signed-in person's data starts with their organisation and themselves
 * (`useQueryKey`), so an answer for one person can never be read under another's.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Me } from "@m-ai-a/protocol";
import { api, bridgeSignIn, bridgeSignOut, onSessionEnded } from "./api";

export type SessionState =
  | { status: "signed-out"; ended: boolean }
  | { status: "signed-in"; me: Me };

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
  /** Between two people: stop what is running for the last one and forget every answer they got. */
  const forget = React.useCallback(async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
  }, [queryClient]);

  React.useEffect(() => {
    onSessionEnded(() => void forget().then(() => setState({ status: "signed-out", ended: true })));
    return () => onSessionEnded(null);
  }, [forget]);

  const value = React.useMemo<SessionApi>(
    () => ({
      state,
      signedIn: async (credential) => {
        bridgeSignIn(credential);
        let me: Me;
        try {
          me = await api<Me>("/v1/admin/me");
        } catch (err) {
          bridgeSignOut();
          throw err;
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
    [state, forget],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const v = React.useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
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

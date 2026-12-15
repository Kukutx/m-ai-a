/** Who is signed in, and the moves between signed out, signed in and "session ended". */
import * as React from "react";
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

  React.useEffect(() => {
    onSessionEnded(() => setState({ status: "signed-out", ended: true }));
    return () => onSessionEnded(null);
  }, []);

  const value = React.useMemo<SessionApi>(
    () => ({
      state,
      signedIn: async (credential) => {
        bridgeSignIn(credential);
        try {
          const me = await api<Me>("/v1/admin/me");
          setState({ status: "signed-in", me });
        } catch (err) {
          bridgeSignOut();
          throw err;
        }
      },
      signOut: async () => {
        await api("/v1/admin/logout", { method: "POST" }).catch(() => undefined);
        bridgeSignOut();
        setState({ status: "signed-out", ended: false });
      },
      can: (permission) =>
        permission === null || (state.status === "signed-in" && (state.me.permissions as string[]).includes(permission)),
    }),
    [state],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const v = React.useContext(SessionContext);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

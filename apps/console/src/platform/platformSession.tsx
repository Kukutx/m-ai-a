/**
 * Who is calling the platform API (GET /v1/platform/me), for the platform area's frame, menu and pages. The server
 * decides every call; this only draws what the operator's role allows.
 */
import * as React from "react";
import type { PlatformMe, PlatformPermission } from "@m-ai-a/protocol";

const PlatformContext = React.createContext<PlatformMe | null>(null);

export const PlatformProvider = PlatformContext.Provider;

export function usePlatformMe(): PlatformMe {
  const me = React.useContext(PlatformContext);
  if (!me) throw new Error("usePlatformMe outside the platform area");
  return me;
}

/** A platform permission of the operator. */
export function usePlatformCan(): (perm: PlatformPermission) => boolean {
  const me = usePlatformMe();
  return React.useCallback((perm: PlatformPermission) => me.permissions.includes(perm), [me]);
}

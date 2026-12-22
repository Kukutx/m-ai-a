/**
 * Whether the person is away for visitors (GET /v1/admin/me/presence, the switch of the Inbox), as the classic console's
 * lib/presence.js: read again when the page is seen again, so a change made in another tab or on another device shows.
 */
import { useQuery } from "@tanstack/react-query";
import type { MyPresence } from "@m-ai-a/protocol";
import { api } from "../session/api";
import { useQueryKey, useSession } from "../session/session";

/** True while they are away; false for whoever does not answer requests (keys, support, other roles) and until it is read. */
export function useAway(): boolean {
  const key = useQueryKey();
  const { state, can } = useSession();
  const presence = useQuery({
    queryKey: key("presence"),
    queryFn: ({ signal }) => api<MyPresence>("/v1/admin/me/presence", { signal }),
    enabled: state.status === "signed-in" && state.me.type === "user" && can("conversations:reply"),
    refetchOnWindowFocus: true,
  });
  return !!presence.data?.answers && presence.data.away;
}

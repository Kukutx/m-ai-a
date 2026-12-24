/** What the person may do with knowledge: knowledge:write changes it; config:write is needed for sources with stored headers. */
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { msg } from "@m-ai-a/ui/i18n";
import { useSupport } from "../../links";
import { useSession } from "../../session/session";
import { readsWithHeaders } from "./sourceWords";

export function useKnowledgeRights() {
  const { can } = useSession();
  const edit = can("knowledge:write");
  // The provider's support access changes no source that can hold an address's credentials.
  const support = useSupport();
  const editApi = can("config:write") && !support;
  /** Why a source with stored headers cannot be changed, as said on a source and where one is made. */
  const apiReason = (own: string) => (support ? msg("Support access does not add or change API sources and feeds: they can hold an address's credentials.") : own);
  return { edit, editApi, apiReason, editSource: (s: Pick<KnowledgeSource, "type">) => edit && (!readsWithHeaders(s.type) || editApi) };
}

/** What the person may do with knowledge: knowledge:write changes it; config:write is needed for sources with stored headers. */
import type { KnowledgeSource } from "@m-ai-a/protocol";
import { useSupport } from "../../links";
import { useSession } from "../../session/session";
import { readsWithHeaders } from "./sourceWords";

export function useKnowledgeRights() {
  const { can } = useSession();
  const edit = can("knowledge:write");
  // The provider's support access changes no source that holds an address's credentials.
  const editApi = can("config:write") && !useSupport();
  return { edit, editApi, editSource: (s: Pick<KnowledgeSource, "type">) => edit && (!readsWithHeaders(s.type) || editApi) };
}

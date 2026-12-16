/**
 * The test sets (GET /v1/admin/evals), as every page reads them: one cache entry holds one shape, so a dialog opened
 * after another that read them (Insights' "Add to a test set" and "Write the answer" on one row) finds them as it
 * expects, not as the other one kept them.
 */
import { useQuery } from "@tanstack/react-query";
import type { EvalSuite } from "@m-ai-a/protocol";
import { api } from "./session/api";
import { useQueryKey } from "./session/session";

const items = (r: { items: EvalSuite[] }): EvalSuite[] => r.items;

/** The test sets as a list; with `enabled` false nothing is read (someone who may not change them). */
export function useTestSets(enabled = true) {
  const key = useQueryKey();
  return useQuery({ queryKey: key("evals"), enabled, queryFn: ({ signal }) => api<{ items: EvalSuite[] }>("/v1/admin/evals", { signal }), select: items });
}

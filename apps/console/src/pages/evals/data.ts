/**
 * What the Quality tests page reads (GET /v1/admin/evals…), each under the signed-in person's keys (useQueryKey). The
 * list of test sets is the one every page shares (testSets.ts); a test set's own data sits under it, so saving
 * anything in a test set reads the list again too. While a run is under way its test set is read again every two
 * seconds, as the classic page does, until it ends.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, AssistantVersion, EvalCase, EvalRun, EvalRunDetail, EvalSuite } from "@m-ai-a/protocol";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { isActive } from "./evalWords";

/** How often a test set with a run under way is read again. */
export const POLL_MS = 2000;

const at = (id: string) => encodeURIComponent(id);

export function useAssistants() {
  const key = useQueryKey();
  return useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
}

/** An assistant's saved versions, newest first (the current one included), when someone may run the tests. */
export function useVersions(assistantId: string, enabled: boolean) {
  const key = useQueryKey();
  return useQuery({
    queryKey: key("assistants", assistantId, "versions"),
    enabled: enabled && Boolean(assistantId),
    queryFn: ({ signal }) => api<{ items: AssistantVersion[] }>(`/v1/admin/assistants/${at(assistantId)}/versions`, { signal }),
    select: (r) => r.items,
  });
}

export function useSuite(id: string) {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: key("evals", id),
    queryFn: ({ signal }) => api<EvalSuite>(`/v1/admin/evals/${at(id)}`, { signal }),
    // Opened from the list, the set is already known: its name shows at once while it is read.
    placeholderData: () => queryClient.getQueryData<{ items: EvalSuite[] }>(key("evals"))?.items.find((s) => s.id === id),
    refetchInterval: (q) => (isActive(q.state.data?.lastRun) ? POLL_MS : false),
  });
}

export function useCases(id: string) {
  const key = useQueryKey();
  return useQuery({ queryKey: key("evals", id, "cases"), queryFn: ({ signal }) => api<{ items: EvalCase[] }>(`/v1/admin/evals/${at(id)}/cases`, { signal }), select: (r) => r.items });
}

export function useRuns(id: string) {
  const key = useQueryKey();
  return useQuery({
    queryKey: key("evals", id, "runs"),
    queryFn: ({ signal }) => api<{ items: EvalRun[] }>(`/v1/admin/evals/${at(id)}/runs`, { signal }),
    select: (r) => r.items,
    refetchInterval: (q) => (q.state.data?.items.some(isActive) ? POLL_MS : false),
  });
}

/** One run with its results; read again while it runs. Under the test set's key, so a new run reads it again. */
export function useRun(suiteId: string, runId: string | null) {
  const key = useQueryKey();
  return useQuery({
    queryKey: key("evals", suiteId, "run", runId),
    enabled: Boolean(runId),
    queryFn: ({ signal }) => api<EvalRunDetail>(`/v1/admin/eval-runs/${at(runId!)}`, { signal }),
    refetchInterval: (q) => (isActive(q.state.data) ? POLL_MS : false),
  });
}

/** After a change in a test set: the set, its questions, runs and results, and the list of sets are read again. */
export function useRefresh() {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return (suiteId?: string) => queryClient.invalidateQueries({ queryKey: suiteId ? key("evals", suiteId) : key("evals") }).then(() => queryClient.invalidateQueries({ queryKey: key("evals"), exact: true }));
}

/** A deleted test set leaves the list at once (it is read again when the list shows). */
export function useForget() {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return (suiteId: string) => queryClient.setQueryData<{ items: EvalSuite[] }>(key("evals"), (old) => (old ? { ...old, items: old.items.filter((s) => s.id !== suiteId) } : old));
}

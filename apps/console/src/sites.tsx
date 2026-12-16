/**
 * Where a conversation comes from (1.0.51): its site (widget) and assistant by name, and the filters by site and
 * assistant of Conversations and Insights, as the classic console's lib/sites.js. People limited to some sites get only
 * those from the server; roles that cannot read the configuration get no names and no filters.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "./session/api";
import { useQueryKey, useSession } from "./session/session";

export interface Sources {
  widgets: readonly { id: string; name: string }[];
  assistants: readonly { id: string; name: string }[];
  siteName: ReadonlyMap<string, string>;
  assistantName: ReadonlyMap<string, string>;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The sites and assistants the person may see, by name; empty while loading, when refused or when not readable. */
export function useSources(): Sources {
  const key = useQueryKey();
  const { can } = useSession();
  const readable = can("config:read");
  const widgets = useQuery({ queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }), enabled: readable });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }), enabled: readable });
  return React.useMemo(() => {
    const w = [...(widgets.data ?? [])].map(({ id, name }) => ({ id, name })).sort(byName);
    const a = [...(assistants.data ?? [])].map(({ id, name }) => ({ id, name })).sort(byName);
    return { widgets: w, assistants: a, siteName: new Map(w.map((x) => [x.id, x.name])), assistantName: new Map(a.map((x) => [x.id, x.name])) };
  }, [widgets.data, assistants.data]);
}

/** "Site · Assistant" of a conversation, from the names known; empty when none is. */
export const fromText = (src: Sources, c: { widgetId: string; assistantId: string }): string =>
  [src.siteName.get(c.widgetId), src.assistantName.get(c.assistantId)].filter(Boolean).join(" · ");

/** The site and assistant filters, each only when there is more than one to choose from. */
export function SourceFilters({ sources, site, assistant, onChange }: { sources: Sources; site: string; assistant: string; onChange: (change: { site?: string; assistant?: string }) => void }) {
  const { t } = useI18n();
  return (
    <>
      {sources.widgets.length > 1 ? (
        <NativeSelect aria-label={t("Site")} value={site} onChange={(e) => onChange({ site: e.target.value })} className="max-w-full">
          <NativeSelectOption value="">{t("All sites")}</NativeSelectOption>
          {sources.widgets.map((w) => (
            <NativeSelectOption key={w.id} value={w.id}>
              {w.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
      {sources.assistants.length > 1 ? (
        <NativeSelect aria-label={t("Assistant")} value={assistant} onChange={(e) => onChange({ assistant: e.target.value })} className="max-w-full">
          <NativeSelectOption value="">{t("All assistants")}</NativeSelectOption>
          {sources.assistants.map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {a.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
    </>
  );
}

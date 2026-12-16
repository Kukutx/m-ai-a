/**
 * Where a conversation comes from (1.0.51): its site (widget) and assistant by name, and the filters by site and
 * assistant of Conversations and Insights, as the classic console's lib/sites.js. People limited to some sites get only
 * those from the server; roles that cannot read the configuration get no names and no filters.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "./session/api";
import { useQueryKey, useSession } from "./session/session";

export interface Sources {
  widgets: readonly { id: string; name: string }[];
  assistants: readonly { id: string; name: string }[];
  siteName: ReadonlyMap<string, string>;
  assistantName: ReadonlyMap<string, string>;
  /** Still being read: the filters keep their place meanwhile. */
  loading: boolean;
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
    const loading = readable && (widgets.isPending || assistants.isPending);
    return { widgets: w, assistants: a, siteName: new Map(w.map((x) => [x.id, x.name])), assistantName: new Map(a.map((x) => [x.id, x.name])), loading };
  }, [widgets.data, assistants.data, readable, widgets.isPending, assistants.isPending]);
}

/** "Site · Assistant" of a conversation, from the names known; empty when none is. */
export const fromText = (src: Sources, c: { widgetId: string; assistantId: string }): string =>
  [src.siteName.get(c.widgetId), src.assistantName.get(c.assistantId)].filter(Boolean).join(" · ");

/**
 * The site and assistant filters, each only when there is more than one to choose from; a place kept for them while
 * they load, so the row does not jump. A long name is cut in the field, as wide as the classic one, and whole in the
 * list and in the field's tooltip.
 */
export function SourceFilters({ sources, site, assistant, onChange }: { sources: Sources; site: string; assistant: string; onChange: (change: { site?: string; assistant?: string }) => void }) {
  const { t } = useI18n();
  if (sources.loading) return <Skeleton aria-hidden="true" className="h-9 w-full sm:w-56" />;
  return (
    <>
      {sources.widgets.length > 1 ? (
        <NativeSelect
          aria-label={t("Site")}
          title={sources.siteName.get(site) ?? t("All sites")}
          value={site}
          onChange={(e) => onChange({ site: e.target.value })}
          className="w-full sm:w-auto sm:max-w-56"
        >
          <NativeSelectOption value="">{t("All sites")}</NativeSelectOption>
          {sources.widgets.map((w) => (
            <NativeSelectOption key={w.id} value={w.id}>
              {w.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : null}
      {sources.assistants.length > 1 ? (
        <NativeSelect
          aria-label={t("Assistant")}
          title={sources.assistantName.get(assistant) ?? t("All assistants")}
          value={assistant}
          onChange={(e) => onChange({ assistant: e.target.value })}
          className="w-full sm:w-auto sm:max-w-56"
        >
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

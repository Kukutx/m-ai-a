/**
 * Where a conversation comes from (1.0.51): its site (widget) and assistant by name, and the filters by site and
 * assistant of Conversations and Insights, as the classic console's lib/sites.js. People limited to some sites get only
 * those from the server; roles that cannot read the configuration get no names and no filters.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { Label } from "@m-ai-a/ui/components/label";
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
 * A filter of a toolbar that folds its filters under «Filters» on a narrow page (the toolbar is `@container/filters`):
 * in the open panel its name is above it, as GitHub's and Gmail's filter panels on a phone; in the toolbar's row, where
 * each select shows what it holds, the name is for screen readers only.
 */
export function FilterField({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = React.useId();
  return (
    <div className="flex flex-col gap-1.5 @lg/filters:contents">
      <Label htmlFor={id} className="@lg/filters:sr-only">
        {label}
      </Label>
      {children(id)}
    </div>
  );
}

/**
 * The site and assistant filters, each only when there is more than one to choose from; a place kept for them while
 * they load, so the row does not jump. A long name is cut in the field, as wide as the classic one, and whole in the
 * list and in the field's tooltip. `folds`: in a toolbar that folds them (FilterField): each with its name, across the
 * open panel; at middle width they share the filters' row in equal parts, across it (at least 10rem each, so a long
 * name never pushes the row wider); wide, each as wide as it needs up to the classic one's width.
 */
export function SourceFilters({
  sources,
  site,
  assistant,
  onChange,
  folds = false,
}: {
  sources: Sources;
  site: string;
  assistant: string;
  onChange: (change: { site?: string; assistant?: string }) => void;
  folds?: boolean;
}) {
  const { t } = useI18n();
  if (sources.loading) return folds ? <Skeleton aria-hidden="true" className="h-9 w-full @lg/filters:w-56" /> : <Skeleton aria-hidden="true" className="h-9 w-full sm:w-56" />;
  const named = (label: string, select: (name: { id?: string; "aria-label"?: string }) => React.ReactNode) =>
    folds ? <FilterField label={label}>{(id) => select({ id })}</FilterField> : select({ "aria-label": label });
  return (
    <>
      {sources.widgets.length > 1
        ? named(t("Site"), (name) => (
            <NativeSelect
              {...name}
              title={sources.siteName.get(site) ?? t("All sites")}
              value={site}
              onChange={(e) => onChange({ site: e.target.value })}
              className={folds ? "w-full @lg/filters:w-auto @lg/filters:min-w-40 @lg/filters:basis-0 @lg/filters:grow @4xl/filters:max-w-56 @4xl/filters:basis-auto @4xl/filters:grow-0" : "w-full sm:w-auto sm:max-w-56"}
            >
              <NativeSelectOption value="">{t("All sites")}</NativeSelectOption>
              {sources.widgets.map((w) => (
                <NativeSelectOption key={w.id} value={w.id}>
                  {w.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ))
        : null}
      {sources.assistants.length > 1
        ? named(t("Assistant"), (name) => (
            <NativeSelect
              {...name}
              title={sources.assistantName.get(assistant) ?? t("All assistants")}
              value={assistant}
              onChange={(e) => onChange({ assistant: e.target.value })}
              className={folds ? "w-full @lg/filters:w-auto @lg/filters:min-w-40 @lg/filters:basis-0 @lg/filters:grow @4xl/filters:max-w-56 @4xl/filters:basis-auto @4xl/filters:grow-0" : "w-full sm:w-auto sm:max-w-56"}
            >
              <NativeSelectOption value="">{t("All assistants")}</NativeSelectOption>
              {sources.assistants.map((a) => (
                <NativeSelectOption key={a.id} value={a.id}>
                  {a.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ))
        : null}
    </>
  );
}

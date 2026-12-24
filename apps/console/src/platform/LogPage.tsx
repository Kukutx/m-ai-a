/**
 * The platform log (GET /v1/platform/log): every operator's, key's and the shared token's action, newest first, with the
 * customer it was about. The same list is a customer page's Log tab, limited to that customer. An action on a customer
 * is also in the customer's own audit log, where the customer sees it.
 */
import * as React from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { PlatformLogEntry, PlatformLogList } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Label } from "@m-ai-a/ui/components/label";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ScrollText, X } from "lucide-react";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { ErrorNotice, LoadError } from "../shell/ErrorNotice";
import { PlatformHeading } from "./PlatformHeading";
import { LOG_KINDS, type LogKind } from "./search";
import { logAction } from "./logWords";
import { fullTime } from "./words";

const KIND: Record<LogKind, string> = {
  "tenant.": msg("Customers"),
  "support.": msg("Support access"),
  "operators.": msg("Operators"),
  "platform-keys.": msg("Platform keys"),
  "vendor.": msg("Vendor details"),
};

const ACTOR: Record<PlatformLogEntry["actor"]["type"], string> = {
  operator: msg("Operator"),
  api_key: msg("Platform key"),
  system: msg("Shared token"),
  user: msg("Person"),
  support: msg("Support access"),
};

export function LogPage() {
  const { t } = useI18n();
  const kindId = React.useId();
  const search: { tenantId?: string; action?: LogKind } = useSearch({ strict: false });
  const navigate = useNavigate();
  const go = (change: { tenantId?: string | undefined; action?: LogKind | undefined }) =>
    void navigate({ to: "/platform/log", search: (prev: Record<string, unknown>) => Object.fromEntries(Object.entries({ ...prev, ...change }).filter(([, v]) => v !== undefined)), replace: true });
  return (
    <>
      <PlatformHeading title={t("Platform log")} description={t("What every operator, platform key and the shared token did, newest first. Each action on a customer is in that customer's own log too.")} />
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={kindId}>{t("Kind of action")}</Label>
          <NativeSelect id={kindId} className="w-full sm:w-fit" value={search.action ?? ""} onChange={(e) => go({ action: (e.target.value || undefined) as LogKind | undefined })}>
            <NativeSelectOption value="">{t("Every action")}</NativeSelectOption>
            {LOG_KINDS.map((k) => (
              <NativeSelectOption key={k} value={k}>
                {t(KIND[k])}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {search.tenantId ? (
            <Button variant="outline" size="sm" onClick={() => go({ tenantId: undefined })}>
              <X aria-hidden="true" />
              {t("Every customer")}
            </Button>
          ) : null}
        </div>
        <LogList tenantId={search.tenantId} action={search.action} showCustomer={!search.tenantId} />
      </div>
    </>
  );
}

/** The entries, fifty at a time: about one customer (`tenantId`) or all, of one kind (`action`, a prefix) or all. */
export function LogList({ tenantId, action, showCustomer = false }: { tenantId?: string | undefined; action?: string | undefined; showCustomer?: boolean }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const list = useInfiniteQuery({
    queryKey: key("platform", "log", tenantId ?? null, action ?? null),
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: "50", ...(tenantId ? { tenantId } : {}), ...(action ? { action } : {}) });
      if (pageParam) q.set("cursor", pageParam);
      return api<PlatformLogList>(`/v1/platform/log?${q}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const rows = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  if (list.isPending)
    return (
      <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  if (list.isError && !list.data) return <LoadError title={t("The log could not be loaded")} error={list.error} retry={() => void list.refetch()} />;
  if (!rows.length)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ScrollText aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("Nothing recorded yet")}</EmptyTitle>
          <EmptyDescription>{tenantId ? t("No operator has acted on this customer.") : t("Actions of operators, keys and the shared token appear here.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const columns: Column<PlatformLogEntry>[] = [
    {
      head: t("What"),
      glance: (e) => fullTime(lang, e.at),
      cell: (e) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">{logAction(t, e.action)}</span>
          <span className="text-sm whitespace-nowrap text-muted-foreground">{fullTime(lang, e.at)}</span>
        </div>
      ),
    },
    {
      head: t("Who"),
      stack: true,
      cell: (e) => (
        <div className="flex min-w-0 flex-col">
          <span className="break-words">{e.actor.name ?? t(ACTOR[e.actor.type])}</span>
          {e.actor.name ? <span className="text-sm text-muted-foreground">{t(ACTOR[e.actor.type])}</span> : null}
        </div>
      ),
    },
    ...(showCustomer
      ? [
          {
            head: t("Customer"),
            stack: true,
            cell: (e: PlatformLogEntry) =>
              e.tenant ? (
                <Link to="/platform/customers/$tenantId/$tab" params={{ tenantId: e.tenant.id, tab: "overview" }} className="break-words text-primary underline-offset-4 hover:underline">
                  {e.tenant.name ?? e.tenant.id}
                </Link>
              ) : (
                <span className="text-muted-foreground">{t("The platform")}</span>
              ),
          },
        ]
      : []),
    {
      head: t("Outcome"),
      glance: true,
      cell: (e) => (e.status < 400 ? <Badge variant="success">{t("Done")}</Badge> : <Badge variant="attention">{t("Refused ({0})", e.status)}</Badge>),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <DataTable label={t("Platform log")} rows={rows} rowKey={(e) => e.id} columns={columns} titles />
      {list.isFetchNextPageError ? <ErrorNotice error={list.error} retry={() => void list.fetchNextPage()} /> : null}
      {list.hasNextPage ? (
        <Button variant="outline" className="self-start" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
          {list.isFetchingNextPage ? <Spinner aria-hidden="true" /> : null}
          {t("Show more")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Support access (GET /v1/platform/support-grants): every grant across customers, newest first, as the customers see
 * them on their page «What the provider can see and when». Read only here: asking, entering and ending go with the
 * operator's code, once the installation turns support access on (SUPPORT_ACCESS) after its security review.
 */
import * as React from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { SupportGrant, SupportGrantList } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { NativeSelect, NativeSelectOption } from "@m-ai-a/ui/components/native-select";
import { Label } from "@m-ai-a/ui/components/label";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { ErrorNotice, LoadError } from "../shell/ErrorNotice";
import { LongText } from "../shell/LongText";
import { PlatformHeading } from "./PlatformHeading";
import { GRANT_STATUSES, type GrantStatus } from "./search";
import { GRANT_SCOPE, GRANT_STATUS, counted, fullTime, grantTone } from "./words";

export function GrantsPage() {
  const { t } = useI18n();
  const search: { status?: GrantStatus } = useSearch({ strict: false });
  const navigate = useNavigate();
  const id = React.useId();
  return (
    <>
      <PlatformHeading
        title={t("Support access")}
        description={t("Each time an operator asked to enter a customer's console: the customer's decision, the scope and how long. The customer sees the same list.")}
      />
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={id}>{t("State")}</Label>
          <NativeSelect
            id={id}
            className="w-full sm:w-fit"
            value={search.status ?? ""}
            onChange={(e) => void navigate({ to: "/platform/access", search: e.target.value ? { status: e.target.value as GrantStatus } : {}, replace: true })}
          >
            <NativeSelectOption value="">{t("Every state")}</NativeSelectOption>
            {GRANT_STATUSES.map((s) => (
              <NativeSelectOption key={s} value={s}>
                {t(GRANT_STATUS[s])}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <GrantsList status={search.status} showCustomer />
      </div>
    </>
  );
}

/** The grants, fifty at a time: of one customer (`tenantId`) or all, in one state or all. */
export function GrantsList({ tenantId, status, showCustomer = false }: { tenantId?: string; status?: GrantStatus | undefined; showCustomer?: boolean }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const key = useQueryKey();
  const list = useInfiniteQuery({
    queryKey: key("platform", "grants", tenantId ?? null, status ?? null),
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: "50", ...(tenantId ? { tenantId } : {}), ...(status ? { status } : {}) });
      if (pageParam) q.set("cursor", pageParam);
      return api<SupportGrantList>(`/v1/platform/support-grants?${q}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
    retry: false,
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
  if (list.isError && !list.data) {
    // Off on this installation (SUPPORT_ACCESS): the routes answer 404.
    if (list.error instanceof ApiError && list.error.status === 404)
      return (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldOff aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("Support access is off on this installation")}</EmptyTitle>
            <EmptyDescription>{t("It is turned on once its security review has passed. Until then nobody of the provider enters a customer's console.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      );
    return <LoadError title={t("The support access could not be loaded")} error={list.error} retry={() => void list.refetch()} />;
  }
  if (!rows.length)
    return (
      <Empty variant="outline">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ShieldCheck aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{t("No support access")}</EmptyTitle>
          <EmptyDescription>{tenantId ? t("No operator has asked to enter this customer's console.") : t("No operator has asked to enter a customer's console.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const columns: Column<SupportGrant>[] = [
    {
      head: showCustomer ? t("Customer") : t("Asked"),
      glance: showCustomer ? (g) => fullTime(lang, g.requestedAt) : undefined,
      cell: (g) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          {showCustomer ? (
            <Link to="/platform/customers/$tenantId/$tab" params={{ tenantId: g.tenantId, tab: "access" }} className="font-medium break-words text-primary underline-offset-4 hover:underline">
              {g.tenantName ?? g.tenantId}
            </Link>
          ) : null}
          <span className="text-sm whitespace-nowrap text-muted-foreground">{fullTime(lang, g.requestedAt)}</span>
        </div>
      ),
    },
    { head: t("Operator"), stack: true, cell: (g) => <span className="break-words">{g.operator.name}</span> },
    {
      head: t("Scope"),
      stack: true,
      cell: (g) => (
        <div className="flex flex-col">
          <span>{t(GRANT_SCOPE[g.scope])}</span>
          <span className="text-sm text-muted-foreground">
            {g.sites ? counted(i18n, g.sites.length, msg("{0} site"), msg("{0} sites")) : t("Every site")} · {counted(i18n, g.hours, msg("{0} hour"), msg("{0} hours"))}
          </span>
        </div>
      ),
    },
    {
      head: t("Reason"),
      stack: true,
      cell: (g) => (
        <div className="flex min-w-0 flex-col">
          {/* Three lines in a column of the table, the rest on hover; under its row and on a phone, all of it. */}
          <span className="line-clamp-3 wrap-anywhere in-[dd]:line-clamp-none" title={g.reason}>
            <LongText>{g.reason}</LongText>
          </span>
          {g.ticket ? <span className="font-mono text-sm wrap-anywhere text-muted-foreground">{g.ticket}</span> : null}
        </div>
      ),
    },
    {
      head: t("State"),
      stack: true,
      glance: (g) => <Badge variant={grantTone(g.status)}>{t(GRANT_STATUS[g.status])}</Badge>,
      cell: (g) => (
        <div className="flex flex-col items-start gap-1">
          <Badge variant={grantTone(g.status)}>{t(GRANT_STATUS[g.status])}</Badge>
          {g.status === "active" && g.expiresAt ? <span className="text-sm text-muted-foreground">{t("Until {0}", fullTime(lang, g.expiresAt))}</span> : null}
          {g.status === "requested" ? <span className="text-sm text-muted-foreground">{t("Answer by {0}", fullTime(lang, g.requestExpiresAt))}</span> : null}
          {g.endedBy?.name ? <span className="text-sm text-muted-foreground">{t("By {0}", g.endedBy.name)}</span> : null}
        </div>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <DataTable label={t("Support access")} rows={rows} rowKey={(g) => g.id} columns={columns} titles />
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

/**
 * Customers: every organisation the installation serves, with its health from what it already stores (GET
 * /v1/platform/tenants?health=true). Figures only: no conversation, visitor, person's address or knowledge content.
 * Fifty at a time, as the API pages them; the figures are computed for the customers shown.
 */
import * as React from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import type { TenantHealth } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Building2, CircleCheck, Search } from "lucide-react";
import { formats } from "../format";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { LoadError } from "../shell/ErrorNotice";
import { type Customer, ShareBar, StatusBadge, signals } from "./health";
import { PlatformHeading } from "./PlatformHeading";
import type { CustomersSearch, CustomerStatus } from "./search";
import { ago, compact, counted, fullTime } from "./words";

interface CustomerPage {
  items: Customer[];
  nextCursor: string | null;
}

const PAGE = 50;

export function CustomersPage() {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const key = useQueryKey();
  const search: CustomersSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  const list = useInfiniteQuery({
    queryKey: key("platform", "customers", search),
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ health: "true", limit: String(PAGE), ...(search.q ? { q: search.q } : {}), ...(search.status ? { status: search.status } : {}) });
      if (pageParam) q.set("cursor", pageParam);
      return api<CustomerPage>(`/v1/platform/tenants?${q}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const go = (change: CustomersSearch) => void navigate({ to: "/platform", search: (prev: CustomersSearch) => clean({ ...prev, ...change }), replace: true });
  const rows = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const filtered = Boolean(search.q || search.status);

  return (
    <>
      <PlatformHeading
        title={t("Customers")}
        description={t("Every organisation you serve: its state, its activity and what needs a look. Figures only: no conversations, visitors or people's addresses.")}
      />
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <SearchBox value={search.q ?? ""} onSearch={(q) => go({ q: q || undefined })} />
          <ToggleGroup
            type="single"
            variant="outline"
            value={search.status ?? "all"}
            onValueChange={(v) => v && go({ status: v === "all" ? undefined : (v as CustomerStatus) })}
            aria-label={t("State")}
          >
            <ToggleGroupItem value="all">{t("All")}</ToggleGroupItem>
            <ToggleGroupItem value="active">{t("Active")}</ToggleGroupItem>
            <ToggleGroupItem value="suspended">{t("Suspended")}</ToggleGroupItem>
          </ToggleGroup>
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            {list.isPlaceholderData ? (
              <>
                <Spinner aria-hidden="true" />
                {t("Updating…")}
              </>
            ) : null}
          </p>
        </div>

        {list.isPending ? (
          <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : list.isError ? (
          <LoadError title={t("The customers could not be loaded")} error={list.error} retry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <Empty variant="outline">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{filtered ? t("No customer matches") : t("No customers yet")}</EmptyTitle>
              <EmptyDescription>
                {filtered ? t("Try another name, or show every state.") : t("A customer appears here once it is created through the platform API.")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <CustomerTable rows={rows} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {list.hasNextPage
                  ? t("The first {0} customers.", formats(lang).num(rows.length))
                  : counted(i18n, rows.length, msg("{0} customer."), msg("{0} customers."))}
              </p>
              {list.hasNextPage ? (
                <Button variant="outline" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                  {list.isFetchingNextPage ? <Spinner aria-hidden="true" /> : null}
                  {t("Show more")}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}

const clean = (s: CustomersSearch): CustomersSearch => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== "")) as CustomersSearch;

function CustomerTable({ rows }: { rows: readonly Customer[] }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const columns: Column<Customer>[] = [
    {
      head: t("Customer"),
      cell: (c) => (
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            to="/platform/customers/$tenantId/$tab"
            params={{ tenantId: c.id, tab: "overview" }}
            className="font-medium wrap-anywhere text-primary underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
          <Labels customer={c} />
        </div>
      ),
    },
    { head: t("State"), cell: (c) => <StatusBadge customer={c} /> },
    {
      head: t("Last activity"),
      stack: true,
      cell: (c) => (c.health ? <Activity h={c.health} /> : "—"),
    },
    {
      head: t("Last 30 days"),
      numeric: true,
      cell: (c) => (
        <div className="flex flex-col items-end">
          <span>{counted(i18n, c.usage.conversations, msg("{0} conversation"), msg("{0} conversations"))}</span>
          <span className="text-sm text-muted-foreground">{t("{0} tokens", compact(lang, c.usage.inputTokens + c.usage.outputTokens))}</span>
        </div>
      ),
    },
    {
      head: t("Today"),
      stack: true,
      cell: (c) => (c.health ? <Today h={c.health} /> : "—"),
    },
    {
      head: t("Needs a look"),
      stack: true,
      cell: (c) => (c.health ? <Signals h={c.health} customerId={c.id} /> : "—"),
    },
  ];
  return <DataTable label={t("Customers")} rows={rows} rowKey={(c) => c.id} columns={columns} wide />;
}

/** The customer's own identifier and its labels, small under its name. */
function Labels({ customer }: { customer: Customer }) {
  const labels = Object.entries(customer.metadata);
  if (!customer.externalId && !labels.length) return null;
  return (
    <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {customer.externalId ? <span className="font-mono wrap-anywhere">{customer.externalId}</span> : null}
      {labels.slice(0, 3).map(([k, v]) => (
        <span key={k} className="wrap-anywhere">
          {k}: {v}
        </span>
      ))}
      {labels.length > 3 ? <span>+{labels.length - 3}</span> : null}
    </p>
  );
}

function Activity({ h }: { h: TenantHealth }) {
  const { t, lang } = useI18n();
  return (
    <div className="flex flex-col">
      <span title={h.lastConversationAt ? fullTime(lang, h.lastConversationAt) : undefined}>
        {h.lastConversationAt ? t("Conversation {0}", ago(lang, h.lastConversationAt)) : t("No conversations")}
      </span>
      <span className="text-sm text-muted-foreground" title={h.lastSignInAt ? fullTime(lang, h.lastSignInAt) : undefined}>
        {h.lastSignInAt ? t("Console sign-in {0}", ago(lang, h.lastSignInAt)) : t("Nobody signed in yet")}
      </span>
    </div>
  );
}

/** Today's tokens, and the fullest site's share of its daily budget. */
function Today({ h }: { h: TenantHealth }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  return (
    <div className="flex min-w-32 flex-col gap-1">
      <span>{t("{0} tokens", compact(lang, h.tokensToday))}</span>
      {h.budgetUsedToday !== null ? (
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShareBar share={h.budgetUsedToday} />
          <span className="shrink-0" title={t("The fullest site's share of its daily budget")}>
            {f.share(h.budgetUsedToday, 1)}
          </span>
        </span>
      ) : (
        <span className="text-sm text-muted-foreground">{t("No daily budget")}</span>
      )}
    </div>
  );
}

function Signals({ h, customerId }: { h: TenantHealth; customerId: string }) {
  const i18n = useI18n();
  const list = signals(i18n, h);
  if (!list.length)
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-4 text-success" />
        {i18n.t("All in order")}
      </span>
    );
  return (
    <ul className="flex flex-wrap gap-1.5">
      {list.map((s) => (
        <li key={s.text}>
          <Badge variant={s.tone} asChild>
            <Link to="/platform/customers/$tenantId/$tab" params={{ tenantId: customerId, tab: s.tab }}>
              {s.text}
            </Link>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** The name to look for, sent after a pause in typing or on Enter. */
function SearchBox({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const { t } = useI18n();
  const [text, setText] = React.useState(value);
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  React.useEffect(() => setText(value), [value]);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const send = (q: string) => {
    clearTimeout(timer.current);
    if (q.trim() !== value) onSearch(q.trim());
  };
  return (
    <InputGroup icon={<Search />} className="w-full sm:w-72">
      <Input
        type="search"
        value={text}
        aria-label={t("Search customers by name")}
        placeholder={t("Customer's name")}
        maxLength={200}
        onChange={(e) => {
          setText(e.target.value);
          clearTimeout(timer.current);
          const q = e.target.value;
          timer.current = setTimeout(() => send(q), 400);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") send(text);
        }}
      />
    </InputGroup>
  );
}

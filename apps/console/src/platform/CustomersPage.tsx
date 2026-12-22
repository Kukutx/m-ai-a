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
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { ToggleGroup, ToggleGroupItem } from "@m-ai-a/ui/components/toggle-group";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Building2, CircleCheck, Columns2, List, Search, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { formats } from "../format";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { LoadError } from "../shell/ErrorNotice";
import { type Customer, ShareBar, StatusBadge, signals } from "./health";
import { boardColumns, MANAGEMENT, MANAGEMENT_HINT, ManagementBadge } from "./management";
import { PlatformHeading } from "./PlatformHeading";
import type { CustomerManagement, CustomersSearch, CustomerStatus } from "./search";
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
      const q = new URLSearchParams({
        health: "true",
        limit: String(PAGE),
        ...(search.q ? { q: search.q } : {}),
        ...(search.status ? { status: search.status } : {}),
        ...(search.management ? { management: search.management } : {}),
      });
      if (pageParam) q.set("cursor", pageParam);
      return api<CustomerPage>(`/v1/platform/tenants?${q}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const go = (change: CustomersSearch) => void navigate({ to: "/platform", search: clean({ ...search, ...change }), replace: true });
  const rows = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const filtered = Boolean(search.q || search.status || search.management);
  const view = search.view ?? "board";
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  /** The choices that hide customers, said on the button that keeps them folded. */
  const choices = [search.status, search.management].filter(Boolean).length;

  return (
    <>
      <PlatformHeading
        title={t("Customers")}
        description={t("Every organisation you serve: its state, its activity and what needs a look.")}
        more={t("Figures only: no conversations, visitors or people's addresses.")}
        // It changes how the page shows them, not which: beside the title, apart from the filters.
        actions={<ViewSwitch view={view} onView={(v) => go({ view: v })} />}
        phoneActions={false}
      />
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {/* On a phone the search and one button; the choices unfold under them, so the first customer is near the top. */}
          <div className="@container/find w-full sm:contents">
            {/* Side by side, or with large text the button under the search: by the room there is, not by the number in the button. */}
            <div className="flex flex-col gap-2 @3xs/find:flex-row @3xs/find:items-center">
              <SearchBox value={search.q ?? ""} busy={list.isPlaceholderData} onSearch={(q) => go({ q: q || undefined })} />
              <Button
                variant="outline"
                className="self-start sm:hidden @3xs/find:self-auto"
                aria-expanded={filtersOpen}
                aria-controls="customers-filters"
                aria-label={choices ? t("Filters ({0})", choices) : t("Filters")}
                onClick={() => setFiltersOpen((v) => !v)}
              >
                <SlidersHorizontal aria-hidden="true" />
                {choices || null}
              </Button>
            </div>
          </div>
          <div id="customers-filters" className={`${filtersOpen ? "flex" : "hidden"} w-full flex-col gap-3 sm:contents`}>
            <Choice label={t("State")}>
              <ToggleGroup
                type="single"
                variant="outline"
                value={search.status ?? "all"}
                onValueChange={(v) => v && go({ status: v === "all" ? undefined : (v as CustomerStatus) })}
                aria-label={t("State")}
                className={OPTIONS}
              >
                <ToggleGroupItem value="all" className={OPTION}>
                  {t("All")}
                </ToggleGroupItem>
                <ToggleGroupItem value="active" className={OPTION}>
                  {t("Active")}
                </ToggleGroupItem>
                <ToggleGroupItem value="suspended" className={OPTION}>
                  {t("Suspended")}
                </ToggleGroupItem>
              </ToggleGroup>
            </Choice>
            <Choice label={t("Management")}>
              <ToggleGroup
                type="single"
                variant="outline"
                value={search.management ?? "all"}
                onValueChange={(v) => v && go({ management: v === "all" ? undefined : (v as CustomerManagement) })}
                aria-label={t("Management")}
                className={OPTIONS}
              >
                <ToggleGroupItem value="all" className={OPTION}>
                  {t("All")}
                </ToggleGroupItem>
                <ToggleGroupItem value="managed" className={OPTION}>
                  {t(MANAGEMENT.managed)}
                </ToggleGroupItem>
                <ToggleGroupItem value="status_only" className={OPTION}>
                  {t(MANAGEMENT.status_only)}
                </ToggleGroupItem>
              </ToggleGroup>
            </Choice>
            {/* On a phone here, folded with them: under the title it would push the first customer down. */}
            <div className="w-full sm:hidden">
              <Choice label={t("View")}>
                <ViewSwitch view={view} onView={(v) => go({ view: v })} />
              </Choice>
            </div>
          </div>
          {/* Read out only: seen, it is the sign that turns in the search field, so the list under it never moves. */}
          <p className="sr-only" role="status">
            {list.isPlaceholderData ? t("Updating…") : null}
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
            {view === "board" ? <CustomerBoard rows={rows} /> : <CustomerTable rows={rows} />}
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

/** A group's options: on a phone one per line, each as wide as the group; where there is room, in a row, each as wide as its words. */
const OPTIONS = "w-full flex-col items-stretch sm:w-fit sm:flex-row sm:items-center";
const OPTION = "flex-none justify-start sm:flex-auto sm:justify-center";

/** The customers as cards or as a list; cards, the usual view, are left out of the address. */
function ViewSwitch({ view, onView }: { view: "board" | "list"; onView: (view: CustomersSearch["view"]) => void }) {
  const { t } = useI18n();
  return (
    <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && onView(v === "board" ? undefined : "list")} aria-label={t("View")} className={OPTIONS}>
      <ToggleGroupItem value="board" className={OPTION}>
        <Columns2 aria-hidden="true" />
        {t("Cards")}
      </ToggleGroupItem>
      <ToggleGroupItem value="list" className={OPTION}>
        <List aria-hidden="true" />
        {t("List")}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** A group of choices with its name: above it on a phone, before it in the row where there is room (two groups start with «All»). */
function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-2">
      <span aria-hidden="true" className="text-sm font-medium">
        {label}
      </span>
      {children}
    </div>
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
        // The name's longest word holds the column open: a name wraps between words, never inside one.
        <div className="flex min-w-0 flex-col gap-1 @4xl/rows:min-w-32">
          <Link
            to="/platform/customers/$tenantId/$tab"
            params={{ tenantId: c.id, tab: "overview" }}
            className="font-medium break-words text-primary underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
          <Labels customer={c} />
        </div>
      ),
    },
    {
      head: t("State and management"),
      cell: (c) => (
        <div className="flex flex-col items-end gap-1.5 @4xl/rows:items-start">
          <StatusBadge customer={c} stacked />
          <ManagementBadge value={c.management} />
        </div>
      ),
    },
    {
      head: t("Last activity"),
      cell: (c) => (c.health ? <Activity h={c.health} titled /> : "—"),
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
      cell: (c) => (c.health ? <SignalLines h={c.health} customerId={c.id} /> : "—"),
    },
  ];
  return <DataTable label={t("Customers")} rows={rows} rowKey={(c) => c.id} columns={columns} wide fill />;
}

/**
 * The customers as cards, in a column for each way we look after them (those we manage first), as a board: each card
 * its state, what needs a look, its activity and today's use. On a narrow screen the columns follow each other. A column
 * no customer is in is not drawn, and the other takes the whole width, its cards from the left.
 */
function CustomerBoard({ rows }: { rows: readonly Customer[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  const groups = boardColumns(rows);
  return (
    <div className={`grid grid-cols-1 gap-4 ${groups.length > 1 ? "lg:grid-cols-2" : ""}`}>
      {groups.map(({ management: m, items }) => (
        <section key={m} aria-labelledby={`board-${m}`} className="@container/column flex min-w-0 flex-col gap-3 rounded-xl bg-muted/50 p-3">
          <header className="flex flex-col gap-1 px-1">
            <h2 id={`board-${m}`} className="flex items-center gap-2 font-heading text-lg font-bold text-heading">
              {t(MANAGEMENT[m])}
              <Badge variant="outline" aria-label={counted(i18n, items.length, msg("{0} customer"), msg("{0} customers"))}>
                {items.length}
              </Badge>
            </h2>
            <p className="text-sm text-muted-foreground">{t(MANAGEMENT_HINT[m])}</p>
          </header>
          {/* As many cards side by side as the column holds at a width their words need. */}
          <ul className="grid grid-cols-1 gap-3 @2xl/column:grid-cols-2 @5xl/column:grid-cols-3 @7xl/column:grid-cols-4">
            {items.map((c) => (
              <li key={c.id} className="min-w-0">
                <CustomerCard customer={c} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function CustomerCard({ customer: c }: { customer: Customer }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const h = c.health;
  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle className="min-w-0">
          <Link
            to="/platform/customers/$tenantId/$tab"
            params={{ tenantId: c.id, tab: "overview" }}
            className="font-semibold wrap-anywhere text-primary underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge customer={c} />
          {h ? <span className="text-sm text-muted-foreground">{counted(i18n, h.sites.total, msg("{0} site"), msg("{0} sites"))}</span> : null}
        </div>
        <Labels customer={c} />
      </CardHeader>
      <CardContent className="grow">{h ? <SignalLines h={h} customerId={c.id} /> : null}</CardContent>
      <CardFooter>
        <div className="@container/foot flex w-full flex-wrap items-end justify-between gap-x-4 gap-y-2 text-sm">
          {h ? <Activity h={h} /> : <span />}
          {/* On the right beside the activity; under it, on a narrow card, aligned with it. */}
          <div className="flex flex-col items-start text-muted-foreground @sm/foot:items-end">
            <span>{counted(i18n, c.usage.conversations, msg("{0} conversation"), msg("{0} conversations"))}</span>
            <span>{h ? t("{0} tokens today", compact(lang, h.tokensToday)) : t("{0} tokens", compact(lang, c.usage.inputTokens + c.usage.outputTokens))}</span>
          </div>
        </div>
      </CardFooter>
    </Card>
  );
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

/**
 * The last conversation and the last console sign-in, a line each. `titled`, under a heading that already says "Last
 * activity": in few words, the whole sentence read out by a screen reader and shown with the time under the mouse.
 */
function Activity({ h, titled = false }: { h: TenantHealth; titled?: boolean }) {
  const { t, lang } = useI18n();
  const conversation = h.lastConversationAt && ago(lang, h.lastConversationAt);
  const signIn = h.lastSignInAt && ago(lang, h.lastSignInAt);
  const line = (whole: string, short: string, iso: string | null) => {
    const time = iso && fullTime(lang, iso);
    if (!titled) return <span title={time ?? undefined}>{whole}</span>;
    return (
      <span title={time ? `${whole} · ${time}` : whole}>
        <span aria-hidden="true">{short}</span>
        <span className="sr-only">{whole}</span>
      </span>
    );
  };
  return (
    <div className="flex flex-col">
      {line(conversation ? t("Last conversation {0}", conversation) : t("No conversations"), conversation || t("None yet"), h.lastConversationAt)}
      <span className="text-sm text-muted-foreground">
        {line(signIn ? t("Last console sign-in {0}", signIn) : t("Nobody signed in yet"), signIn ? t("sign-in: {0}", signIn) : t("sign-in: never"), h.lastSignInAt)}
      </span>
    </div>
  );
}

/** Today's tokens, and the fullest site's share of its daily budget. */
function Today({ h }: { h: TenantHealth }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  return (
    <div className="flex min-w-24 flex-col gap-1">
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

function AllInOrder() {
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <CircleCheck aria-hidden="true" className="size-4 text-success" />
      {t("All in order")}
    </span>
  );
}

/** What needs a look, one per line, each leading to the tab that shows it: a long one wraps where there is no room. */
function SignalLines({ h, customerId }: { h: TenantHealth; customerId: string }) {
  const i18n = useI18n();
  const list = signals(i18n, h);
  if (!list.length) return <AllInOrder />;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {list.map((s) => (
        <li key={s.text} className="flex items-start gap-2">
          <TriangleAlert aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${s.tone === "attention" ? "text-attention" : "text-warning"}`} />
          <Link
            to="/platform/customers/$tenantId/$tab"
            params={{ tenantId: customerId, tab: s.tab }}
            className="min-w-0 font-medium break-words underline-offset-4 hover:underline"
          >
            {s.text}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The name to look for, sent after a pause in typing or on Enter. `busy`: customers are being looked for (its icon turns). */
function SearchBox({ value, busy, onSearch }: { value: string; busy: boolean; onSearch: (q: string) => void }) {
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
    <InputGroup icon={busy ? <Spinner aria-hidden="true" /> : <Search />} className="min-w-0 sm:w-72">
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

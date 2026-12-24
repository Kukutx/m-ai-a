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
import { Building2, CircleCheck, CirclePause, Columns2, List, Search, TriangleAlert } from "lucide-react";
import { formats } from "../format";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { LoadError } from "../shell/ErrorNotice";
import { LongText } from "../shell/LongText";
import { FilterBar, type SelectFilter } from "../sites";
import { BudgetShare, type Customer, StatusBadge, signals, stopped } from "./health";
import { boardColumns, MANAGEMENT, MANAGEMENT_HINT, MANAGEMENT_ORDER, ManagementBadge } from "./management";
import { NewCustomerButton } from "./NewCustomer";
import { PlatformHeading } from "./PlatformHeading";
import { usePlatformCan } from "./platformSession";
import type { CustomerManagement, CustomersSearch, CustomerStatus } from "./search";
import { ago, compact, counted, fullTime } from "./words";

interface CustomerPage {
  items: Customer[];
  nextCursor: string | null;
}

const PAGE = 50;
/** What the server is asked for each state the badge can say. */
const STATE_QUERY: Record<CustomerStatus, Record<string, string>> = {
  activating: { status: "active", ownerInvitation: "open" },
  active: { status: "active", ownerInvitation: "none" },
  suspended: { status: "suspended" },
};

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
        ...(search.status ? STATE_QUERY[search.status] : {}),
        ...(search.management ? { management: search.management } : {}),
      });
      if (pageParam) q.set("cursor", pageParam);
      return api<CustomerPage>(`/v1/platform/tenants?${q}`, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
  });
  const mayCreate = usePlatformCan()("platform:tenants.write");
  const go = (change: CustomersSearch) => void navigate({ to: "/platform", search: clean({ ...search, ...change }), replace: true });
  const rows = React.useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const filtered = Boolean(search.q || search.status || search.management);
  const view = search.view ?? "board";
  const filters: SelectFilter[] = [
    {
      key: "status",
      label: t("State"),
      value: search.status ?? "",
      options: [
        ["", t("All")],
        ["activating", t("Being activated")],
        ["active", t("Active")],
        ["suspended", t("Suspended")],
      ],
      onChange: (v) => go({ status: v ? (v as CustomerStatus) : undefined }),
      chip: (text) => `${t("State")}: ${text}`,
    },
    {
      key: "management",
      label: t("Management"),
      value: search.management ?? "",
      options: [["", t("All")], ...MANAGEMENT_ORDER.map((m) => [m, t(MANAGEMENT[m])] as const)],
      onChange: (v) => go({ management: v ? (v as CustomerManagement) : undefined }),
      chip: (text) => `${t("Management")}: ${text}`,
    },
  ];

  return (
    <>
      <PlatformHeading
        title={t("Customers")}
        description={t("Every organisation you serve: its state, its activity and what needs a look.")}
        more={t("Figures only: no conversations, visitors or people's addresses.")}
        // The view changes how the page shows them, not which: beside the title, apart from the filters (on a phone, there).
        actions={
          <>
            <div className="hidden sm:block">
              <ViewSwitch view={view} onView={(v) => go({ view: v })} />
            </div>
            <NewCustomerButton />
          </>
        }
        phoneActions={mayCreate}
      />
      <div className="flex flex-col gap-4">
        <FilterBar
          lead={<SearchBox value={search.q ?? ""} busy={list.isPlaceholderData} onSearch={(q) => go({ q: q || undefined })} />}
          filters={filters}
          loading={false}
          named
          // On a phone here, folded with them: under the title it would push the first customer down.
          shown={{
            key: "view",
            label: t("View"),
            value: view,
            options: [
              ["board", t("Cards")],
              ["list", t("List")],
            ],
            onChange: (v) => go({ view: v === "list" ? "list" : undefined }),
          }}
        >
          {/* Read out only: seen, it is the sign that turns in the search field, so the list under it never moves. */}
          <p className="sr-only" role="status">
            {list.isPlaceholderData ? t("Updating…") : null}
          </p>
        </FilterBar>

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
                {filtered ? t("Try another name, or show every state.") : mayCreate ? t("Create the first one with «New customer»: its owner gets an invitation.") : t("A customer appears here once someone who may create one does.")}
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

/** The customers as cards or as a list; cards, the usual view, are left out of the address. */
function ViewSwitch({ view, onView }: { view: "board" | "list"; onView: (view: CustomersSearch["view"]) => void }) {
  const { t } = useI18n();
  return (
    <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && onView(v === "board" ? undefined : "list")} aria-label={t("View")}>
      <ToggleGroupItem value="board">
        <Columns2 aria-hidden="true" />
        {t("Cards")}
      </ToggleGroupItem>
      <ToggleGroupItem value="list">
        <List aria-hidden="true" />
        {t("List")}
      </ToggleGroupItem>
    </ToggleGroup>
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
      glance: (c) => <StatusBadge customer={c} />,
      cell: (c) => (
        <div className="flex flex-col items-start gap-1.5">
          <StatusBadge customer={c} stacked />
          <ManagementBadge value={c.management} />
        </div>
      ),
    },
    {
      head: t("Last activity"),
      glance: (c) => (c.health?.lastConversationAt ? t("Last conversation {0}", ago(lang, c.health.lastConversationAt)) : null),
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
      line: true,
      glance: (c) => (c.health && signals(i18n, c.health).length ? <SignalLines h={c.health} customer={c} /> : null),
      cell: (c) => (c.health ? <SignalLines h={c.health} customer={c} /> : "—"),
    },
  ];
  return <DataTable label={t("Customers")} rows={rows} rowKey={(c) => c.id} columns={columns} fill />;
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
      <CardContent className="grow">{h ? <SignalLines h={h} customer={c} /> : null}</CardContent>
      <CardFooter>
        <div className="@container/foot w-full">
          {/* The use on the right of the activity; under it and aligned with it, in every card alike, where the longest would not fit beside it. */}
          <div className="flex flex-col gap-x-4 gap-y-2 text-sm @md/foot:flex-row @md/foot:items-end @md/foot:justify-between">
            {h ? <Activity h={h} /> : <span />}
            <div className="flex flex-col items-start text-muted-foreground @md/foot:shrink-0 @md/foot:items-end">
              <span>{counted(i18n, c.usage.conversations, msg("{0} conversation"), msg("{0} conversations"))}</span>
              <span>{h ? t("{0} tokens today", compact(lang, h.tokensToday)) : t("{0} tokens", compact(lang, c.usage.inputTokens + c.usage.outputTokens))}</span>
            </div>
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
      {customer.externalId ? <span className="font-mono wrap-anywhere"><LongText>{customer.externalId}</LongText></span> : null}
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
        <BudgetShare share={h.budgetUsedToday} figure={f.share(h.budgetUsedToday, 1)} title={t("The fullest site's share of its daily budget")} />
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

/**
 * What needs a look, one per line, each leading to the tab that shows it: a long one wraps where there is no room. A
 * customer suspended or about to be deleted, or whose first owner has not come in yet, says so first, and is never «all
 * in order».
 */
function SignalLines({ h, customer }: { h: TenantHealth; customer: Customer }) {
  const i18n = useI18n();
  const list = signals(i18n, h);
  // Said without a warning: nothing to do yet, but nothing in order either.
  const state = stopped(i18n, customer) ?? (h.ownerInvitation === "pending" ? i18n.t("Waiting for the first owner") : null);
  if (!list.length && !state) return <AllInOrder />;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {state ? (
        <li className="flex items-start gap-2 text-muted-foreground">
          <CirclePause aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{state}</span>
        </li>
      ) : null}
      {list.map((s) => (
        <li key={s.text} className="flex items-start gap-2">
          <TriangleAlert aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${s.tone === "attention" ? "text-attention" : "text-warning"}`} />
          <Link
            to="/platform/customers/$tenantId/$tab"
            params={{ tenantId: customer.id, tab: s.tab }}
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
    // On a phone the filter button stands beside it, or with large text under it: by the room there is, not by the
    // number the button may show, so choosing a filter moves nothing. Where the two filters do not fit beside it, it has
    // a row of its own. It takes the room they leave, so the row ends where the customers under it do; its largest width
    // shows on a very wide page alone, where the row ends well before them.
    <InputGroup icon={busy ? <Spinner aria-hidden="true" /> : <Search />} className="min-w-0 grow-8 basis-full @3xs/filters:basis-0 @lg/filters:basis-full @2xl/filters:basis-40 @4xl/filters:max-w-5xl">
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

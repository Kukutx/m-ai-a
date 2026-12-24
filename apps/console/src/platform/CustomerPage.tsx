/**
 * One customer, read only, in tabs (design: provider and customer consoles, §2 item 2): overview, people, sites,
 * usage, the platform log about it, support access, settings. What an operator sees without a grant: figures, counts
 * and the customer's own settings, never conversations, visitors, people's addresses or knowledge content (§1.1).
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { SiteHealth, TenantHealth } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@m-ai-a/ui/components/tabs";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ArrowLeft, CircleCheck, Info } from "lucide-react";
import { formats } from "../format";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { LoadError } from "../shell/ErrorNotice";
import { FactList, type Fact } from "../shell/FactList";
import { Section } from "../shell/Section";
import { useTiles } from "../shell/TileGrid";
import { LongText } from "../shell/LongText";
import { GrantsList } from "./GrantsPage";
import { Half, Halves } from "./Halves";
import { BudgetShare, type Customer, ShareBar, StatusBadge, signals, stopped } from "./health";
import { CeilingValue, LifecycleNotice, LifecycleSection, Recoveries } from "./lifecycle";
import { LogList } from "./LogPage";
import { ManagementBadge, ManagementCard } from "./management";
import { OwnerInvitationNotice } from "./NewCustomer";
import { PlatformHeading } from "./PlatformHeading";
import { usePlatformCan } from "./platformSession";
import { CUSTOMER_TABS, type CustomerTab, isCustomerTab } from "./search";
import { SignInPolicyFacts } from "./SignInPolicy";
import { ago, compact, counted, day, fullTime } from "./words";

const TAB: Record<CustomerTab, string> = {
  overview: msg("Overview"),
  people: msg("People"),
  sites: msg("Sites"),
  usage: msg("Usage"),
  audit: msg("Log"),
  access: msg("Support access"),
  settings: msg("Settings"),
};

export function CustomerPage() {
  const { t, lang } = useI18n();
  const { tenantId, tab } = useParams({ strict: false }) as { tenantId: string; tab: string };
  const navigate = useNavigate();
  const key = useQueryKey();
  const can = usePlatformCan();
  const customer = useQuery({
    queryKey: key("platform", "customer", tenantId),
    queryFn: ({ signal }) => api<Customer>(`/v1/platform/tenants/${encodeURIComponent(tenantId)}`, { signal }),
    // What others do meanwhile (its first owner comes in, a colleague sends the invitation again) shows on coming back.
    refetchOnWindowFocus: true,
    refetchInterval: (q) => (q.state.data?.ownerInvitation?.sending ? 5_000 : false),
  });
  // Tabs the operator's role reads: the platform log and support access need their own permission.
  const tabs = CUSTOMER_TABS.filter((x) => (x === "audit" ? can("platform:log.read") : x === "access" ? can("platform:support") : true));
  const current: CustomerTab = isCustomerTab(tab) && tabs.includes(tab) ? tab : "overview";
  const back = (
    <Link to="/platform" className="flex w-fit items-center gap-1 text-2xs font-semibold tracking-label text-primary uppercase underline-offset-4 hover:underline">
      <ArrowLeft aria-hidden="true" className="size-3.5" />
      {t("Customers")}
    </Link>
  );

  if (customer.isPending)
    return (
      <div className="flex flex-col gap-4" role="status" aria-label={t("Loading")}>
        <Skeleton className="h-16 w-1/2" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  const gone = customer.error instanceof ApiError && customer.error.status === 404;
  // Read again without luck (the connection gone for a moment), the page stays as it was, with what is open on it; not
  // when the customer is gone.
  if (gone || !customer.data) {
    return (
      <>
        <PlatformHeading title={gone ? t("Customer not found") : t("Customer")} above={back} />
        {gone ? (
          <p className="text-muted-foreground">{t("It may have been deleted, or the address is wrong.")}</p>
        ) : (
          <LoadError title={t("The customer could not be loaded")} error={customer.error} retry={() => void customer.refetch()} />
        )}
      </>
    );
  }
  const c = customer.data;
  return (
    <>
      <PlatformHeading
        title={c.name}
        above={back}
        meta={
          <>
            <StatusBadge customer={c} />
            <ManagementBadge value={c.management} />
            {c.externalId ? <span className="font-mono text-sm wrap-anywhere text-muted-foreground"><LongText>{c.externalId}</LongText></span> : null}
            <span className="text-sm text-muted-foreground">{t("Customer since {0}", day(lang, c.createdAt))}</span>
          </>
        }
      />
      <LifecycleNotice customer={c} />
      <OwnerInvitationNotice customer={c} />
      <Tabs value={current} onValueChange={(v) => void navigate({ to: "/platform/customers/$tenantId/$tab", params: { tenantId, tab: v }, replace: true })}>
        <TabsList aria-label={t("Parts of the customer's page")}>
          {tabs.map((x) => (
            <TabsTrigger key={x} value={x}>
              {t(TAB[x])}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview">{current === "overview" ? <OverviewTab customer={c} /> : null}</TabsContent>
        <TabsContent value="people">{current === "people" ? <PeopleTab customer={c} /> : null}</TabsContent>
        <TabsContent value="sites">{current === "sites" ? <SitesTab customer={c} /> : null}</TabsContent>
        <TabsContent value="usage">{current === "usage" ? <UsageTab customer={c} /> : null}</TabsContent>
        {tabs.includes("audit") ? <TabsContent value="audit">{current === "audit" ? <LogList tenantId={c.id} /> : null}</TabsContent> : null}
        {tabs.includes("access") ? <TabsContent value="access">{current === "access" ? <GrantsList tenantId={c.id} /> : null}</TabsContent> : null}
        <TabsContent value="settings">{current === "settings" ? <SettingsTab customer={c} /> : null}</TabsContent>
      </Tabs>
    </>
  );
}

/** Figures whose health the server did not send (an older server): said once, not as zeros. */
function NoHealth() {
  const { t } = useI18n();
  return <p className="text-muted-foreground">{t("This server does not compute the customers' health yet.")}</p>;
}

function Figure({ title, value, detail }: { title: string; value: string; detail?: string }) {
  return (
    <div className="@container/figure">
      <Card size="sm" className="h-full">
        <CardHeader>
          <CardDescription>{title}</CardDescription>
          <CardTitle variant="figure-fit">{value}</CardTitle>
          {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
        </CardHeader>
      </Card>
    </div>
  );
}

/** The figures in rows: the names of a row as tall as its longest, so its values stand on one line (TileGrid). */
function FigureRows({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useTiles(ref);
  return (
    <div ref={ref} className="grid h-full grid-cols-1 gap-4 @lg/figures:grid-cols-2 @4xl/figures:grid-cols-4 wide-page:@4xl/figures:grid-cols-2">
      {children}
    </div>
  );
}

function OverviewTab({ customer: c }: { customer: Customer }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const f = formats(lang);
  const h = c.health;
  if (!h) return <NoHealth />;
  // The open invitation of its first owner has a notice of its own, above.
  const list = signals(i18n, { ...h, ownerInvitation: null });
  const tokens30 = c.usage.inputTokens + c.usage.outputTokens;
  return (
    <div className="flex flex-col gap-8">
      <Halves>
        <ManagementCard customer={c} />
        {list.length ? (
          <Alert variant="warning" className="content-start">
            <Info />
            <AlertTitle>{t("Needs a look")}</AlertTitle>
            <AlertDescription>
              <ul className="flex flex-col gap-1">
                {list.map((s) => (
                  <li key={s.text}>
                    <Link to="/platform/customers/$tenantId/$tab" params={{ tenantId: c.id, tab: s.tab }} className="underline underline-offset-4">
                      {s.text}
                    </Link>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : stopped(i18n, c) || h.ownerInvitation ? null : (
          <p className="flex items-start gap-2 text-muted-foreground">
            {/* On the first line of the words, however many they take. */}
            <CircleCheck aria-hidden="true" className="h-lh w-4 shrink-0 text-success" />
            {t("All in order: no site blocked, no source failing, every owner with two-step verification.")}
          </p>
        )}
      </Halves>
      <Halves>
        <section aria-label={t("Figures")} className="@container/figures">
          <FigureRows>
            <Figure title={t("Conversations, last 30 days")} value={f.num(c.usage.conversations)} />
            <Figure title={t("Tokens, last 30 days")} value={compact(lang, tokens30)} detail={t("{0} in, {1} out", compact(lang, c.usage.inputTokens), compact(lang, c.usage.outputTokens))} />
            <Figure title={t("Tokens today")} value={compact(lang, h.tokensToday)} detail={h.budgetUsedToday !== null ? t("Fullest site: {0} of its budget", f.share(h.budgetUsedToday, 1)) : t("No daily budget")} />
            <Figure title={t("Waiting for a person")} value={f.num(h.handoffsWaiting)} detail={t("Visitors who asked for a person, now")} />
          </FigureRows>
        </section>
        <FactList
          label={t("Activity")}
          facts={[
            { name: t("Last conversation"), value: h.lastConversationAt ? <When iso={h.lastConversationAt} /> : t("None yet") },
            { name: t("Last console sign-in"), value: h.lastSignInAt ? <When iso={h.lastSignInAt} /> : t("Nobody signed in yet") },
            {
              name: t("Sources"),
              value: h.failingSources.count
                ? `${counted(i18n, h.failingSources.count, msg("{0} source failing"), msg("{0} sources failing"))}${h.failingSources.since ? ` · ${t("since {0}", day(lang, h.failingSources.since))}` : ""}`
                : t("None failing"),
            },
            { name: t("Figures computed"), value: <When iso={h.computedAt} /> },
          ]}
        />
      </Halves>
    </div>
  );
}

function When({ iso }: { iso: string }) {
  const { lang } = useI18n();
  return (
    <span>
      {ago(lang, iso)} <span className="text-muted-foreground">· {fullTime(lang, iso)}</span>
    </span>
  );
}

function PeopleTab({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const can = usePlatformCan();
  const f = formats(lang);
  const h = c.health;
  if (!h) return <NoHealth />;
  const whose = (
    <p className="flex max-w-prose items-start gap-2 text-sm text-muted-foreground">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {t("Names and addresses are the customer's: you see them only inside a support access an owner approved. An owner signing in through single sign-on gets two-step verification from the organisation's identity provider and is not counted here.")}
    </p>
  );
  const recovery = can("platform:recovery");
  return (
    <Halves>
      <Half>
        <Section title={t("People")}>
          <FactList
            label={t("People")}
            facts={[
              { name: t("People who can sign in"), value: f.num(h.people.active) },
              { name: t("Owners"), value: h.people.owners ? f.num(h.people.owners) : <Badge variant="attention">{t("No owner")}</Badge> },
              {
                name: t("Owners without two-step verification"),
                value: h.people.ownersWithoutSecondFactor ? <Badge variant="attention">{f.num(h.people.ownersWithoutSecondFactor)}</Badge> : t("None"),
              },
              { name: t("Last console sign-in"), value: h.lastSignInAt ? <When iso={h.lastSignInAt} /> : t("Nobody signed in yet") },
            ]}
          />
          {recovery ? whose : null}
        </Section>
      </Half>
      <Half>{recovery ? <Recoveries customer={c} /> : whose}</Half>
    </Halves>
  );
}

function SitesTab({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const sites = c.health?.siteList;
  if (!c.health || !sites) return <NoHealth />;
  if (!sites.length) return <p className="text-muted-foreground">{t("No sites yet: the customer has not published an assistant.")}</p>;
  const columns: Column<SiteHealth>[] = [
    {
      head: t("Site"),
      cell: (s) => (
        <div className="flex min-w-0 flex-col">
          <span className="font-medium break-words">{s.name}</span>
          <span className="text-sm text-muted-foreground">{s.kind === "channel" ? t("Messaging channel") : t("Website")}</span>
        </div>
      ),
    },
    {
      head: t("State"),
      glance: true,
      cell: (s) => (s.paused ? <Badge variant="neutral">{t("Paused")}</Badge> : <Badge variant="success">{t("Running")}</Badge>),
    },
    { head: t("Readiness"), stack: true, cell: (s) => <Readiness site={s} /> },
    {
      head: t("Today"),
      stack: true,
      cell: (s) => (
        <div className="flex min-w-32 flex-col gap-1">
          <span>{s.dailyBudget ? t("{0} of {1} tokens", compact(lang, s.tokensToday), compact(lang, s.dailyBudget)) : t("{0} tokens", compact(lang, s.tokensToday))}</span>
          {s.dailyBudget ? (
            <BudgetShare share={s.tokensToday / s.dailyBudget} figure={f.share(s.tokensToday, s.dailyBudget)} />
          ) : (
            <span className="text-sm text-muted-foreground">{t("No daily budget")}</span>
          )}
        </div>
      ),
    },
  ];
  return (
    <Section title={t("Sites")} description={t("Each site's readiness check, as the customer's own Overview shows it, and its tokens today against its daily budget.")}>
      <DataTable label={t("Sites")} rows={sites} rowKey={(s) => s.id} columns={columns} fill />
    </Section>
  );
}

function Readiness({ site: s }: { site: SiteHealth }) {
  const i18n = useI18n();
  if (!s.open) return <span className="text-muted-foreground">{i18n.t("Unknown")}</span>;
  if (s.ready)
    return (
      <span className="flex flex-col">
        <Badge variant="success">{i18n.t("Ready")}</Badge>
        {s.open.advice ? <span className="text-sm text-muted-foreground">{counted(i18n, s.open.advice, msg("{0} piece of advice"), msg("{0} pieces of advice"))}</span> : null}
      </span>
    );
  return (
    <span className="flex flex-col gap-1">
      <Badge variant="attention">{counted(i18n, s.open.blocking, msg("{0} blocking step"), msg("{0} blocking steps"))}</Badge>
      {s.open.advice ? <span className="text-sm text-muted-foreground">{counted(i18n, s.open.advice, msg("{0} piece of advice"), msg("{0} pieces of advice"))}</span> : null}
    </span>
  );
}

function UsageTab({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const f = formats(lang);
  const h: TenantHealth | undefined = c.health;
  const ceiling = c.dailyTokenCeiling;
  const month: Fact[] = [
    { name: t("Conversations, last 30 days"), value: f.num(c.usage.conversations) },
    { name: t("Tokens in, last 30 days"), value: f.num(c.usage.inputTokens) },
    { name: t("Tokens out, last 30 days"), value: f.num(c.usage.outputTokens) },
  ];
  const today: Fact[] = [
    ...(h ? [{ name: t("Tokens today"), value: f.num(h.tokensToday) }] : []),
    {
      name: t("Daily ceiling for the whole organisation"),
      value: (
        <CeilingValue
          customer={c}
          used={
            ceiling && h ? (
              <span className="flex w-72 max-w-full items-center gap-2 text-sm text-muted-foreground">
                <ShareBar share={h.tokensToday / ceiling} />
                <span className="shrink-0">{t("{0} used today", f.share(h.tokensToday, ceiling))}</span>
              </span>
            ) : null
          }
        />
      ),
    },
    ...(h ? [{ name: t("Sites over their daily budget today"), value: h.sitesOverBudget ? <Badge variant="attention">{f.num(h.sitesOverBudget)}</Badge> : t("None") }] : []),
  ];
  return (
    <div className="flex flex-col gap-4">
      <Halves>
        <Section title={t("Last 30 days")}>
          <FactList label={t("Last 30 days")} facts={month} />
        </Section>
        <Section title={t("Today")}>
          <FactList label={t("Today")} facts={today} />
        </Section>
      </Halves>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t("Tokens count every answer, deleted conversations included, by UTC day. A cost estimate comes when the installation's models have prices.")}
      </p>
    </div>
  );
}

function SettingsTab({ customer: c }: { customer: Customer }) {
  const { t, lang } = useI18n();
  const labels = Object.entries(c.metadata);
  const facts: Fact[] = [
    { name: t("Name"), value: <span className="wrap-anywhere">{c.name}</span> },
    { name: t("Your identifier"), value: c.externalId ? <span className="font-mono wrap-anywhere"><LongText>{c.externalId}</LongText></span> : t("None") },
    {
      name: t("Labels"),
      value: labels.length ? (
        <ul className="flex flex-col gap-0.5">
          {labels.map(([k, v]) => (
            <li key={k} className="wrap-anywhere">
              <span className="font-mono text-sm">{k}</span>: {v}
            </li>
          ))}
        </ul>
      ) : (
        t("None")
      ),
    },
    { name: t("Created"), value: fullTime(lang, c.createdAt) },
    { name: t("Last changed"), value: fullTime(lang, c.updatedAt) },
  ];
  return (
    <Halves>
      <Half>
        <Section title={t("Customer")}>
          <FactList label={t("Customer")} facts={facts} />
        </Section>
        <LifecycleSection customer={c} />
      </Half>
      <Half>
        <Section title={t("Console sign-in")} description={t("The customer's sign-in rule, within the floor this installation sets for everyone.")}>
          <SignInPolicyFacts tenantId={c.id} />
        </Section>
      </Half>
    </Halves>
  );
}

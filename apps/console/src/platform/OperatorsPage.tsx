/**
 * Operators (GET /v1/platform/operators): the provider's staff, each with a platform role and two-step verification,
 * as members of the platform organisation. Customers see the same names and roles on their page «What the provider can
 * see and when».
 */
import { useQuery } from "@tanstack/react-query";
import type { PlatformOperator, PlatformOperatorList, PlatformRole } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { UserCog } from "lucide-react";
import { api } from "../session/api";
import { useQueryKey } from "../session/session";
import { DataTable, type Column } from "../shell/DataTable";
import { LoadError } from "../shell/ErrorNotice";
import { Section } from "../shell/Section";
import { LongText } from "../shell/LongText";
import { PlatformHeading } from "./PlatformHeading";
import { ago, fullTime, PLATFORM_ROLE, PLATFORM_ROLE_HINT } from "./words";

const ROLES: readonly PlatformRole[] = ["platform_owner", "operations", "support", "billing", "viewer"];

export function OperatorsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const list = useQuery({ queryKey: key("platform", "operators"), queryFn: ({ signal }) => api<PlatformOperatorList>("/v1/platform/operators", { signal }) });
  return (
    <>
      <PlatformHeading
        title={t("Operators")}
        description={t("The provider's staff who work in this console. Each has one role and two-step verification; customers see their names and roles.")}
      />
      <div className="flex flex-col gap-8">
        {list.isPending ? (
          <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : list.isError && !list.data ? (
          <LoadError title={t("The operators could not be loaded")} error={list.error} retry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <Empty variant="outline">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <UserCog aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("No operators yet")}</EmptyTitle>
              <EmptyDescription>{t("The first provider administrator is invited with the installation's platform token.")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <OperatorTable rows={list.data.items} />
        )}
        {/* With the list, not before it: it would be pushed down as the list arrives. */}
        {list.isPending ? null : (
          <Section title={t("Roles")} description={t("What each role may do. The server checks every call against the role.")}>
            {/* On a wide screen side by side, each role over what it may do. */}
            <dl className="divide-y rounded-lg border bg-card text-sm text-card-foreground wide-page:grid wide-page:grid-cols-5 wide-page:divide-x wide-page:divide-y-0">
              {ROLES.map((r) => (
                <div key={r} className="grid content-start gap-1 p-4 sm:grid-cols-3 sm:gap-4 sm:px-4.5 wide-page:grid-cols-1 wide-page:gap-1">
                  <dt className="font-medium text-heading">{t(PLATFORM_ROLE[r])}</dt>
                  <dd className="text-muted-foreground sm:col-span-2 wide-page:col-span-1">{t(PLATFORM_ROLE_HINT[r])}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
      </div>
    </>
  );
}

function OperatorTable({ rows }: { rows: readonly PlatformOperator[] }) {
  const { t, lang } = useI18n();
  const columns: Column<PlatformOperator>[] = [
    {
      head: t("Operator"),
      cell: (o) => (
        <div className="flex min-w-0 flex-col">
          <span className={`font-medium ${o.name ? "break-words" : "wrap-anywhere"}`}>{o.name ?? <LongText>{o.email}</LongText>}</span>
          {o.name ? (
            <span className="text-sm wrap-anywhere text-muted-foreground">
              <LongText>{o.email}</LongText>
            </span>
          ) : null}
        </div>
      ),
    },
    { head: t("Role"), glance: true, cell: (o) => t(PLATFORM_ROLE[o.role]) },
    {
      head: t("Two-step verification"),
      stack: true,
      // Two kinds by name are longer than half a row: under it, a line of their own.
      line: true,
      glance: (o) =>
        o.secondFactors.length ? null : (
          <>
            {t("Two-step verification")}:{" "}
            <Badge variant="attention">
              <BadgeDot />
              {t("Not set up")}
            </Badge>
          </>
        ),
      cell: (o) =>
        o.secondFactors.length ? (
          <Badge wrap variant="success">
            <BadgeDot />
            {o.secondFactors.map((f) => (f === "passkey" ? t("Passkey") : t("Authenticator app"))).join(", ")}
          </Badge>
        ) : (
          <Badge wrap variant="attention">
            <BadgeDot />
            {t("Not set up")}
          </Badge>
        ),
    },
    {
      head: t("Signs in with"),
      stack: true,
      cell: (o) => [o.password ? t("Password") : null, o.sso ? t("Single sign-on") : null].filter(Boolean).join(", ") || "—",
    },
    {
      head: t("Last sign-in"),
      stack: true,
      glance: (o) => (o.disabled ? <Badge variant="neutral">{t("Disabled")}</Badge> : o.lastLoginAt ? null : <Badge variant="warning">{t("Invitation pending")}</Badge>),
      cell: (o) =>
        o.disabled ? (
          <Badge wrap variant="neutral">{t("Disabled")}</Badge>
        ) : o.lastLoginAt ? (
          <span title={fullTime(lang, o.lastLoginAt)}>{ago(lang, o.lastLoginAt)}</span>
        ) : (
          <Badge wrap variant="warning">{t("Invitation pending")}</Badge>
        ),
    },
  ];
  return <DataTable label={t("Operators")} rows={rows} rowKey={(o) => o.id} columns={columns} titles />;
}

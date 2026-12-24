/**
 * Console sign-in rules, read only: a customer's (GET /v1/platform/tenants/{id}/sign-in-policy) and the floor the
 * installation sets under every customer (GET /v1/platform/sign-in-policy/floor). A server without them answers
 * 404: the part says so and the rest of the page stands.
 */
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@m-ai-a/ui/components/badge";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { ApiError, api } from "../session/api";
import { useQueryKey } from "../session/session";
import { LoadError } from "../shell/ErrorNotice";
import { FactList, FactListLoading, type Fact } from "../shell/FactList";
import { counted } from "./words";

/** The rules of a sign-in policy (packages/protocol signInPolicy.ts, 1.0.55). */
export interface SignInRules {
  secondFactor: "admins" | "everyone";
  graceDays: number;
  adminGraceDays: number;
  sessionHours: number;
  idleMinutes: number;
}
export interface SignInPolicyView {
  policy: SignInRules & { preset: "standard" | "strict" | "custom" | "platform" };
  chosen: boolean;
  floor: SignInRules;
  withoutSecondFactor: number;
}
export interface SignInFloorView {
  floor: SignInRules;
  presets: { standard: SignInRules; strict: SignInRules };
}

const PRESET: Record<SignInPolicyView["policy"]["preset"], string> = {
  standard: msg("Standard"),
  strict: msg("Strict"),
  custom: msg("Custom"),
  platform: msg("Fixed for the provider's staff"),
};

/** The names of a rule's facts, in their order. */
const RULES = [msg("Two-step verification"), msg("Time to set it up"), msg("Longest session"), msg("Signed out after no use")] as const;

function useRules(): (r: SignInRules) => Fact[] {
  const i18n = useI18n();
  const { t } = i18n;
  return (r) => [
    { name: t(RULES[0]), value: r.secondFactor === "everyone" ? t("Everyone") : t("Owners and admins") },
    {
      name: t(RULES[1]),
      value:
        r.adminGraceDays === 0
          ? t("Owners and admins at once; others {0}", counted(i18n, r.graceDays, msg("{0} day"), msg("{0} days")))
          : t("Owners and admins {0}; others {1}", counted(i18n, r.adminGraceDays, msg("{0} day"), msg("{0} days")), counted(i18n, r.graceDays, msg("{0} day"), msg("{0} days"))),
    },
    { name: t(RULES[2]), value: counted(i18n, r.sessionHours, msg("{0} hour"), msg("{0} hours")) },
    { name: t(RULES[3]), value: r.idleMinutes ? counted(i18n, r.idleMinutes, msg("{0} minute"), msg("{0} minutes")) : t("Never") },
  ];
}

function Unavailable() {
  const { t } = useI18n();
  return <p className="text-sm text-muted-foreground">{t("This server does not have sign-in rules per customer yet.")}</p>;
}

export function SignInPolicyFacts({ tenantId }: { tenantId: string }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const rules = useRules();
  const q = useQuery({
    queryKey: key("platform", "sign-in-policy", tenantId),
    queryFn: ({ signal }) => api<SignInPolicyView>(`/v1/platform/tenants/${encodeURIComponent(tenantId)}/sign-in-policy`, { signal }),
    retry: false,
  });
  if (q.isPending) return <FactListLoading label={t("Console sign-in")} names={[t("Rule"), ...RULES.map((x) => t(x)), t("People still without two-step verification")]} />;
  if (q.isError && !q.data) return q.error instanceof ApiError && q.error.status === 404 ? <Unavailable /> : <LoadError title={t("The sign-in rules could not be loaded")} error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  return (
    <FactList
      label={t("Console sign-in")}
      facts={[
        {
          name: t("Rule"),
          value: v.chosen ? t(PRESET[v.policy.preset]) : t("Standard (never chosen by an owner)"),
        },
        ...rules(v.policy),
        {
          name: t("People still without two-step verification"),
          value: v.withoutSecondFactor ? <Badge variant="warning">{v.withoutSecondFactor}</Badge> : t("None"),
        },
      ]}
    />
  );
}

export function SignInFloorFacts() {
  const { t } = useI18n();
  const key = useQueryKey();
  const rules = useRules();
  const q = useQuery({
    queryKey: key("platform", "sign-in-floor"),
    queryFn: ({ signal }) => api<SignInFloorView>("/v1/platform/sign-in-policy/floor", { signal }),
    retry: false,
  });
  if (q.isPending) return <FactListLoading label={t("Floor for every customer")} names={RULES.map((x) => t(x))} />;
  if (q.isError && !q.data) return q.error instanceof ApiError && q.error.status === 404 ? <Unavailable /> : <LoadError title={t("The sign-in rules could not be loaded")} error={q.error} retry={() => void q.refetch()} />;
  return <FactList label={t("Floor for every customer")} facts={rules(q.data.floor)} />;
}

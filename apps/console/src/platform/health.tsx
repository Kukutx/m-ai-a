/**
 * A customer as the platform API answers it, and what its health figures mean for an operator: the problems to look
 * at (each with the tab of the customer page that shows it), today's budget as a bar, and the status badge.
 */
import type { CSSProperties } from "react";
import type { Tenant, TenantHealth } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { msg, useI18n, type I18n } from "@m-ai-a/ui/i18n";
import type { CustomerTab } from "./search";

/** The suspension's reason (lifecycle, 1.0.55); absent from servers before it. */
export interface SuspensionReason {
  category: string;
  text: string;
}

/** A customer: the tenant, its health when asked for, and the lifecycle fields where the server has them. */
export type Customer = Tenant & {
  health?: TenantHealth;
  suspensionReason?: SuspensionReason | null;
  deletion?: { scheduledFor: string; requestedAt: string; requestedBy: string; reason: string } | null;
  dailyTokenCeiling?: number | null;
};

export const SUSPENSION_REASON: Record<string, string> = {
  non_payment: msg("Payment missing"),
  contract_ended: msg("Contract ended"),
  customer_request: msg("Asked by the customer"),
  security: msg("Security"),
  abuse: msg("Misuse"),
  other: msg("Other reason"),
};

export interface Signal {
  /** `attention`: someone should act; `warning`: worth a look. */
  tone: "attention" | "warning";
  text: string;
  tab: CustomerTab;
}

/** What an operator should look at, most pressing first; none when all is in order. */
export function signals({ t, plural }: Pick<I18n, "t" | "plural">, h: TenantHealth): Signal[] {
  const out: Signal[] = [];
  if (h.people.ownersWithoutSecondFactor > 0)
    out.push({ tone: "attention", tab: "people", text: plural(h.people.ownersWithoutSecondFactor, "{0} owner without two-step verification", "{0} owners without two-step verification") });
  if (h.people.owners === 0) out.push({ tone: "attention", tab: "people", text: t("No owner") });
  if (h.sites.notReady) out.push({ tone: "attention", tab: "sites", text: plural(h.sites.notReady, "{0} site not ready", "{0} sites not ready") });
  if (h.sites.notReady === null) out.push({ tone: "warning", tab: "sites", text: t("Readiness unknown") });
  if (h.sitesOverBudget > 0) out.push({ tone: "attention", tab: "usage", text: plural(h.sitesOverBudget, "{0} site over its daily budget", "{0} sites over their daily budget") });
  if (h.failingSources.count > 0) out.push({ tone: "attention", tab: "overview", text: plural(h.failingSources.count, "{0} source failing", "{0} sources failing") });
  if (h.handoffsWaiting > 0) out.push({ tone: "warning", tab: "overview", text: plural(h.handoffsWaiting, "{0} visitor waiting for a person", "{0} visitors waiting for a person") });
  return out;
}

/** Active or suspended, as a badge; a suspension's reason beside it when the server gives one. */
export function StatusBadge({ customer }: { customer: Customer }) {
  const { t } = useI18n();
  if (customer.deletion)
    return (
      <Badge variant="attention">
        <BadgeDot />
        {t("Deletion scheduled")}
      </Badge>
    );
  if (customer.status === "suspended")
    return (
      <Badge variant="neutral">
        <BadgeDot />
        {customer.suspensionReason ? `${t("Suspended")}: ${t(SUSPENSION_REASON[customer.suspensionReason.category] ?? SUSPENSION_REASON.other!)}` : t("Suspended")}
      </Badge>
    );
  return (
    <Badge variant="success">
      <BadgeDot />
      {t("Active")}
    </Badge>
  );
}

/** A share of a budget as a short bar (decoration: the figure beside it says it). */
export function ShareBar({ share }: { share: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(share * 100)));
  const tone = share >= 1 ? "bg-destructive" : share >= 0.8 ? "bg-warning" : "bg-primary";
  return (
    <span aria-hidden="true" className="block h-1.5 w-full min-w-12 overflow-hidden rounded-full bg-track">
      <span className={`block h-full w-(--bar) rounded-full ${tone}`} style={{ "--bar": `${pct}%` } as CSSProperties} />
    </span>
  );
}

/**
 * A customer as the platform API answers it, and what its health figures mean for an operator: the problems to look
 * at (each with the tab of the customer page that shows it), today's budget as a bar, and the status badge.
 */
import type { CSSProperties } from "react";
import type { PlatformTenant, SuspensionCategory, TenantHealth } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { msg, useI18n, type I18n } from "@m-ai-a/ui/i18n";
import type { CustomerTab } from "./search";
import { day } from "./words";

/** A customer: the tenant with its lifecycle, and its health when asked for. */
export type Customer = PlatformTenant;

export const SUSPENSION_REASON: Record<SuspensionCategory, string> = {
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
  if (h.ownerInvitation === "expired") out.push({ tone: "attention", tab: "overview", text: t("First owner's invitation expired") });
  if (h.ownerInvitation === "not_sent") out.push({ tone: "attention", tab: "overview", text: t("First owner's invitation not sent") });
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

/** What a customer that is not working says in place of «All in order»; null while it is active. */
export function stopped({ t, lang }: Pick<I18n, "t" | "lang">, c: Pick<Customer, "status" | "deletion">): string | null {
  if (c.deletion) return t("Deletion on {0}", day(lang, c.deletion.scheduledFor));
  return c.status === "suspended" ? t("Suspended: its sites do not answer") : null;
}

/** One under the other, from the left. */
const STACKED = "flex flex-col items-start gap-1";

/**
 * Active, being activated, suspended or about to be deleted, as a badge; a suspension's reason in it when the server gives one. `stacked`,
 * in a table's column: the badge says one word, and the reason or the deletion's day stands under it.
 */
export function StatusBadge({ customer, stacked = false }: { customer: Customer; stacked?: boolean }) {
  const { t, lang } = useI18n();
  if (customer.deletion)
    return stacked ? (
      <span className={STACKED}>
        <Badge variant="attention">
          <BadgeDot />
          {t("Deletion")}
        </Badge>
        <span className="text-sm text-muted-foreground">{day(lang, customer.deletion.scheduledFor)}</span>
      </span>
    ) : (
      <Badge wrap variant="attention">
        <BadgeDot />
        {t("Deletion scheduled")}
      </Badge>
    );
  if (customer.status === "suspended") {
    const reason = customer.suspensionReason ? t(SUSPENSION_REASON[customer.suspensionReason.category]) : null;
    return (
      <span className={stacked ? STACKED : "contents"}>
        <Badge wrap={!stacked} variant="neutral">
          <BadgeDot />
          {reason && !stacked ? `${t("Suspended")}: ${reason}` : t("Suspended")}
        </Badge>
        {reason && stacked ? <span className="text-sm text-muted-foreground">{reason}</span> : null}
      </span>
    );
  }
  // Its first owner, invited, has not come in yet (the list says it with the health only): not «active» for whoever reads.
  if (customer.ownerInvitation ?? customer.health?.ownerInvitation)
    return (
      <Badge variant="warning">
        <BadgeDot />
        {t("Being activated")}
      </Badge>
    );
  return (
    <Badge variant="success">
      <BadgeDot />
      {t("Active")}
    </Badge>
  );
}

/** A share of a budget as a short bar and, right after it, its figure: every bar as long as the others, whatever its figure. */
export function BudgetShare({ share, figure, title }: { share: number; figure: string; title?: string }) {
  return (
    <span className="flex items-center gap-2 text-sm text-muted-foreground">
      <span className="w-14 shrink-0">
        <ShareBar share={share} />
      </span>
      <span className="tabular-nums" title={title}>
        {figure}
      </span>
    </span>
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

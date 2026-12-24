/**
 * Inside a support session (an operator of the provider in a customer's console): a line across the top that says
 * whose console this is, who is acting, until when, that every page and change is in the customer's audit log, and a
 * way out (POST /v1/admin/logout ends the support session only; the tab closes when it can).
 */
import { useQuery } from "@tanstack/react-query";
import type { SupportSessionInfo } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { useI18n } from "@m-ai-a/ui/i18n";
import { LogOut, ShieldCheck } from "lucide-react";
import { api } from "../session/api";
import { useQueryKey, useSession } from "../session/session";

export function SupportBanner() {
  const { t, lang } = useI18n();
  const { signOut } = useSession();
  const key = useQueryKey();
  const info = useQuery({
    queryKey: key("support-session"),
    queryFn: ({ signal }) => api<SupportSessionInfo>("/v1/admin/me/support-session", { signal }),
    staleTime: 60_000,
  });
  const until = info.data ? new Date(info.data.expiresAt).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }) : null;
  const leave = async () => {
    await signOut();
    window.close();
  };
  return (
    <div role="region" aria-label={t("Support access")} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-warning-soft px-4 py-2.5 text-sm sm:px-6 md:px-8">
      <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 grow basis-64">
        <span className="font-semibold">
          {info.data?.tenantName ? t("Support access to {0}", info.data.tenantName) : t("Support access")}
        </span>
        {info.data ? (
          <>
            {" · "}
            {t("You act as {0} for {1}, until {2}. Every page you open and every change is in the customer's audit log.", info.data.operator.name, info.data.provider ?? t("the provider"), until ?? "")}
          </>
        ) : null}
      </p>
      <Button size="sm" variant="outline" onClick={() => void leave()}>
        <LogOut aria-hidden="true" />
        {t("Leave")}
      </Button>
    </div>
  );
}

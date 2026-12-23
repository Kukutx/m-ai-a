/**
 * Inside a support session (an operator of the provider in a customer's console): a line across the top that says
 * whose console this is, who is acting, until when, that every page and change is in the customer's audit log, and a
 * way out (POST /v1/admin/logout ends the support session only; the tab closes when it can). On a phone, where that took
 * a fifth of the screen on every page, one row: the customer's name, the time where there is room, and the way out; the
 * whole sentence over the page when the row is pressed, and to a screen reader always.
 */
import { useQuery } from "@tanstack/react-query";
import type { SupportSessionInfo } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { IconButton } from "@m-ai-a/ui/components/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@m-ai-a/ui/components/popover";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ChevronDown, LogOut, ShieldCheck } from "lucide-react";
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
  const words = (
    <>
      <span className="font-semibold">
        {info.data?.tenantName ? t("Support access to {0}", info.data.tenantName) : t("Support access")}
      </span>
      {info.data ? (
        <>
          {" · "}
          {t("You act as {0} for {1}, until {2}. Every page you open and every change is in the customer's audit log.", info.data.operator.name, info.data.provider ?? t("the provider"), until ?? "")}
        </>
      ) : null}
    </>
  );
  return (
    <div role="region" aria-label={t("Support access")} className="flex items-center gap-x-4 border-b bg-warning-soft px-3 text-sm sm:px-6 md:px-8 md:py-2.5">
      <ShieldCheck aria-hidden="true" className="hidden size-4 shrink-0 text-warning md:block" />
      <p className="max-md:sr-only md:min-w-0 md:grow">{words}</p>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" className="-ms-3 min-w-0 flex-1 justify-start md:hidden">
            <ShieldCheck aria-hidden="true" className="text-warning" />
            {/* One line: what does not fit beside the name goes to a second one, out of sight. */}
            <span className="flex h-[1lh] min-w-0 flex-wrap gap-x-2 overflow-hidden text-start">
              <span dir="auto" className="max-w-full truncate">
                {info.data?.tenantName ?? t("Support access")}
              </span>
              {until ? <span className="font-normal">{t("ends at {0}", until)}</span> : null}
            </span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={t("Support access")} className="w-80">
          <p>{words}</p>
        </PopoverContent>
      </Popover>
      <Button size="sm" variant="outline" className="max-md:hidden" onClick={() => void leave()}>
        <LogOut aria-hidden="true" />
        {t("Leave")}
      </Button>
      <IconButton name={t("Leave")} className="-me-1.5 pointer-coarse:min-h-(--target-touch) pointer-coarse:min-w-(--target-touch) md:hidden" onClick={() => void leave()}>
        <LogOut aria-hidden="true" />
      </IconButton>
    </div>
  );
}

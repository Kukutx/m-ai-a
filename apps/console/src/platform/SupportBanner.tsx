/**
 * Inside a support session (an operator of the provider in a customer's console): a line across the top that says
 * whose console this is, who is acting, until when, that every page and change is in the customer's audit log, and a
 * way out (POST /v1/admin/logout ends the support session only; the tab closes when it can). On a phone, where that took
 * a fifth of the screen on every page: the customer's name, under it that this is support and until when, and the way out;
 * the whole sentence over the page when they are pressed, and to a screen reader always.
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
import { DOT } from "../shell/AccountCard";

export function SupportBanner() {
  const { t, lang } = useI18n();
  const { signOut } = useSession();
  const key = useQueryKey();
  const info = useQuery({
    queryKey: key("support-session"),
    queryFn: ({ signal }) => api<SupportSessionInfo>("/v1/admin/me/support-session", { signal }),
    staleTime: 60_000,
    // More time is asked for in the provider's tab: the operator who comes back to this one reads the new end.
    refetchOnWindowFocus: true,
  });
  const until = info.data ? new Date(info.data.expiresAt).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }) : null;
  const leave = async () => {
    await signOut();
    window.close();
  };
  const whose = <span className="font-semibold">{info.data?.tenantName ? t("Support access to {0}", info.data.tenantName) : t("Support access")}</span>;
  const who = info.data
    ? t("You act as {0} for {1}, until {2}. Every page you open and every change is in the customer's audit log.", info.data.operator.name, info.data.provider ?? t("the provider"), until ?? "")
    : null;
  return (
    <div role="region" aria-label={t("Support access")} className="flex items-center gap-x-1 border-b bg-warning-soft px-3 text-sm sm:px-6 md:gap-x-4 md:px-8 md:py-2.5">
      <ShieldCheck aria-hidden="true" className="hidden size-4 shrink-0 text-warning md:block" />
      <p className="max-md:sr-only md:min-w-0 md:grow">
        {whose}
        {who ? `${DOT}${who}` : null}
      </p>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" className="-ms-3 h-auto min-w-0 flex-1 justify-start md:hidden">
            {/* A long name is cut, and one written from the right starts where the line under it does; the line under it never: it wraps. It has its room before the time is known. */}
            <span className="flex min-w-0 flex-col text-start leading-tight">
              <span dir="auto" className="max-w-full self-start truncate">
                {info.data?.tenantName ?? t("Support access")}
              </span>
              <span data-slot="support-until" className="overflow-hidden text-xs leading-tight font-normal whitespace-normal">
                {/* Each has the room of a «·» before it, which is out of sight at the start of a line. The time goes with the word before it. */}
                <span className="-ms-2.5 flex flex-wrap *:relative *:ps-2.5">
                  <span>{until ? t("Support") : "\u00a0"} </span>
                  {until ? <span className="before:absolute before:start-1 before:content-['·']">{t("ends at {0}", until).replace(/ (?=\d)/, "\u00a0")}</span> : null}
                </span>
              </span>
            </span>
            <ChevronDown aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label={t("Support access")} className="w-80">
          <div className="grid gap-1">
            <p>{whose}</p>
            {who ? <p>{who}</p> : null}
          </div>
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

/**
 * How the provider looks after a customer (PUT /v1/platform/tenants/{id}/management): «Managed by us», where the
 * customer entrusted its management to the provider and an operator may enter its console, or «Status only», where
 * the provider sees its state and health only. Entering opens the customer's console in a new tab, in a support
 * session (POST /v1/platform/tenants/{id}/enter): the page gets the session's name, not a token, and gives it to that
 * tab in a message between the two pages of this console, never in the address (handOver below).
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { SupportSessionStarted, TenantManagement } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@m-ai-a/ui/components/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Textarea } from "@m-ai-a/ui/components/textarea";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { Eye, LogIn, Pencil, ShieldCheck } from "lucide-react";
import { api, ApiError } from "../session/api";
import { useQueryKey } from "../session/session";
import { ErrorNotice } from "../shell/ErrorNotice";
import type { Customer } from "./health";
import { usePlatformCan } from "./platformSession";

export const MANAGEMENT: Record<TenantManagement, string> = {
  managed: msg("Managed by us"),
  status_only: msg("Status only"),
};

/** What each mode means, in one line. */
export const MANAGEMENT_HINT: Record<TenantManagement, string> = {
  managed: msg("The customer entrusted its management to us: our operators may enter its console and act for it. Every entry and change is in its audit log."),
  status_only: msg("The customer manages itself: we see its state and health only, and never enter its console."),
};

/** The order customers are grouped in: those we manage first. */
export const MANAGEMENT_ORDER: readonly TenantManagement[] = ["managed", "status_only"];

/** The board's columns: one per management in MANAGEMENT_ORDER (only `only`'s when given), each its customers in order. */
export function boardColumns<T extends { management: TenantManagement }>(rows: readonly T[], only?: TenantManagement): { management: TenantManagement; items: T[] }[] {
  return MANAGEMENT_ORDER.filter((m) => !only || m === only).map((management) => ({ management, items: rows.filter((c) => c.management === management) }));
}

/** The header the platform API reads a current code of the operator's authenticator app from. */
export const CODE_HEADER = "x-m-ai-a-code";

/** The page that receives a support session's name (router: /assistenza). */
export const SUPPORT_ENTRY_PATH = "/console/assistenza";
/** The messages between the operator's page and the support tab. */
export const SUPPORT_READY = "m-ai-a:support-ready";
export const SUPPORT_SESSION = "m-ai-a:support-session";

/** A management mode as a badge: managed in the primary's tone, status only neutral. */
export function ManagementBadge({ value }: { value: TenantManagement }) {
  const { t } = useI18n();
  return value === "managed" ? (
    <Badge variant="success">
      <ShieldCheck aria-hidden="true" />
      {t(MANAGEMENT.managed)}
    </Badge>
  ) : (
    <Badge variant="neutral">
      <Eye aria-hidden="true" />
      {t(MANAGEMENT.status_only)}
    </Badge>
  );
}

/** A six-digit code of the authenticator app: digits only, as typed or pasted. */
const codeOf = (s: string) => s.replace(/\D/g, "").slice(0, 6);

export function CodeInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  return (
    <Field>
      <Label htmlFor={id}>{t("Code from your authenticator app")}</Label>
      <Input
        id={id}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        required
        className="w-40"
        value={value}
        onChange={(e) => onChange(codeOf(e.target.value))}
        aria-describedby={`${id}-hint`}
      />
      <FieldDescription id={`${id}-hint`}>{t("Six digits. It confirms that you are the one acting.")}</FieldDescription>
    </Field>
  );
}

/** The customer's management on its overview: the mode, what it means, and what the operator may do with it. */
export function ManagementCard({ customer }: { customer: Customer }) {
  const { t } = useI18n();
  const can = usePlatformCan();
  const [dialog, setDialog] = React.useState<"mode" | "enter" | null>(null);
  const managed = customer.management === "managed";
  const mayEnter = managed && can("platform:support") && customer.status === "active";
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{t("Management")}</CardDescription>
        <CardTitle>
          <span className="flex items-center gap-2">
            {managed ? <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-success" /> : <Eye aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />}
            {t(MANAGEMENT[customer.management])}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3">
          <p className="max-w-prose text-muted-foreground">{t(MANAGEMENT_HINT[customer.management])}</p>
          {managed && customer.status !== "active" ? <p className="text-sm text-muted-foreground">{t("Its console cannot be entered while the customer is suspended.")}</p> : null}
          <div className="flex flex-wrap gap-2">
            {mayEnter ? (
              <Button onClick={() => setDialog("enter")}>
                <LogIn aria-hidden="true" />
                {t("Enter its console")}
              </Button>
            ) : null}
            {can("platform:tenants.write") ? (
              <Button variant="outline" onClick={() => setDialog("mode")}>
                <Pencil aria-hidden="true" />
                {t("Change management")}
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
      {dialog === "mode" ? <ManagementDialog customer={customer} onClose={() => setDialog(null)} /> : null}
      {dialog === "enter" ? <EnterDialog customer={customer} onClose={() => setDialog(null)} /> : null}
    </Card>
  );
}

/** Choose how we look after the customer. Opening its console to our operators is confirmed with a code. */
export function ManagementDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [value, setValue] = React.useState<TenantManagement>(customer.management);
  const [code, setCode] = React.useState("");
  const opening = value === "managed" && customer.management !== "managed";
  const save = useMutation({
    mutationFn: () =>
      api<Customer>(`/v1/platform/tenants/${encodeURIComponent(customer.id)}/management`, {
        method: "PUT",
        body: { management: value },
        ...(opening ? { headers: { [CODE_HEADER]: code } } : {}),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(key("platform", "customer", customer.id), (old: Customer | undefined) => (old ? { ...old, management: saved.management } : old));
      void queryClient.invalidateQueries({ queryKey: key("platform") });
      onClose();
    },
  });
  const ready = value !== customer.management && (!opening || code.length === 6);
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Management of {0}", customer.name)}</DialogTitle>
          <DialogDescription>{t("Set it as agreed with the customer. The change is written in its audit log and in the platform log.")}</DialogDescription>
        </DialogHeader>
        <form
          id="management-form"
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !save.isPending) save.mutate();
          }}
        >
          <RadioGroup value={value} onValueChange={(v) => setValue(v as TenantManagement)} aria-label={t("Management")}>
            {(["managed", "status_only"] as const).map((v) => (
              <div key={v} className="flex items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary">
                <RadioGroupItem id={`management-${v}`} value={v} className="mt-0.5" aria-describedby={`management-${v}-hint`} />
                <div className="flex min-w-0 flex-col gap-1">
                  <Label variant="strong" htmlFor={`management-${v}`}>
                    {t(MANAGEMENT[v])}
                  </Label>
                  <p id={`management-${v}-hint`} className="text-sm text-muted-foreground">
                    {t(MANAGEMENT_HINT[v])}
                  </p>
                </div>
              </div>
            ))}
          </RadioGroup>
          {value === "status_only" && customer.management === "managed" ? (
            <p className="text-sm text-muted-foreground">{t("Our access to its console ends at once, open sessions included.")}</p>
          ) : null}
          {opening ? <CodeInput id="management-code" value={code} onChange={setCode} /> : null}
          {save.error ? <ErrorNotice error={save.error} /> : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form="management-form" disabled={!ready || save.isPending}>
            {save.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Why the server refused to let us in, in the operator's words (the reason of a 403 or 409 from /enter). */
const ENTER_REFUSALS: Record<string, string> = {
  management_paused: msg("The customer's owners stopped our entries when they revoked one: only an owner can allow them again, in its Settings."),
  support_off: msg("The customer has turned support access off: nobody of ours can enter its console."),
  tenant_suspended: msg("The customer is suspended: its console cannot be entered."),
  not_managed: msg("We no longer manage this customer: reload the page."),
};

/** The operator's words for a refusal to enter, or null for any other error (shown as usual). */
export const enterRefusal = (error: unknown): string | null =>
  error instanceof ApiError && error.reason !== undefined ? (ENTER_REFUSALS[error.reason] ?? null) : null;

/** The page that listens for the support tab (the window itself; a stand-in in the tests). */
export type HandOverHost = Pick<Window, "addEventListener" | "removeEventListener"> & { location: { origin: string } };

/** A hand-over waiting for the support session's name: started when the tab opens, before the call that makes it. */
export interface HandOver {
  /** The session's name, once the server answered: it goes to the tab as soon as the tab is ready (at once, if it already said so). */
  give: (started: Pick<SupportSessionStarted, "session">) => void;
  /** Nothing to hand over (the call failed, the tab was closed): stop listening. */
  cancel: () => void;
}

/**
 * Tells the tab opened for it which support session it is on. The name is not a credential (the browser's cookie proves
 * whose it is), and still it goes neither through the address nor to any other page. It listens from the moment the tab
 * opens, so a tab that says it is ready before the server answers is not missed; the name goes once both are there, then
 * is forgotten. Only that tab, on this console's own origin, gets it; nothing is kept after two minutes.
 */
export function handOver(tab: Pick<Window, "postMessage">, host: HandOverHost = window): HandOver {
  const origin = host.location.origin;
  let ready = false;
  let session: string | null = null;
  let over = false;
  const done = () => {
    over = true;
    host.removeEventListener("message", onMessage);
    clearTimeout(timer);
    session = null;
  };
  const send = () => {
    if (over || !ready || session === null) return;
    tab.postMessage({ type: SUPPORT_SESSION, session }, origin);
    done();
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== tab || e.origin !== origin || (e.data as { type?: unknown } | null)?.type !== SUPPORT_READY) return;
    ready = true;
    send();
  };
  const timer = setTimeout(done, 120_000);
  host.addEventListener("message", onMessage);
  return {
    give: (started) => {
      session = started.session;
      send();
    },
    cancel: done,
  };
}

/** A problem shown under the form is scrolled into the dialog's view: on a short screen it would sit below the fold. */
const showProblem = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** Enter a managed customer's console: what for, how far, and the operator's code; it opens in a new tab. */
export function EnterDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const { t } = useI18n();
  const [scope, setScope] = React.useState<"write" | "configuration">("write");
  const [reason, setReason] = React.useState(() => t("Management on behalf of the customer"));
  const [code, setCode] = React.useState("");
  const [blocked, setBlocked] = React.useState(false);
  const tab = React.useRef<Window | null>(null);
  const waiting = React.useRef<HandOver | null>(null);
  const enter = useMutation({
    mutationFn: () =>
      api<SupportSessionStarted>(`/v1/platform/tenants/${encodeURIComponent(customer.id)}/enter`, {
        method: "POST",
        body: { scope, reason: reason.trim() },
        headers: { [CODE_HEADER]: code },
      }),
    onSuccess: (started) => {
      const opened = tab.current;
      tab.current = null;
      if (opened && !opened.closed) {
        waiting.current?.give(started);
        waiting.current = null;
        onClose();
        return;
      }
      // The tab was closed before the answer: the session it was for ends at once.
      waiting.current?.cancel();
      waiting.current = null;
      void api("/v1/admin/logout", { method: "POST", session: started.session }).catch(() => undefined);
    },
    onError: () => {
      waiting.current?.cancel();
      waiting.current = null;
      tab.current?.close();
      tab.current = null;
    },
  });
  const ready = code.length === 6 && reason.trim().length >= 10;
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Enter the console of {0}", customer.name)}</DialogTitle>
          <DialogDescription>
            {t("It opens in a new tab, as our operator. The customer sees every page you open and every change in its audit log, and its owners are told by e-mail.")}
          </DialogDescription>
        </DialogHeader>
        <form
          id="enter-form"
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready || enter.isPending) return;
            // The tab opens now, on the click: a browser blocks one opened after the answer arrives. Blocked, nothing is
            // asked of the server: no session, no log entry, no e-mail to the customer's owners.
            const opened = window.open(SUPPORT_ENTRY_PATH, "_blank");
            setBlocked(!opened);
            if (!opened) return;
            tab.current = opened;
            // Listening before the call: the tab may say it is ready before the server answers.
            waiting.current?.cancel();
            waiting.current = handOver(opened);
            enter.mutate();
          }}
        >
          <RadioGroup value={scope} onValueChange={(v) => setScope(v as "write" | "configuration")} aria-label={t("What you may do")}>
            {(
              [
                ["write", msg("Configuration, with changes"), msg("Assistants, knowledge, playbooks and quality tests. Never widgets, people, keys or settings.")],
                ["configuration", msg("Configuration, read only"), msg("You look, you change nothing.")],
              ] as const
            ).map(([v, label, hint]) => (
              <div key={v} className="flex items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary">
                <RadioGroupItem id={`enter-${v}`} value={v} className="mt-0.5" aria-describedby={`enter-${v}-hint`} />
                <div className="flex min-w-0 flex-col gap-1">
                  <Label variant="strong" htmlFor={`enter-${v}`}>
                    {t(label)}
                  </Label>
                  <p id={`enter-${v}-hint`} className="text-sm text-muted-foreground">
                    {t(hint)}
                  </p>
                </div>
              </div>
            ))}
          </RadioGroup>
          <Field>
            <Label htmlFor="enter-reason">{t("Why")}</Label>
            <Textarea id="enter-reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="enter-reason-hint" />
            <FieldDescription id="enter-reason-hint">{t("The customer reads it in its log. At least 10 characters.")}</FieldDescription>
          </Field>
          <CodeInput id="enter-code" value={code} onChange={setCode} />
          {blocked ? (
            <p ref={showProblem} role="alert" className="text-sm text-attention">
              {t("The browser blocked the new tab: allow pop-ups for this site, then try again.")}
            </p>
          ) : null}
          {enter.error ? (
            enterRefusal(enter.error) ? (
              <p ref={showProblem} role="alert" className="text-sm text-attention">
                {t(enterRefusal(enter.error)!)}
              </p>
            ) : (
              <div ref={showProblem}>
                <ErrorNotice error={enter.error} />
              </div>
            )
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form="enter-form" disabled={!ready || enter.isPending}>
            {enter.isPending ? <Spinner aria-hidden="true" /> : <LogIn aria-hidden="true" />}
            {t("Enter")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

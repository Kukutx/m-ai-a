/**
 * Webhooks: events sent to a helpdesk, a CRM or other tools (views/webhooks.js). Each webhook with its endpoint, its
 * events in words (their codes for whoever builds the receiving side), a test event and its result, its recent
 * deliveries, a new signing secret when the old one cannot be read, and deleting it.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Webhook } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, Plus, Webhook as WebhookIcon } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { sentences } from "../../words";
import { DeliveriesDialog } from "./DeliveriesDialog";
import { SecretDialog } from "./SecretDialog";
import { WebhookDialog } from "./WebhookDialog";
import { eventLabel, testWords, type TestResult } from "./webhookWords";

type Open =
  | { kind: "new" }
  | { kind: "edit"; webhook: Webhook }
  | { kind: "secret"; title: string; secret: string }
  | { kind: "deliveries"; webhook: Webhook }
  | { kind: "rotate"; webhook: Webhook }
  | { kind: "delete"; webhook: Webhook }
  | null;

type Show = (next: Open, from?: HTMLElement | null) => void;

/** A test event of a row: being sent, its result, or why it could not be asked for. */
type Test = { busy: true } | { result: TestResult } | { failed: unknown };

/** The one of a row's controls that is on screen: the list draws each row twice, as a block (phones) and a table row. */
function visible(selector: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0) ?? null;
}

export function WebhooksPage() {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  const write = can("config:write");
  const webhooks = useQuery({ queryKey: key("webhooks"), queryFn: ({ signal }) => api<Webhook[]>("/v1/admin/webhooks", { signal }) });
  const [open, setOpen] = React.useState<Open>(null);
  /** The dialog open now: one that replaces another (the signing secret after a save) keeps the focus. */
  const shown = React.useRef<Open>(null);
  shown.current = open;
  const [tests, setTests] = React.useState<Record<string, Test>>({});
  /** The control a dialog was opened from, which gets focus back when it closes (a menu entry is gone by then). */
  const opener = React.useRef<HTMLElement | null>(null);
  const show: Show = (next, from) => {
    if (from !== undefined || !open) opener.current = from ?? (document.activeElement as HTMLElement | null);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const returnFocus = (e: Event) => {
    e.preventDefault();
    if (shown.current) return;
    const el = opener.current;
    if (el?.isConnected && el.getClientRects().length) el.focus();
    else (visible("[data-webhook-main]") ?? document.querySelector<HTMLElement>("main h1"))?.focus();
  };

  const forgetTest = (id: string) => setTests((all) => Object.fromEntries(Object.entries(all).filter(([at]) => at !== id)));
  const sendTest = async (w: Webhook) => {
    setTests((all) => ({ ...all, [w.id]: { busy: true } }));
    try {
      const result = await api<TestResult>(`/v1/admin/webhooks/${encodeURIComponent(w.id)}/test`, { method: "POST" });
      setTests((all) => ({ ...all, [w.id]: { result } }));
    } catch (failed) {
      setTests((all) => ({ ...all, [w.id]: { failed } }));
    }
  };

  const rows = webhooks.data ?? [];
  const newButton = write ? (
    <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
      <Plus aria-hidden="true" />
      {t("New webhook")}
    </Button>
  ) : null;

  return (
    <>
      <PageHeading
        title={t("Webhooks")}
        description={sentences(lang, t("Send events to your helpdesk, CRM or other tools."), t("Signed per the Standard Webhooks specification; failed deliveries are retried for about 4 hours."))}
        actions={rows.length ? newButton : null}
      />
      {webhooks.error ? (
        <LoadError title={t("The webhooks could not be loaded")} error={webhooks.error} retry={() => void webhooks.refetch()} />
      ) : !webhooks.data ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <WebhookIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No webhooks yet")}</EmptyTitle>
            <EmptyDescription>{t("A webhook sends each event you choose to an address of yours, such as a request for a person to your helpdesk.")}</EmptyDescription>
          </EmptyHeader>
          {newButton ? <EmptyContent>{newButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <WebhookList rows={rows} tests={tests} show={show} sendTest={(w) => void sendTest(w)} />
      )}

      {open?.kind === "new" || open?.kind === "edit" ? (
        <WebhookDialog
          webhook={open.kind === "edit" ? open.webhook : null}
          onClose={close}
          onCloseAutoFocus={returnFocus}
          onSaved={(w) => forgetTest(w.id)}
          // The signing secret comes next, once; closing it gives the focus back to «New webhook», or to the new row's
          // Edit when the list was empty (its «New webhook» is gone).
          onCreated={({ secret }) => show({ kind: "secret", title: t("Webhook created"), secret })}
        />
      ) : null}
      {open?.kind === "secret" ? <SecretDialog title={open.title} secret={open.secret} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "deliveries" ? <DeliveriesDialog webhook={open.webhook} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "rotate" ? (
        <Confirm
          title={t("Rotate secret")}
          text={t("Rotate the signing secret? The receiving side must check deliveries with the new one.")}
          action={t("Rotate secret")}
          run={async () => {
            const r = await api<{ webhook: Webhook; secret: string }>(`/v1/admin/webhooks/${encodeURIComponent(open.webhook.id)}/rotate-secret`, { method: "POST" });
            void queryClient.invalidateQueries({ queryKey: key("webhooks") });
            // The last test's result was about the old secret.
            forgetTest(open.webhook.id);
            show({ kind: "secret", title: t("New signing secret"), secret: r.secret });
          }}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {open?.kind === "delete" ? (
        <Confirm
          title={t("Delete webhook")}
          text={t("Delete the webhook for {0}? Nothing more is sent to that address.", open.webhook.url)}
          action={t("Delete")}
          danger
          run={async () => {
            await api(`/v1/admin/webhooks/${encodeURIComponent(open.webhook.id)}`, { method: "DELETE" });
            await queryClient.invalidateQueries({ queryKey: key("webhooks") });
            close();
          }}
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}

function WebhookList({ rows, tests, show, sendTest }: { rows: Webhook[]; tests: Record<string, Test>; show: Show; sendTest: (w: Webhook) => void }) {
  const { t } = useI18n();
  const columns: Column<Webhook>[] = [
    {
      head: t("Endpoint"),
      cell: (w) => (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="font-mono text-sm break-all" dir="ltr">
            {w.url}
          </span>
          {w.description ? (
            <span className="text-sm break-words text-muted-foreground" dir="auto">
              {w.description}
            </span>
          ) : null}
          {w.enabled ? null : <Badge variant="neutral">{t("disabled")}</Badge>}
          {w.secretUnreadable ? <p className="text-sm text-destructive">{t("Signing secret not readable: rotate it.")}</p> : null}
          <TestLine test={tests[w.id]} />
        </div>
      ),
    },
    {
      head: t("Events"),
      stack: true,
      cell: (w) => (
        <div className="flex flex-wrap gap-1">
          {w.events.map((e) => (
            <Badge key={e} variant="outline" title={e}>
              {eventLabel(t, e)}
            </Badge>
          ))}
        </div>
      ),
    },
    { head: t("Actions"), corner: true, cell: (w) => <RowActions webhook={w} busy={"busy" in (tests[w.id] ?? {})} show={show} sendTest={sendTest} /> },
  ];
  return <DataTable label={t("Webhooks")} rows={rows} rowKey={(w) => w.id} columns={columns} />;
}

/** The result of «Send test» under the address, said to screen readers; the endpoint's own answer only folded. */
function TestLine({ test }: { test: Test | undefined }) {
  const { t } = useI18n();
  return (
    <div aria-live="polite" className="text-sm empty:hidden">
      {!test ? null : "busy" in test ? (
        <span className="text-muted-foreground">{t("Sending a test event…")}</span>
      ) : "failed" in test ? (
        <ErrorNotice error={test.failed} />
      ) : test.result.ok ? (
        <Badge variant="success">{testWords(t, test.result)}</Badge>
      ) : (
        <div className="text-destructive">
          <p>{testWords(t, test.result)}</p>
          <TechnicalDetails text={test.result.error} />
        </div>
      )}
    </div>
  );
}

/**
 * One visible action, «Edit» (or «View» for those who only read), and the rest in a «More» menu, dangerous ones last:
 * send a test event, the recent deliveries, a new signing secret when the old one cannot be read, delete.
 */
function RowActions({ webhook: w, busy, show, sendTest }: { webhook: Webhook; busy: boolean; show: Show; sendTest: (w: Webhook) => void }) {
  const { t } = useI18n();
  const { can } = useSession();
  const write = can("config:write");
  const trigger = React.useRef<HTMLButtonElement>(null);
  const menu: { id: string; label: string; danger?: boolean; disabled?: boolean; run: () => void }[] = [
    ...(write ? [{ id: "test", label: t("Send test"), disabled: busy, run: () => sendTest(w) }] : []),
    { id: "deliveries", label: t("Deliveries"), run: () => show({ kind: "deliveries", webhook: w }, trigger.current) },
    // A signing secret saved with another server key (SECRET_KEY) is replaced with a new one.
    ...(write && w.secretUnreadable ? [{ id: "rotate", label: t("Rotate secret"), run: () => show({ kind: "rotate", webhook: w }, trigger.current) }] : []),
    ...(write ? [{ id: "delete", label: t("Delete"), danger: true, run: () => show({ kind: "delete", webhook: w }, trigger.current) }] : []),
  ];
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Button variant="outline" size="sm" data-webhook-main={w.id} onClick={(e) => show({ kind: "edit", webhook: w }, e.currentTarget)}>
        {write ? t("Edit") : t("View")}
        <span className="sr-only">: {w.url}</span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", w.url)}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {menu.map((m, i) => (
            <React.Fragment key={m.id}>
              {m.danger && i > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem variant={m.danger ? "destructive" : "default"} disabled={m.disabled} onSelect={m.run}>
                {m.label}
              </DropdownMenuItem>
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Asks before a step that cannot be taken back, then runs it; a refusal shows in the dialog. */
function Confirm({
  title,
  text,
  action,
  danger = false,
  run,
  onClose,
  onCloseAutoFocus,
}: {
  title: string;
  text: string;
  action: string;
  danger?: boolean;
  run: () => Promise<void>;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await run();
    } catch (err) {
      setFailed(err);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => o || busy || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        {failed ? <ErrorNotice error={failed} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" autoFocus disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="button" variant={danger ? "destructive" : "default"} disabled={busy} onClick={() => void go()}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

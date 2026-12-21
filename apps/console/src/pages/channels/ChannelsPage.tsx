/**
 * Channels: the assistant on messaging services (views/channels.js). Each channel with its state in plain words
 * (connected, needs action and which, or off), what it sent, and what to do next; a new channel, its connection and
 * its switch, a try with the simulator, deleting it (owners), and finding a person by their number to erase their data.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { Assistant, ChannelActionResult, ChannelAdapterInfo, ChannelConnection, Widget } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Input } from "@m-ai-a/ui/components/input";
import { InputGroup } from "@m-ai-a/ui/components/input-group";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, Info, Plus, Search, Smartphone } from "lucide-react";
import { PageLink } from "../../links";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { sentences } from "../../words";
import { Activity, ChannelDialog, type OpenAt } from "./ChannelDialog";
import { actionWhy, channelState, providerName } from "./channelWords";
import { FindPerson } from "./FindPerson";
import { NewChannelDialog } from "./NewChannelDialog";
import { SwitchOffDialog, switchOn } from "./switching";
import { TryDialog } from "./TryDialog";

interface Row {
  widget: Widget;
  connection: ChannelConnection | null;
}

type Open =
  | { kind: "new" }
  | { kind: "channel"; widget: Widget; at: OpenAt }
  | { kind: "try"; widget: Widget; connection: ChannelConnection }
  | { kind: "off"; widget: Widget }
  | { kind: "delete"; widget: Widget }
  | null;

type Show = (next: Open, from?: HTMLElement | null) => void;

/** More channels than this, and the list gets a search box. */
const SEARCH_FROM = 6;

/** The one of a row's controls that is on screen: the list draws each row twice, as a block (phones) and a table row. */
function visible(selector: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0) ?? null;
}

export function ChannelsPage() {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const { can } = useSession();
  const write = can("config:write");
  const navigate = useNavigate();
  const channels = useQuery({ queryKey: key("channels"), queryFn: ({ signal }) => api<{ items: Row[] }>("/v1/admin/channels", { signal }).then((r) => r.items) });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  // The services this server can connect: they change only with a new release.
  const adapters = useQuery({
    queryKey: key("channel-adapters"),
    queryFn: ({ signal }) => api<{ items: ChannelAdapterInfo[] }>("/v1/admin/channels/adapters", { signal }).then((r) => r.items),
    staleTime: Infinity,
  });
  const [open, setOpen] = React.useState<Open>(null);
  const [filter, setFilter] = React.useState("");
  /** The control a dialog was opened from, which gets focus back when it closes (a menu entry is gone by then). */
  const opener = React.useRef<HTMLElement | null>(null);
  const show: Show = (next, from) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const returnFocus = (e: Event) => {
    e.preventDefault();
    const el = opener.current;
    const at = open && open.kind !== "new" ? open.widget.id : null;
    // Gone meanwhile (a row deleted, the first channel replacing the empty page): the channel's row, else the title.
    const row = at ? visible(`[data-channel-main="${at}"]`) : null;
    if (el?.isConnected && el.getClientRects().length) el.focus();
    else if (row) row.focus();
    else document.querySelector<HTMLElement>("main h1")?.focus();
  };

  // Links from the readiness check and the overview: the channel opens (?open=<id>), or opens at its readiness check
  // (?readiness=<id>), once; the address then drops them, so Back and a reload do not open it again.
  const linked = React.useRef(false);
  React.useEffect(() => {
    if (linked.current || !channels.data) return;
    linked.current = true;
    const q = new URLSearchParams(window.location.search);
    const id = q.get("open") ?? q.get("readiness");
    if (!id) return;
    void navigate({ to: "/$pageId", params: { pageId: "channels" }, search: (s: Record<string, unknown>) => s, replace: true });
    const row = channels.data.find((r) => r.widget.id === id);
    if (row) show({ kind: "channel", widget: row.widget, at: q.get("open") ? null : "readiness" }, document.querySelector<HTMLElement>("main h1"));
  }, [channels.data]);

  const adapterOf = (id: string | undefined) => adapters.data?.find((a) => a.id === id) ?? null;
  const assistantName = (id: string) => assistants.data?.find((a) => a.id === id)?.name ?? "";
  const rows = channels.data ?? [];
  const q = filter.trim().toLocaleLowerCase(lang);
  const shown = q
    ? rows.filter(({ widget: w, connection: c }) =>
        [w.name, assistantName(w.assistantId), c ? providerName(t, c.provider) : "", String(c?.settings.botUsername ?? "")].some((x) => x.toLocaleLowerCase(lang).includes(q)),
      )
    : rows;
  const noAssistants = assistants.data?.length === 0;
  const ready = channels.data && assistants.data && adapters.data;
  const failed = channels.error ?? assistants.error ?? adapters.error;
  const retry = () => void Promise.all([channels.refetch(), assistants.refetch(), adapters.refetch()]);

  const newButton = write ? (
    <Button disabled={!assistants.data?.length || !adapters.data?.length} onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
      <Plus aria-hidden="true" />
      {t("New channel")}
    </Button>
  ) : null;

  return (
    <>
      <PageHeading
        title={t("Channels")}
        description={sentences(lang, t("The assistant on messaging services."), t("People write to your bot or number and the assistant answers there; requests for a person reach the Inbox. A new channel is off until you switch it on."))}
        actions={rows.length ? newButton : null}
      />
      {failed ? (
        <LoadError title={t("The channels could not be loaded")} error={failed} retry={retry} />
      ) : !ready ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Smartphone aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No channels yet")}</EmptyTitle>
            <EmptyDescription>
              {noAssistants ? (
                <>
                  {t("Create an assistant first.")} <PageLink pageId="assistants">{t("Assistants")}</PageLink>
                </>
              ) : (
                t("Connect a Telegram bot, a WhatsApp number or the simulator: people write there and the assistant answers.")
              )}
            </EmptyDescription>
          </EmptyHeader>
          {newButton && !noAssistants ? <EmptyContent>{newButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            {rows.length >= SEARCH_FROM ? (
              <div className="flex flex-col gap-1.5">
                <InputGroup icon={<Search />} className="w-full sm:w-80">
                  <Input type="search" aria-label={t("Search channels")} placeholder={t("Name, assistant or channel")} maxLength={200} value={filter} onChange={(e) => setFilter(e.target.value)} />
                </InputGroup>
                <p className="sr-only" aria-live="polite">
                  {q ? t("Channels shown: {0} of {1}", String(shown.length), String(rows.length)) : ""}
                </p>
              </div>
            ) : null}
            {shown.length ? (
              <ChannelList rows={shown} adapterOf={adapterOf} assistantName={assistantName} show={show} />
            ) : (
              <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">{t("No channel matches “{0}”.", filter.trim())}</p>
            )}
            <OwnerNote />
          </div>
          {can("conversations:reply") ? <FindPerson /> : null}
        </div>
      )}

      {open?.kind === "new" && assistants.data && adapters.data ? (
        <NewChannelDialog
          assistants={assistants.data}
          adapters={adapters.data}
          onClose={close}
          onCloseAutoFocus={returnFocus}
          // The new channel opens at once, at its first field to fill in; closing it gives the focus back to «New channel».
          onCreated={(widget) => setOpen({ kind: "channel", widget, at: "fields" })}
        />
      ) : null}
      {open?.kind === "channel" && adapters.data ? (
        <ChannelDialog key={open.widget.id} widgetId={open.widget.id} name={open.widget.name} adapters={adapters.data} at={open.at} onClose={close} onCloseAutoFocus={returnFocus} />
      ) : null}
      {open?.kind === "try" ? <TryDialog widgetId={open.widget.id} name={open.widget.name} connection={open.connection} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "off" ? <SwitchOffRow widget={open.widget} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "delete" ? <DeleteDialog widget={open.widget} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
    </>
  );
}

/** Whether the signed-in person is an Owner: only they delete a channel (its conversations go with it). */
function useOwner(): boolean {
  const { state } = useSession();
  return state.status === "signed-in" && state.me.role === "owner";
}

function OwnerNote() {
  const { t } = useI18n();
  const { can } = useSession();
  const owner = useOwner();
  if (owner || !can("config:write")) return null;
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {t("Only an Owner can delete a channel: its conversations are deleted with it.")}
    </p>
  );
}

function ChannelList({ rows, adapterOf, assistantName, show }: { rows: Row[]; adapterOf: (id: string | undefined) => ChannelAdapterInfo | null; assistantName: (id: string) => string; show: Show }) {
  const { t } = useI18n();
  const columns: Column<Row>[] = [
    {
      head: t("Name"),
      cell: ({ widget: w }) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium break-words text-heading" dir="auto">
            {w.name}
          </span>
          <span className="text-sm break-words text-muted-foreground" dir="auto">
            {assistantName(w.assistantId)}
          </span>
        </div>
      ),
    },
    {
      head: t("Channel"),
      cell: ({ connection: c }) =>
        c ? (
          <div className="flex flex-col gap-0.5">
            <span>{providerName(t, c.provider)}</span>
            {c.settings.botUsername ? (
              <span className="text-sm break-all text-muted-foreground" dir="ltr">
                @{String(c.settings.botUsername)}
              </span>
            ) : null}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { head: t("State"), stack: true, cell: (r) => <StateCell row={r} adapter={adapterOf(r.connection?.provider)} show={show} /> },
    {
      head: t("Activity"),
      stack: true,
      cell: ({ connection: c }) => (c ? <Activity connection={c} adapter={adapterOf(c.provider)} empty={<span className="text-sm text-muted-foreground">{t("Nothing sent yet.")}</span>} /> : <span className="text-muted-foreground">—</span>),
    },
    { head: t("Actions"), corner: true, cell: (r) => <RowActions row={r} adapter={adapterOf(r.connection?.provider)} show={show} /> },
  ];
  return <DataTable label={t("Channels")} rows={rows} rowKey={(r) => r.widget.id} columns={columns} />;
}

/**
 * The state in words, and the next step where there is one: «Fill in» opens the channel at its first field still
 * empty; «Switch on» when it is set up and off. A provider that refuses the switch says why here.
 */
function StateCell({ row: { widget: w, connection: c }, adapter, show }: { row: Row; adapter: ChannelAdapterInfo | null; show: Show }) {
  const { t, plural, lang } = useI18n();
  const { can } = useSession();
  const write = can("config:write");
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const state = channelState({ t, plural, lang }, w, c, adapter);
  const [busy, setBusy] = React.useState(false);
  const [refused, setRefused] = React.useState<ChannelActionResult | null>(null);
  const [failed, setFailed] = React.useState<unknown>(null);
  const on = async () => {
    setBusy(true);
    setRefused(null);
    setFailed(null);
    try {
      const r = await switchOn(w.id, adapter);
      if (r) setRefused(r);
      await Promise.all([queryClient.invalidateQueries({ queryKey: key("channels") }), queryClient.invalidateQueries({ queryKey: key("readiness") })]);
      // Switched on, the button is gone: the row's main action takes the focus.
      if (!r) visible(`[data-channel-main="${w.id}"]`)?.focus();
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  const fill = state.need && state.need.kind !== "register";
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge variant={state.tone}>
        <BadgeDot />
        {state.badge}
      </Badge>
      <p className="text-sm break-words">{state.line}</p>
      {write && fill ? (
        <Button variant="outline" size="sm" wrap onClick={(e) => show({ kind: "channel", widget: w, at: "fields" }, e.currentTarget)}>
          {state.need?.kind === "connect" ? t("Connect") : t("Fill in")}
          <span className="sr-only">: {w.name}</span>
        </Button>
      ) : null}
      {write && state.ready ? (
        <Button size="sm" wrap disabled={busy} onClick={() => void on()}>
          {busy ? <Spinner aria-hidden="true" /> : null}
          {t("Switch on")}
          <span className="sr-only">: {w.name}</span>
        </Button>
      ) : null}
      <div aria-live="polite" className="flex flex-col gap-2 empty:hidden">
        {refused ? (
          <Alert variant="destructive">
            <AlertDescription>
              <p>{`${t("Not switched on.")} ${actionWhy(t, refused, adapter)}`}</p>
              <TechnicalDetails text={refused.detail} />
            </AlertDescription>
          </Alert>
        ) : null}
        {failed ? <ErrorNotice error={failed} /> : null}
      </div>
    </div>
  );
}

/**
 * One visible action, «Set up» (or «View» for those who only read), and the rest in a «More» menu, dangerous ones
 * last: try it with the simulator, switch off, delete (owners).
 */
function RowActions({ row: { widget: w, connection: c }, adapter, show }: { row: Row; adapter: ChannelAdapterInfo | null; show: Show }) {
  const { t } = useI18n();
  const { can } = useSession();
  const owner = useOwner();
  const write = can("config:write");
  const trigger = React.useRef<HTMLButtonElement>(null);
  const menu: { id: string; label: string; danger?: boolean; run: () => void }[] = [
    ...(write && c && adapter?.capabilities.simulate ? [{ id: "try", label: t("Try it"), run: () => show({ kind: "try", widget: w, connection: c }, trigger.current) }] : []),
    ...(write && c?.enabled ? [{ id: "off", label: t("Switch off"), run: () => show({ kind: "off", widget: w }, trigger.current) }] : []),
    ...(write && owner ? [{ id: "delete", label: t("Delete"), danger: true, run: () => show({ kind: "delete", widget: w }, trigger.current) }] : []),
  ];
  return (
    <div className="flex shrink-0 items-center justify-end gap-1">
      <Button variant="outline" size="sm" data-channel-main={w.id} onClick={(e) => show({ kind: "channel", widget: w, at: null }, e.currentTarget)}>
        {write ? t("Set up") : t("View")}
        <span className="sr-only">: {w.name}</span>
      </Button>
      {menu.length ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={t("More actions for {0}", w.name)}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {menu.map((m, i) => (
              <React.Fragment key={m.id}>
                {m.danger && i > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem variant={m.danger ? "destructive" : "default"} onSelect={m.run}>
                  {m.label}
                </DropdownMenuItem>
              </React.Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** Switch off from the list: asks first, then the list reads it again. */
function SwitchOffRow({ widget: w, onClose, onCloseAutoFocus }: { widget: Widget; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const key = useQueryKey();
  const queryClient = useQueryClient();
  return (
    <SwitchOffDialog
      widgetId={w.id}
      name={w.name}
      onClose={onClose}
      onDone={async () => void (await Promise.all([queryClient.invalidateQueries({ queryKey: key("channels") }), queryClient.invalidateQueries({ queryKey: key("readiness") })]))}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  );
}

/** Asks before a channel and its conversations go (owners only: the server refuses others). */
function DeleteDialog({ widget: w, onClose, onCloseAutoFocus }: { widget: Widget; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await api(`/v1/admin/widgets/${encodeURIComponent(w.id)}`, { method: "DELETE" });
      await Promise.all([queryClient.invalidateQueries({ queryKey: key("channels") }), queryClient.invalidateQueries({ queryKey: key("readiness") })]);
      onClose();
    } catch (err) {
      setFailed(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => o || busy || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t("Delete channel")}</DialogTitle>
          <DialogDescription>{t('Delete channel "{0}"? Its conversations are deleted too.', w.name)}</DialogDescription>
        </DialogHeader>
        {failed ? <ErrorNotice error={failed} /> : null}
        <DialogFooter>
          <Button type="button" variant="outline" autoFocus disabled={busy} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void run()}>
            {busy ? <Spinner aria-hidden="true" /> : null}
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

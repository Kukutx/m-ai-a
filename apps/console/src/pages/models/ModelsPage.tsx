/**
 * AI models (views/models.js): the models that write the answers, and the order in which they are tried for each
 * type of work. Every model says where its data goes (in the EU or not, an outside service or your own network);
 * with config:write a model is connected, tested, changed or disconnected here, and the order is changed with the
 * arrows. After a change that puts another model first for some assistants, their quality tests are offered again.
 * Other roles see the same page without the buttons.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Assistant, ModelAliasInfo, ModelConnection } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Plus, Server } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, LoadError } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { Section } from "../../shell/Section";
import { withZone } from "../../zone";
import { ConnectionDialog, type Saved } from "./ConnectionDialog";
import { ConnectionList, type ConnectionAction } from "./ConnectionList";
import { firstModels, servedChanged } from "./order";
import { OrderSection } from "./OrderSection";
import { QualityRunsDialog } from "./QualityRunsDialog";
import { TestDialog } from "./TestResult";

type Open = { kind: "add" } | { kind: "edit" | "test" | "disconnect"; connection: ModelConnection } | { kind: "runs"; assistantIds: string[] } | null;

export function ModelsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const { can } = useSession();
  // Connecting, changing and testing models needs config:write; other roles see the lists.
  const write = can("config:write");
  const connections = useQuery({
    queryKey: key("model-connections"),
    queryFn: ({ signal }) => withZone((tz) => api<ModelConnection[]>(`/v1/admin/model-connections?tz=${encodeURIComponent(tz)}`, { signal })),
  });
  const aliases = useQuery({ queryKey: key("models"), queryFn: ({ signal }) => api<ModelAliasInfo[]>("/v1/admin/models", { signal }) });
  const markings = useQuery({
    queryKey: key("output-markings"),
    queryFn: ({ signal }) => api<{ items: { id: string }[] }>("/v1/admin/model-connections/output-markings", { signal }).then((r) => r.items.map((m) => m.id)),
    staleTime: Infinity,
  });
  const [open, setOpen] = React.useState<Open>(null);
  /** Connections whose region went back to automatic at their last save, said once in their card. */
  const [regionReset, setRegionReset] = React.useState<ReadonlySet<string>>(new Set());

  /** The control a dialog was opened from, which gets focus back when it closes (a menu entry is gone by then). */
  const opener = React.useRef<HTMLElement | null>(null);
  const show = (next: Open, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const returnFocus = (e: Event) => {
    e.preventDefault();
    const el = opener.current;
    // A model disconnected took its buttons with it: the page's title takes the focus.
    if (el?.isConnected) el.focus();
    else document.querySelector<HTMLElement>("main h1")?.focus();
  };

  /** Which model answers each type first, as last shown: a change compares with it. */
  const first = React.useRef<Map<string, string | null> | null>(null);
  React.useEffect(() => {
    if (aliases.data && !first.current) first.current = firstModels(aliases.data);
  }, [aliases.data]);

  /**
   * After a change of models: the lists read again, and when another model now answers some assistants first, their
   * quality tests offered again (nothing runs without a click).
   */
  const changed = React.useCallback(async () => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: key("model-connections") }), queryClient.invalidateQueries({ queryKey: key("models") })]);
    const now = firstModels(queryClient.getQueryData<ModelAliasInfo[]>(key("models")) ?? []);
    const before = first.current ?? now;
    first.current = now;
    try {
      const assistants = await api<Assistant[]>("/v1/admin/assistants");
      const served = servedChanged(before, now, assistants);
      if (served.length) setOpen((o) => o ?? { kind: "runs", assistantIds: served });
    } catch {
      // The offer is a help, not a step: without the assistants, nothing is offered.
    }
  }, [queryClient, key]);

  const onAction = (action: ConnectionAction, c: ModelConnection, from: HTMLElement | null) => show({ kind: action, connection: c }, from);
  const onSaved = ({ connection: c, regionReset: reset }: Saved) => {
    setRegionReset((s) => {
      const next = new Set(s);
      if (reset) next.add(c.id);
      else next.delete(c.id);
      return next;
    });
    close();
    void changed();
  };

  const loading = connections.isPending || aliases.isPending;
  const failed = connections.isError ? connections : aliases.isError ? aliases : null;
  const inUse = aliases.data?.map((a) => a.alias) ?? [];

  return (
    <>
      <PageHeading
        title={t("AI models")}
        description={t("The models that write the answers. If one does not answer, the next one takes over.")}
        actions={
          write ? (
            <Button onClick={(e) => show({ kind: "add" }, e.currentTarget)}>
              <Plus aria-hidden="true" />
              {t("Connect a model")}
            </Button>
          ) : null
        }
      />
      {loading ? (
        <div className="flex flex-col gap-4" role="status" aria-label={t("Loading")}>
          <div className="grid gap-4 xl:grid-cols-2">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
          <Skeleton className="h-40 w-full" />
        </div>
      ) : failed ? (
        <LoadError title={t("The AI models could not be loaded")} error={failed.error} retry={() => void failed.refetch()} />
      ) : (
        <div className="flex flex-col gap-8">
          <Section
            title={t("Connected here")}
            description={t("Models your organisation connected with its own key, or on its own model server. Models from the server's configuration are below, in the order.")}
          >
            {connections.data!.length ? (
              <ConnectionList connections={connections.data!} write={write} regionReset={regionReset} onAction={onAction} />
            ) : (
              <Empty variant="outline">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Server aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>{t("No models connected here")}</EmptyTitle>
                  <EmptyDescription>{t("The models in the order below come from the server's configuration.")}</EmptyDescription>
                </EmptyHeader>
                {write ? (
                  <EmptyContent>
                    <Button onClick={(e) => show({ kind: "add" }, e.currentTarget)}>
                      <Plus aria-hidden="true" />
                      {t("Connect a model")}
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            )}
          </Section>
          <Section
            title={t("Which model answers first")}
            description={t("For each type of work, the models are tried in this order: if one does not answer, the next one takes over. Quotes only answers with passages from your knowledge, without a model, and always comes last.")}
          >
            <OrderSection aliases={aliases.data!} connections={connections.data!} write={write} onChanged={() => void changed()} />
          </Section>
        </div>
      )}

      {open?.kind === "add" || open?.kind === "edit" ? (
        <ConnectionDialog
          connection={open.kind === "edit" ? open.connection : null}
          aliasesInUse={inUse}
          markings={markings.data ?? []}
          onClose={close}
          onSaved={onSaved}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {open?.kind === "test" ? <TestDialog connection={open.connection} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "disconnect" ? (
        <DisconnectDialog
          connection={open.connection}
          onClose={close}
          onDone={() => {
            close();
            void changed();
          }}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
      {open?.kind === "runs" ? <QualityRunsDialog assistantIds={open.assistantIds} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
    </>
  );
}

/** Asks before a model is disconnected: the assistants that use it go on with the next model. */
function DisconnectDialog({ connection: c, onClose, onDone, onCloseAutoFocus }: { connection: ModelConnection; onClose: () => void; onDone: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t } = useI18n();
  const remove = useMutation({
    mutationFn: () => api(`/v1/admin/model-connections/${c.id}`, { method: "DELETE" }),
    onSuccess: onDone,
  });
  return (
    <Dialog open onOpenChange={(o) => o || remove.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Disconnect {0}?", c.name)}</DialogTitle>
          <DialogDescription>{t("Assistants that use it switch to the next model in the order. Its key is deleted with it.")}</DialogDescription>
        </DialogHeader>
        {remove.isError ? <ErrorNotice error={remove.error} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Disconnect")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

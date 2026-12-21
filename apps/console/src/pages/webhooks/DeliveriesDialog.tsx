/** A webhook's recent deliveries (views/webhooks.js deliveries): each event, its state, the attempts, why the last one failed. */
import { useQuery } from "@tanstack/react-query";
import type { Webhook } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { useI18n } from "@m-ai-a/ui/i18n";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { DataTable, type Column } from "../../shell/DataTable";
import { LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { dateTime } from "../../words";
import { deliveryStatus, eventLabel } from "./webhookWords";

export interface Delivery {
  id: string;
  event: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export function DeliveriesDialog({ webhook, onClose, onCloseAutoFocus }: { webhook: Webhook; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const deliveries = useQuery({
    queryKey: key("webhook-deliveries", webhook.id),
    queryFn: ({ signal }) => api<Delivery[]>(`/v1/admin/webhooks/${encodeURIComponent(webhook.id)}/deliveries`, { signal }),
  });
  const columns: Column<Delivery>[] = [
    {
      head: t("Event"),
      cell: (d) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span>{eventLabel(t, d.event)}</span>
          <code className="font-mono text-xs break-all text-muted-foreground" dir="ltr">
            {d.event}
          </code>
        </div>
      ),
    },
    {
      head: t("Status"),
      cell: (d) => {
        const s = deliveryStatus(t, d.status);
        return <Badge variant={s.tone}>{s.text}</Badge>;
      },
    },
    { head: t("Attempts"), numeric: true, cell: (d) => String(d.attempts) },
    { head: t("Last error"), stack: true, cell: (d) => (d.lastError ? <TechnicalDetails text={d.lastError} /> : <span className="text-muted-foreground">—</span>) },
    { head: t("Created"), cell: (d) => <span className="text-sm">{dateTime(lang, d.createdAt)}</span> },
  ];
  return (
    <Dialog open onOpenChange={(o) => o || onClose()}>
      {/* A list to read: it opens on its title, not on Close or a «Technical details» in the middle of it. */}
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} opensOn="title" className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("Recent deliveries")}</DialogTitle>
          <DialogDescription>{t("Events sent with Send test are not listed here: their result shows under the webhook's address.")}</DialogDescription>
        </DialogHeader>
        {deliveries.error ? (
          <LoadError title={t("The deliveries could not be loaded")} error={deliveries.error} retry={() => void deliveries.refetch()} />
        ) : !deliveries.data ? (
          <div className="flex flex-col gap-2" role="status" aria-label={t("Loading")}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : deliveries.data.length ? (
          <DataTable label={t("Recent deliveries")} rows={deliveries.data} rowKey={(d) => d.id} columns={columns} />
        ) : (
          <p className="text-sm text-muted-foreground">{t("No deliveries yet.")}</p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

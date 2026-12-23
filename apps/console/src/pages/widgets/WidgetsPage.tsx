/** Widgets, read-only: where each one is published, for whom, and whether it is running. */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { Alert, AlertDescription, AlertTitle } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { AlertCircle, Globe, Lock, SquareMousePointer, Users } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ExampleBadge } from "../../shell/ExampleBadge";
import { PageHeading } from "../../shell/PageHeading";
import { ClassicConsoleLink } from "../ClassicPage";

/** "https://www.example.com" → "www.example.com". */
const host = (origin: string) => origin.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function WidgetsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const widgets = useQuery({ queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }) });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  const assistantName = (id: string) => assistants.data?.find((a) => a.id === id)?.name ?? "—";

  return (
    <>
      <PageHeading title={t("Widgets")} description={t("A widget puts an assistant on your sites. Here you see where each one is published and whether it is running.")} />
      {widgets.isPending ? (
        <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : widgets.isError ? (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>{t("The widgets could not be loaded")}</AlertTitle>
          <AlertDescription>
            <p>{t("Check the connection and try again.")}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => void widgets.refetch()}>
              {t("Try again")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : widgets.data.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SquareMousePointer aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No widgets yet")}</EmptyTitle>
            <EmptyDescription>{t("Create the first one in the classic console: it gives you the code to paste into your site.")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <ClassicConsoleLink pageId="widgets" />
          </EmptyContent>
        </Empty>
      ) : (
        // The page's own width decides between the cards and the table (a container query), not the screen's: the
        // table needs about 31rem at its narrowest, so from 42rem it has room.
        <div className="@container/widgets">
          {/* Where a table has no room (phones, tablets, beside the side menu on a narrow screen): one card per widget, the facts stacked. */}
          <ul className="flex flex-col gap-3 @2xl/widgets:hidden" aria-label={t("Widgets")}>
            {widgets.data.map((w) => (
              <li key={w.id} className="rounded-lg border bg-card p-4 text-card-foreground">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 font-medium break-words">{w.name}</span>
                      <ExampleBadge item={w} />
                    </div>
                    <div className="text-sm text-muted-foreground">{assistantName(w.assistantId)}</div>
                  </div>
                  <StatusBadge widget={w} />
                </div>
                <dl className="mt-3 grid gap-2 text-sm">
                  <div className="flex gap-2">
                    <dt className="sr-only">{t("Sites")}</dt>
                    <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <dd className="min-w-0 break-words">
                      <Sites origins={w.allowedOrigins} />
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="sr-only">{t("Who can use it")}</dt>
                    {w.access === "signed-in" ? (
                      <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <dd>
                      <Access widget={w} />
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          {/* Where it has room: a table. */}
          <div className="hidden rounded-lg border bg-card @2xl/widgets:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Name")}</TableHead>
                  <TableHead>{t("Assistant")}</TableHead>
                  <TableHead>{t("Sites")}</TableHead>
                  <TableHead>{t("Who can use it")}</TableHead>
                  <TableHead>{t("Status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {widgets.data.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{w.name}</span>
                        <ExampleBadge item={w} />
                      </span>
                    </TableCell>
                    <TableCell>{assistantName(w.assistantId)}</TableCell>
                    <TableCell className="max-w-72">
                      <Sites origins={w.allowedOrigins} />
                    </TableCell>
                    <TableCell>
                      <Access widget={w} />
                    </TableCell>
                    <TableCell>
                      <StatusBadge widget={w} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">{t("To change a widget, open it in the classic console for now.")}</p>
            <ClassicConsoleLink pageId="widgets" />
          </div>
        </div>
      )}
    </>
  );
}

/** The first site, and the others on request (a tooltip would not open on touch screens or from the keyboard). */
function Sites({ origins }: { origins: string[] }) {
  const { t, plural } = useI18n();
  const [open, setOpen] = React.useState(false);
  if (!origins.length) return <span className="text-muted-foreground">{t("No site yet")}</span>;
  const [first, ...rest] = origins;
  if (open)
    return (
      <ul className="flex flex-col gap-0.5">
        {origins.map((o) => (
          <li key={o}>{host(o)}</li>
        ))}
      </ul>
    );
  return (
    <span>
      {host(first!)}
      {rest.length ? (
        <>
          {" "}
          <Button wrap type="button" variant="quiet" size="inline" onClick={() => setOpen(true)}>
            {plural(rest.length, "and {0} other", "and {0} others")}
          </Button>
        </>
      ) : null}
    </span>
  );
}

function Access({ widget }: { widget: Widget }) {
  const { t } = useI18n();
  return <>{widget.access === "signed-in" ? t("Signed-in visitors only") : t("Every visitor")}</>;
}

function StatusBadge({ widget }: { widget: Widget }) {
  const { t } = useI18n();
  return widget.paused ? (
    <Badge variant="secondary" className="shrink-0">
      {t("Paused")}
    </Badge>
  ) : (
    <Badge variant="outline" className="shrink-0">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
      {t("Running")}
    </Badge>
  );
}

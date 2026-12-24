/** Widgets, read-only: where each one is published, for whom, and whether it is running. */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import type { Assistant, Widget } from "@m-ai-a/protocol";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@m-ai-a/ui/components/table";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Globe, Lock, SquareMousePointer, Users } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { LoadError } from "../../shell/ErrorNotice";
import { ExampleBadge } from "../../shell/ExampleBadge";
import { LongText } from "../../shell/LongText";
import { PageHeading } from "../../shell/PageHeading";
import { useSupport } from "../../links";
import { ClassicConsoleLink } from "../ClassicPage";

/** "https://www.example.com" → "www.example.com". */
const host = (origin: string) => origin.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function WidgetsPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const widgets = useQuery({ queryKey: key("widgets"), queryFn: ({ signal }) => api<Widget[]>("/v1/admin/widgets", { signal }) });
  const assistants = useQuery({ queryKey: key("assistants"), queryFn: ({ signal }) => api<Assistant[]>("/v1/admin/assistants", { signal }) });
  // The provider's support access does not open the classic console, where widgets are made and changed.
  const support = useSupport();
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
      ) : widgets.isError && !widgets.data ? (
        <LoadError title={t("The widgets could not be loaded")} error={widgets.error} retry={() => void widgets.refetch()} />
      ) : widgets.data.length === 0 ? (
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SquareMousePointer aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("No widgets yet")}</EmptyTitle>
            <EmptyDescription>
              {support ? t("The customer's own people see to it.") : t("Create the first one in the classic console: it gives you the code to paste into your site.")}
            </EmptyDescription>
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
                    <dd className="min-w-0 wrap-anywhere">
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
                  <TableHead>
                    <span className="whitespace-nowrap">{t("Who can use it")}</span>
                  </TableHead>
                  <TableHead>{t("Status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {widgets.data.map((w) => (
                  <TableRow key={w.id}>
                    {/* A long name asks for the room of a few words, not of its whole line: what it asks for it takes from the
                        addresses beside it. */}
                    <TableCell className="max-w-104">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{w.name}</span>
                        <ExampleBadge item={w} />
                      </span>
                    </TableCell>
                    <TableCell>{assistantName(w.assistantId)}</TableCell>
                    <TableCell className="max-w-72">
                      <Sites origins={w.allowedOrigins} />
                    </TableCell>
                    {/* As wide as its words, which are few; the longer ones on two lines where the table is narrow. */}
                    <TableCell>
                      <div className={w.access === "signed-in" ? "@max-4xl/widgets:max-w-28" : "whitespace-nowrap"}>
                        <Access widget={w} />
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge widget={w} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {support ? null : (
            <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">{t("To change a widget, open it in the classic console for now.")}</p>
              <ClassicConsoleLink pageId="widgets" />
            </div>
          )}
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
          <li key={o}>
            <LongText>{host(o)}</LongText>
          </li>
        ))}
      </ul>
    );
  return (
    <span>
      <LongText>{host(first!)}</LongText>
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

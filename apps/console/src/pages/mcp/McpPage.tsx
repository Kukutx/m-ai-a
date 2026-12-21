/**
 * MCP servers: other services' tools the assistants can use (views/mcp.js), with everything the classic page does:
 * connect, change, refresh, test and remove a server, review its tools and approve each one as listed, choose which
 * tools are offered, look at it all with a role that only reads, and, folded at the end, how other AI tools use this
 * server's knowledge. Built better here: a card per server with its tools in view, what waits for a person first,
 * whether each tool in use asks the visitor (rule 9), which assistants use each server, and a search.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { McpServer } from "@m-ai-a/protocol";
import { Badge, BadgeDot } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@m-ai-a/ui/components/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@m-ai-a/ui/components/empty";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Ellipsis, Plug, Plus } from "lucide-react";
import { brandName } from "../../brand";
import { api } from "../../session/api";
import { useQueryKey, useSession } from "../../session/session";
import { ErrorNotice, LoadError, TechnicalDetails } from "../../shell/ErrorNotice";
import { PageHeading } from "../../shell/PageHeading";
import { dateTime } from "../../words";
import { matches } from "../actions/formState";
import { FreshNotice, ListSearch, NoMatch, RemoveDialog, UsedBy, UsedByLine, useOpenFresh, useReturnFocus, useUsedBy } from "../actions/listParts";
import { McpServerDialog } from "./McpServerDialog";
import { McpTestDialog } from "./McpTestDialog";
import { McpToolsDialog } from "./McpToolsDialog";
import { connectProblem, toolUse } from "./mcpWords";

type Open = { kind: "new" } | { kind: "edit" | "tools" | "test" | "delete"; server: McpServer } | null;

/** How many of a server's tools its card lists; the others are in Tools. */
const TOOLS_SHOWN = 6;

export function McpPage() {
  const { t } = useI18n();
  const key = useQueryKey();
  const { can } = useSession();
  const write = can("config:write");
  const list = useQuery({ queryKey: key("mcp-servers"), queryFn: ({ signal }) => api<McpServer[]>("/v1/admin/mcp-servers", { signal }) });
  const usedBy = useUsedBy("mcpServerIds");
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState<Open>(null);
  const { remember, returnFocus } = useReturnFocus();
  const fresh = useOpenFresh<McpServer>("mcp-servers", (id) => `/v1/admin/mcp-servers/${id}`, (title) => t("The MCP server “{0}” was deleted meanwhile.", title));
  const show = (next: Open, from?: HTMLElement | null) => {
    remember(from);
    setOpen(next);
  };
  const close = () => setOpen(null);
  const edit = (x: McpServer, from?: HTMLElement | null) => {
    if (from) remember(from);
    void fresh.open(x.id, x.title, (now) => setOpen({ kind: "edit", server: now }));
  };

  // A link from the overview opens a server's tools (?tools=<id>), once; the address then drops it.
  const navigate = useNavigate();
  const asked = useRouterState({ select: (s) => (s.location.search as Record<string, unknown>).tools });
  React.useEffect(() => {
    if (typeof asked !== "string" || !list.data) return;
    const x = list.data.find((s) => s.id === asked);
    void navigate({ to: "/$pageId", params: { pageId: "mcp" }, search: {}, replace: true });
    if (x) setOpen({ kind: "tools", server: x });
  }, [asked, list.data, navigate]);

  const all = list.data ?? [];
  const rows = all.filter((x) => matches(query, x.title, x.name, x.url, ...x.tools.flatMap((tool) => [tool.name, tool.title])));
  // What waits for a person comes first.
  const sorted = [...rows].sort((a, b) => Number((b.pendingTools ?? 0) > 0) - Number((a.pendingTools ?? 0) > 0));

  return (
    <>
      <PageHeading
        title={t("MCP servers")}
        description={t("Tools of other services your assistants can use: tickets, bookings, records. A tool is used only once a person approves it. Attach servers to assistants in Assistants.")}
        actions={
          write ? (
            <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
              <Plus aria-hidden="true" />
              {t("Connect MCP server")}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-6">
        {list.isPending ? (
          <div className="grid gap-4 xl:grid-cols-2" role="status" aria-label={t("Loading")}>
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-56 w-full" />
            ))}
          </div>
        ) : list.isError ? (
          <LoadError title={t("The MCP servers could not be loaded")} error={list.error} retry={() => void list.refetch()} />
        ) : all.length === 0 ? (
          <Empty variant="outline">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Plug aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("No MCP servers connected")}</EmptyTitle>
              <EmptyDescription>{t("Connect the MCP server of a service (its address, and a key if it needs one): its tools appear here to be approved.")}</EmptyDescription>
            </EmptyHeader>
            {write ? (
              <EmptyContent>
                <Button onClick={(e) => show({ kind: "new" }, e.currentTarget)}>
                  <Plus aria-hidden="true" />
                  {t("Connect MCP server")}
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <div className="flex flex-col gap-4">
            <FreshNotice notice={fresh.notice} />
            <ListSearch id="mcp-search" label={t("Search MCP servers")} placeholder={t("Name, address or tool")} value={query} onChange={setQuery} shown={rows.length} total={all.length} />
            {rows.length === 0 ? (
              <NoMatch query={query} clear={() => setQuery("")} />
            ) : (
              <ul className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-3" aria-label={t("MCP servers")}>
                {sorted.map((x) => (
                  <ServerCard
                    key={x.id}
                    server={x}
                    write={write}
                    reading={fresh.reading === x.id}
                    usedBy={usedBy(x.id)}
                    edit={(from) => edit(x, from)}
                    tools={(from) => show({ kind: "tools", server: x }, from)}
                    test={(from) => show({ kind: "test", server: x }, from)}
                    remove={(from) => show({ kind: "delete", server: x }, from)}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
        <OtherTools />
      </div>

      {open?.kind === "new" || open?.kind === "edit" ? (
        <McpServerDialog server={open.kind === "edit" ? open.server : null} write={write} onClose={close} onCloseAutoFocus={returnFocus} />
      ) : null}
      {open?.kind === "tools" ? (
        <McpToolsDialog
          server={open.server}
          onClose={close}
          onCloseAutoFocus={returnFocus}
          editServer={
            write
              ? () => {
                  const x = open.server;
                  setOpen(null);
                  edit(x);
                }
              : null
          }
        />
      ) : null}
      {open?.kind === "test" ? <McpTestDialog server={open.server} onClose={close} onCloseAutoFocus={returnFocus} /> : null}
      {open?.kind === "delete" ? (
        <RemoveDialog
          description={t("Remove the MCP server “{0}”? Assistants stop using its tools at once, and its approvals are forgotten.", open.server.title)}
          details={<UsedByLine names={usedBy(open.server.id)} />}
          confirm={t("Remove")}
          remove={() => api(`/v1/admin/mcp-servers/${open.server.id}`, { method: "DELETE" })}
          listKey="mcp-servers"
          onClose={close}
          onCloseAutoFocus={returnFocus}
        />
      ) : null}
    </>
  );
}

function ServerCard({
  server: x,
  write,
  reading,
  usedBy,
  edit,
  tools,
  test,
  remove,
}: {
  server: McpServer;
  write: boolean;
  reading: boolean;
  usedBy: string[] | null;
  edit: (from: HTMLElement) => void;
  tools: (from: HTMLElement) => void;
  test: (from: HTMLElement) => void;
  remove: (from: HTMLElement) => void;
}) {
  const { t, lang, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const refresh = useMutation({
    mutationFn: () => api<McpServer>(`/v1/admin/mcp-servers/${x.id}/refresh`, { method: "POST" }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key("mcp-servers") }),
  });
  const waiting = x.pendingTools ?? 0;
  const counts = { inUse: 0, waiting: 0, hidden: 0, off: 0 };
  for (const tool of x.tools) counts[toolUse(x, tool)]++;
  const titleId = `mcp-${x.id}-title`;
  return (
    <li className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 text-card-foreground sm:p-5" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 grow basis-56 flex-col gap-0.5">
          <h2 id={titleId} className="font-heading text-lg font-semibold break-words text-heading" dir="auto">
            {x.title}
          </h2>
          <code className="font-mono text-sm break-all text-muted-foreground">{x.name}</code>
          <span className="font-mono text-sm break-all text-muted-foreground">{x.url}</span>
        </div>
        <ServerState server={x} />
      </div>

      {waiting ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-soft p-3 text-warning">
          <p className="text-sm font-medium">{plural(waiting, "1 tool waits for a person's approval: until then the assistant does not use it.", "{0} tools wait for a person's approval: until then the assistant does not use them.")}</p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {x.tools.length
            ? [
                plural(x.tools.length, "1 tool listed", "{0} tools listed"),
                counts.inUse ? plural(counts.inUse, "1 in use", "{0} in use") : null,
                counts.hidden ? plural(counts.hidden, "1 not offered", "{0} not offered") : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : t("The server lists no tools. Refresh it, or check its connection.")}
        </p>
        {x.tools.length ? (
          <ul className="flex flex-col divide-y rounded-md border" aria-label={t("Tools of {0}", x.title)}>
            {x.tools.slice(0, TOOLS_SHOWN).map((tool) => {
              const use = toolUse(x, tool);
              return (
                <li key={tool.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span className={use === "hidden" ? "min-w-0 break-all text-muted-foreground" : "min-w-0 break-all"}>
                    <code className="font-mono">{tool.name}</code>
                    {tool.title?.trim() ? <span className="text-muted-foreground"> · {tool.title}</span> : null}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {use === "waiting" ? <Badge variant="warning">{tool.approval === "changed" ? t("Modified: to approve") : t("To approve")}</Badge> : null}
                    {use === "hidden" ? <Badge variant="neutral">{t("Not offered")}</Badge> : null}
                    {use === "inUse" ? (
                      tool.confirm ? (
                        <Badge variant="success">{t("Asks first")}</Badge>
                      ) : (
                        <Badge variant="warning">{t("Runs without asking")}</Badge>
                      )
                    ) : null}
                  </span>
                </li>
              );
            })}
            {x.tools.length > TOOLS_SHOWN ? <li className="px-3 py-2 text-sm text-muted-foreground">{t("{0} more in Tools", x.tools.length - TOOLS_SHOWN)}</li> : null}
          </ul>
        ) : null}
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground">{t("Before each call")}</dt>
          <dd>{x.confirm ? t("Each tool as set in Tools (asks first unless a person chose otherwise)") : <span className="text-warning">{t("Never asks the visitor, whatever each tool says")}</span>}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground">{t("Assistants")}</dt>
          <dd>
            <UsedBy names={usedBy} />
          </dd>
        </div>
        {x.requireUser ? (
          <div className="flex flex-col gap-0.5">
            <dt className="text-muted-foreground">{t("Who can use it")}</dt>
            <dd>{t("Signed-in visitors only")}</dd>
          </div>
        ) : null}
        <div className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground">{t("Tool list read")}</dt>
          <dd>{x.refreshedAt ? dateTime(lang, x.refreshedAt) : t("Not yet")}</dd>
        </div>
      </dl>

      {refresh.isError ? <ErrorNotice error={refresh.error} /> : null}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        <Button variant={waiting && write ? "default" : "outline"} size="sm" aria-label={t("Tools of {0}", x.title)} onClick={(e) => tools(e.currentTarget)}>
          {waiting && write ? plural(waiting, "Review 1 tool", "Review {0} tools") : t("Tools")}
        </Button>
        <Button variant="outline" size="sm" disabled={reading} aria-label={write ? t("Edit {0}", x.title) : t("View {0}", x.title)} onClick={(e) => edit(e.currentTarget)}>
          {reading ? <Spinner aria-hidden="true" /> : null}
          {write ? t("Edit") : t("View")}
        </Button>
        {write ? (
          <Button variant="outline" size="sm" disabled={refresh.isPending} aria-label={t("Refresh {0}", x.title)} onClick={() => refresh.mutate()}>
            {refresh.isPending ? <Spinner aria-hidden="true" /> : null}
            {t("Refresh")}
          </Button>
        ) : null}
        {write ? (
          <Button variant="outline" size="sm" disabled={!x.tools.length} aria-label={t("Test {0}", x.title)} onClick={(e) => test(e.currentTarget)}>
            {t("Test")}
          </Button>
        ) : null}
        {write ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon-sm" className="ms-auto" aria-label={t("More actions for {0}", x.title)}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onSelect={() => remove(trigger.current!)}>
                {t("Remove")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </li>
  );
}

/** The server's connection: working, failed (why, and the server's own words folded), or turned off. */
function ServerState({ server: x }: { server: McpServer }) {
  const { t } = useI18n();
  if (!x.enabled)
    return (
      <Badge variant="neutral">
        <BadgeDot />
        {t("Off")}
      </Badge>
    );
  if (x.headersUnreadable) return <p className="max-w-xs text-sm text-destructive">{t("Headers not readable: enter them again.")}</p>;
  if (x.lastError) {
    const p = connectProblem(t, x);
    return (
      <div className="flex max-w-xs flex-col items-start gap-1">
        <Badge variant="attention">
          <BadgeDot />
          {t("Connection failed")}
        </Badge>
        <p className="text-sm">{p.why}</p>
        <TechnicalDetails text={p.raw} />
      </div>
    );
  }
  return (
    <Badge variant="success" title={x.protocolVersion ?? undefined}>
      <BadgeDot />
      {t("Connected")}
    </Badge>
  );
}

/** The other way round, rarely needed: this server's knowledge in other AI tools. Folded, after the servers. */
function OtherTools() {
  const { t } = useI18n();
  const { state } = useSession();
  const [copied, setCopied] = React.useState(false);
  const name = brandName(state.status === "signed-in" ? state.me.brand : null);
  const slug =
    name
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "assistant";
  const config = JSON.stringify({ mcpServers: { [slug]: { type: "http", url: `${location.origin}/mcp`, headers: { Authorization: "Bearer ga_mcp_…" } } } }, null, 2);
  return (
    <details className="rounded-lg border bg-card p-4 text-card-foreground">
      <summary className="cursor-pointer font-heading text-lg font-semibold text-heading">{t("Use this knowledge from other AI tools")}</summary>
      <div className="mt-3 flex flex-col gap-3 text-sm">
        <p>{t("Create a key for AI tools in Settings, then add this to your tool:")}</p>
        <pre className="overflow-auto rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{config}</pre>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void navigator.clipboard?.writeText(config).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {t("Copy")}
          </Button>
          <span role="status" className="text-muted-foreground">
            {copied ? t("Copied.") : null}
          </span>
        </div>
        <p className="text-muted-foreground">
          {t("Streamable HTTP, protocol versions 2025-03-26 to 2026-07-28. Tools: search_knowledge, ask, get_document, list_sources. The key reads only the knowledge of its access groups.")}
        </p>
      </div>
    </details>
  );
}

/**
 * A server's tools, as offered now and as approved (GET /mcp-servers/{id}/tools; views/mcp.js mcpTools): a person
 * signed in as Owner or Admin approves each tool as shown, and sets whether the visitor is asked before each call. The
 * rules are the server's: an admin key and the other roles see the tools, not approve them.
 *
 * Rule 9: asking the visitor starts on, also for a tool the server calls read-only (its word is not checked), and a
 * changed tool starts with it on again. Approving many at once asks first. A tool the server changed while the person
 * read is not approved: the list is read again and says so.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { McpServer, McpToolAnnotations, McpToolReview, McpToolStatus } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Badge } from "@m-ai-a/ui/components/badge";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Label } from "@m-ai-a/ui/components/label";
import { Skeleton } from "@m-ai-a/ui/components/skeleton";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { ApiError, api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { ErrorNotice } from "../../shell/ErrorNotice";
import { dateTime, sentences } from "../../words";
import { matches } from "../actions/formState";
import { isGone, ListSearch } from "../actions/listParts";
import { InputFields, Verbatim } from "../actions/schemaParts";
import { ownTitle, TOOL_FIELDS, TOOL_STATE, TOOL_WARNINGS, visitorTitle } from "./mcpWords";

/** From how many tools the list has a search. */
const SEARCH_FROM = 7;

type Item = { name: string; digest: string; confirm: boolean };

export function McpToolsDialog({ server: x, onClose, onCloseAutoFocus, editServer }: { server: McpServer; onClose: () => void; onCloseAutoFocus: (e: Event) => void; editServer: (() => void) | null }) {
  const { t, lang, plural } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const review = useQuery({
    queryKey: key("mcp-servers", x.id, "tools"),
    queryFn: ({ signal }) => api<McpToolReview>(`/v1/admin/mcp-servers/${x.id}/tools`, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
  /** Whether each tool asks the visitor, as ticked here (by name and digest: a changed tool starts again). */
  const [ask, setAsk] = React.useState<Record<string, boolean>>({});
  const [note, setNote] = React.useState<{ text: string; kind: "done" | "changed" } | null>(null);
  const [confirmAll, setConfirmAll] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const body = React.useRef<HTMLDivElement>(null);
  const noteRef = React.useRef<HTMLDivElement>(null);
  /** The tool whose own button was pressed: its button gets the focus back once the list is drawn again. */
  const pressed = React.useRef<string | null>(null);

  const askKey = (s: McpToolStatus) => `${s.name} ${s.current?.digest ?? ""}`;
  const asksFirst = (s: McpToolStatus) => ask[askKey(s)] ?? (s.state === "changed" || (s.approved?.confirm ?? true));

  const approve = useMutation({
    mutationFn: async ({ items }: { items: Item[]; done: string; one: string | null }) => {
      const size = review.data?.maxPerApproval || items.length;
      let approved = 0;
      let last: McpToolReview | null = null;
      try {
        for (let i = 0; i < items.length; i += size) {
          last = await api<McpToolReview>(`/v1/admin/mcp-servers/${x.id}/approve`, { method: "POST", body: { tools: items.slice(i, i + size) } });
          approved += Math.min(size, items.length - i);
        }
      } catch (err) {
        // Changed since shown: nothing more was approved; the tools are shown again as they are now.
        if (err instanceof ApiError && err.status === 409 && err.reason === "changed") return { review: await api<McpToolReview>(`/v1/admin/mcp-servers/${x.id}/tools`), changed: true, approved };
        throw err;
      }
      return { review: last!, changed: false, approved };
    },
    onSuccess: async (r, { done, one }) => {
      queryClient.setQueryData(key("mcp-servers", x.id, "tools"), r.review);
      setNote(
        r.changed
          ? {
              kind: "changed",
              text: r.approved
                ? t("{0} tools were approved. The server changed the others while you were reading: they were not approved. Check them again below.", r.approved)
                : t("The server changed these tools while you were reading: nothing was approved. Check them again below."),
            }
          : { kind: "done", text: done },
      );
      pressed.current = r.changed ? null : one;
      await queryClient.invalidateQueries({ queryKey: key("mcp-servers"), exact: true });
    },
  });

  // Once the list is drawn again: the focus goes where the person goes on, to the button of the tool just approved
  // (it took the place of the one pressed), else to the notice that says what happened.
  React.useEffect(() => {
    if (!note) return;
    const one = pressed.current;
    const row = one ? [...(body.current?.querySelectorAll<HTMLElement>("li[data-tool]") ?? [])].find((li) => li.dataset.tool === one) : null;
    const button = row?.querySelector<HTMLElement>("[data-approve]");
    (button ?? noteRef.current)?.focus();
  }, [note]);

  const r = review.data;
  const tools = r?.tools ?? [];
  // The tools the list counts as waiting (pendingTools): new or changed, and not hidden by the server's choice.
  const waiting = tools.filter((s) => (s.state === "new" || s.state === "changed") && s.allowed && s.current);
  const shown = tools.filter((s) => matches(query, s.name, s.current?.title, s.approved?.title, s.current?.description, s.approved?.description));
  const approveOne = (s: McpToolStatus) => {
    setNote(null);
    approve.mutate({
      items: [{ name: s.name, digest: s.current!.digest!, confirm: asksFirst(s) }],
      done: s.state === "approved" ? t("Saved.") : t("Approved: {0}.", visitorTitle(x, s.name, s.current)),
      one: s.name,
    });
  };
  const approveAll = () => {
    setConfirmAll(false);
    setNote(null);
    approve.mutate({
      items: waiting.map((s) => ({ name: s.name, digest: s.current!.digest!, confirm: asksFirst(s) })),
      done: t("Approved: {0} tools.", waiting.length),
      one: null,
    });
  };

  return (
    <Dialog open onOpenChange={(o) => o || approve.isPending || onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("Tools of {0}", x.title)}</DialogTitle>
          <DialogDescription>
            {sentences(
              lang,
              t("The assistant uses a tool only once a person approves it, and the AI model reads the text that was approved. A tool the server adds or changes waits here until it is approved."),
              t("The title is what visitors see in the chat, also when they are asked to confirm."),
            )}
          </DialogDescription>
        </DialogHeader>
        <div ref={body} className="flex min-w-0 flex-col gap-4">
          <div ref={noteRef} tabIndex={-1} className="outline-none">
            {note ? (
              note.kind === "done" ? (
                <p role="status" className="rounded-md bg-success-soft p-3 text-sm text-success">
                  {note.text}
                </p>
              ) : (
                <Alert variant="destructive">
                  <AlertDescription>{note.text}</AlertDescription>
                </Alert>
              )
            ) : null}
          </div>
          {approve.isError ? <ErrorNotice error={approve.error} /> : null}
          {review.isPending ? (
            <div className="flex flex-col gap-3" role="status" aria-label={t("Loading")}>
              {[0, 1].map((i) => (
                <Skeleton key={i} className="h-32 w-full" />
              ))}
            </div>
          ) : review.isError ? (
            isGone(review.error) ? (
              <p role="status">{t("The MCP server “{0}” was deleted meanwhile.", x.title)}</p>
            ) : (
              <ErrorNotice error={review.error} retry={() => void review.refetch()} />
            )
          ) : r ? (
            <>
              {r.approveBlocked === "person_only" ? (
                <Alert variant="info">
                  <AlertDescription>{t("Only a person signed in to the console as Owner or Admin can approve tools. With an admin key you can see them, not approve them.")}</AlertDescription>
                </Alert>
              ) : null}
              {r.approveBlocked === "permission" ? (
                <Alert variant="info">
                  <AlertDescription>{t("Only an Owner or Admin can approve tools. With your role you can see them, not approve them.")}</AlertDescription>
                </Alert>
              ) : null}
              {x.confirm ? null : (
                <Alert variant="warning">
                  <AlertDescription>{t("This server is set never to ask the visitor (Edit), so the setting of each tool has no effect.")}</AlertDescription>
                </Alert>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {r.canApprove && waiting.length > 1 ? (
                  <Button variant="outline" disabled={approve.isPending} onClick={() => setConfirmAll(true)}>
                    {t("Approve all {0} waiting", waiting.length)}
                  </Button>
                ) : null}
                {editServer ? (
                  <Button variant="outline" onClick={editServer}>
                    {t("Choose which tools are offered")}
                  </Button>
                ) : null}
              </div>
              {confirmAll ? (
                <Alert>
                  <AlertDescription>
                    <p>{t("Approve {0} tools as they are offered now? Each asks the visitor before each call unless you untick it in its row.", waiting.length)}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button size="sm" autoFocus onClick={approveAll}>
                        {t("Approve all")}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setConfirmAll(false)}>
                        {t("Cancel")}
                      </Button>
                    </div>
                  </AlertDescription>
                </Alert>
              ) : null}
              {tools.length >= SEARCH_FROM ? (
                <ListSearch id="mcp-tools-search" label={t("Search tools")} placeholder={t("Name, title or description")} value={query} onChange={setQuery} shown={shown.length} total={tools.length} />
              ) : null}
              {tools.length === 0 ? (
                <p className="text-muted-foreground">{t("The server lists no tools. Refresh it, or check its connection.")}</p>
              ) : shown.length === 0 ? (
                <p>{t("Nothing matches “{0}”.", query.trim())}</p>
              ) : (
                <ul className="flex flex-col gap-3" aria-label={t("Tools of {0}", x.title)}>
                  {shown.map((s) => (
                    <ToolItem
                      key={s.name}
                      server={x}
                      status={s}
                      canApprove={r.canApprove}
                      busy={approve.isPending}
                      asksFirst={asksFirst(s)}
                      setAsksFirst={(on) => setAsk((a) => ({ ...a, [askKey(s)]: on }))}
                      approve={() => approveOne(s)}
                    />
                  ))}
                </ul>
              )}
              <p className="text-sm text-muted-foreground">{plural(tools.length, "1 tool", "{0} tools")}</p>
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={approve.isPending}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ToolItem({
  server: x,
  status: s,
  canApprove,
  busy,
  asksFirst,
  setAsksFirst,
  approve,
}: {
  server: McpServer;
  status: McpToolStatus;
  canApprove: boolean;
  busy: boolean;
  asksFirst: boolean;
  setAsksFirst: (on: boolean) => void;
  approve: () => void;
}) {
  const { t, lang } = useI18n();
  const state = TOOL_STATE[s.state];
  const def = s.state === "new" ? s.current : s.approved;
  // As offered now (what an approval approves), or as approved once the server no longer offers it.
  const shownDef = s.current ?? s.approved;
  const hints: McpToolAnnotations = shownDef?.annotations ?? {};
  const can = canApprove && Boolean(s.current?.digest);
  const a = s.approved;
  const id = `mcp-tool-${s.name.replace(/[^\w-]/g, "-")}`;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border p-4" data-tool={s.name} aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={`${id}-title`} className="font-heading font-semibold break-words text-heading" dir="auto">
            {visitorTitle(x, s.name, shownDef)}
          </h3>
          <p className="text-sm break-all text-muted-foreground">
            <code className="font-mono">{s.name}</code>
            {ownTitle(shownDef) ? null : ` · ${t("The server gives no title: visitors see this one in the chat.")}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge variant={state.tone}>{t(state.label)}</Badge>
          {s.allowed ? null : <Badge variant="neutral">{t("Not offered")}</Badge>}
        </div>
      </div>
      <p className="text-sm">{sentences(lang, t(state.meaning), s.allowed ? null : t("It is not among the tools offered to assistants (Edit)."))}</p>
      {(s.current?.warnings ?? []).map((w) => (
        <p key={w} className="text-sm text-warning">
          {TOOL_WARNINGS[w] ? t(TOOL_WARNINGS[w]!) : w}
        </p>
      ))}
      {s.state === "changed" ? (
        <ChangedTable status={s} />
      ) : def?.description ? (
        <p className="text-sm break-words whitespace-pre-wrap" dir="auto">
          <Verbatim text={def.description} />
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("(no description)")}</p>
      )}
      {s.state === "changed" ? null : <InputFields schema={def?.inputSchema} heading={t("Input fields")} />}
      {/* The server's word, not checked: who can approve is told what to do with it. */}
      {hints.readOnlyHint ? (
        <p className="text-sm text-muted-foreground">
          {can
            ? t("The server says this tool only reads data. That is not checked: untick Ask the visitor before each call only once you know it changes nothing.")
            : t("The server says this tool only reads data; that is not checked.")}
        </p>
      ) : null}
      {hints.destructiveHint ? <p className="text-sm text-warning">{t("The server says this tool can delete or overwrite data.")}</p> : null}
      {a ? (
        <p className="text-sm text-muted-foreground" dir="auto">
          {sentences(
            lang,
            a.approvedBy ? t("Approved by {0} on {1}.", a.approvedBy, dateTime(lang, a.approvedAt)) : t("Approved automatically at the update of {0}.", dateTime(lang, a.approvedAt)),
            s.inUse ? (s.current?.confirm ? t("Asks the visitor before each call.") : t("Runs without asking the visitor.")) : null,
          )}
        </p>
      ) : null}
      {can ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="flex items-center gap-2">
            <Checkbox id={`${id}-ask`} checked={asksFirst} onCheckedChange={(v) => setAsksFirst(v === true)} />
            <Label variant="option" htmlFor={`${id}-ask`}>
              {t("Ask the visitor before each call")}
            </Label>
          </div>
          <Button
            data-approve=""
            variant={s.state === "approved" ? "outline" : "default"}
            size="sm"
            disabled={busy}
            aria-label={s.state === "approved" ? t("Save {0}", s.name) : t("Approve {0}", s.name)}
            onClick={approve}
          >
            {busy ? <Spinner aria-hidden="true" /> : null}
            {s.state === "approved" ? t("Save") : t("Approve")}
          </Button>
        </div>
      ) : null}
      {can && !asksFirst && !hints.readOnlyHint ? <p className="text-sm text-warning">{t("Without asking, this tool runs as soon as the assistant decides: also when it changes data.")}</p> : null}
    </li>
  );
}

/** A changed tool, field by field: as approved and as offered now, its texts as the server wrote them. */
function ChangedTable({ status: s }: { status: McpToolStatus }) {
  const { t } = useI18n();
  const value = (def: McpToolStatus["approved"] | McpToolStatus["current"], k: string) => {
    const v = (def as Record<string, unknown> | null)?.[k];
    if (v === null || v === undefined || v === "") return "—";
    return typeof v === "string" ? <Verbatim text={v} /> : JSON.stringify(v, null, 2);
  };
  return (
    <div className="flex flex-col gap-3">
      {s.changes.map((k) => (
        <div key={k} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
          <p className="font-semibold text-heading">{t(TOOL_FIELDS[k] ?? k)}</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-muted-foreground">{t("Approved")}</span>
              <div className="max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-words whitespace-pre-wrap" dir="auto">
                {value(s.approved, k)}
              </div>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-muted-foreground">{t("Offered now")}</span>
              <div className="max-h-60 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-words whitespace-pre-wrap" dir="auto">
                {value(s.current, k)}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

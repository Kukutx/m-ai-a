/**
 * Connect an MCP server, change one, or look at one with a role that only reads (views/mcp.js mcpForm). An edit is
 * sent with the revision it started from (409 `changed`: reload and keep my changes). Connecting is tried at once:
 * when it fails, the server is saved all the same, the form stays open on it and says why, and Save tries again.
 *
 * Which tools are offered: every tool of the server, or only those ticked (a new server's tools are not known until it
 * is connected: their names can be written). Whether the visitor is asked before each call is on by default; turning
 * it off for the whole server says what it means while it is off (rule 9).
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { McpServer } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldDescription, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { TriangleAlert } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords, TechnicalDetails } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { sentences } from "../../words";
import { changed, keepMyChanges, nameFromTitle, readHeaders, revisionOf } from "../actions/formState";
import { jsonProblem } from "../actions/jsonWords";
import { AreaField, fieldId, focusRefused, labelsIn, refusedOf, TextField } from "../../shell/formFields";
import { mcpBody, mcpFormOf, newMcpForm, toolChoices, type McpForm } from "./mcpForm";
import { connectProblem } from "./mcpWords";

const FORM = "mcp";

export function McpServerDialog({ server, write, onClose, onCloseAutoFocus }: { server: McpServer | null; write: boolean; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  /** The server this form changes: the one opened, or the one just saved here when connecting failed. */
  const [saved, setSaved] = React.useState<McpServer | null>(server);
  const [opened, setOpened] = React.useState<McpForm>(() => (server ? mcpFormOf(server) : newMcpForm()));
  const [form, setForm] = React.useState<McpForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(server));
  const [named, setNamed] = React.useState(server !== null);
  const [headersWrong, setHeadersWrong] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<{ why: string; raw: string | null } | null>(null);
  const [reloaded, setReloaded] = React.useState(false);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  const failedRef = React.useRef<HTMLDivElement>(null);
  const dirty = write && changed(opened, form);
  const guard = useUnsavedGuard(dirty);
  const set = (patch: Partial<McpForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: async (f: McpForm) => {
      const headers = readHeaders(f.headers);
      if (!headers.ok) throw new HeadersError(headers.why);
      if (!saved) return api<McpServer>("/v1/admin/mcp-servers", { method: "POST", body: mcpBody(f, headers.value) });
      return api<McpServer>(`/v1/admin/mcp-servers/${saved.id}`, { method: "PATCH", body: mcpBody(f, headers.value, revision) });
    },
    onSuccess: async (x) => {
      await queryClient.invalidateQueries({ queryKey: key("mcp-servers") });
      if (!x.lastError) return onClose();
      // Saved, but connecting failed: from now on this form changes that server; what was typed is what is saved.
      const now = mcpFormOf(x);
      setSaved(x);
      setRevision(revisionOf(x));
      setOpened(now);
      setForm(now);
      setNamed(true);
      setFailed(connectProblem(t, x));
    },
    onError: (err) => {
      if (err instanceof HeadersError) setHeadersWrong(jsonProblem(t, t("Headers (JSON)"), err.why));
      else setLabels(labelsIn(content.current));
    },
  });
  const refusal = save.error && !(save.error instanceof HeadersError) ? save.error : null;
  const words = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused = React.useMemo(() => {
    const m = new Map(refusedOf(words));
    if (headersWrong) m.set("headers", headersWrong);
    return m;
  }, [words, headersWrong]);
  React.useEffect(() => {
    if (headersWrong) document.getElementById(fieldId(FORM, "headers"))?.focus();
    else if (refusal) focusRefused(content.current, FORM, refused);
  }, [refusal, headersWrong]);
  React.useEffect(() => {
    if (failed) failedRef.current?.focus();
  }, [failed]);

  const reload = useMutation({
    mutationFn: () => api<McpServer>(`/v1/admin/mcp-servers/${saved!.id}`),
    onSuccess: (fresh) => {
      const now = mcpFormOf(fresh);
      setForm((mine) => keepMyChanges(opened, mine, now));
      setOpened(now);
      setSaved(fresh);
      setRevision(revisionOf(fresh));
      setReloaded(true);
      save.reset();
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending || !write) return;
    setHeadersWrong(null);
    setFailed(null);
    setReloaded(false);
    save.mutate(form);
  };
  const close = () => guard.leave(onClose);
  const nameRule = t("Lower-case letters, digits and _, starting with a letter (up to 24). Its tools are called <name>__<tool>.");
  const title = server ? (write ? t("Edit {0}", server.title) : server.title) : saved ? t("Edit {0}", saved.title) : t("Connect MCP server");

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {write ? t("The address of the service's MCP server (Streamable HTTP), and a key in the headers if it needs one.") : t("Your role can look at MCP servers, not change them.")}
            </DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form id="mcp-form" onSubmit={submit}>
              <fieldset disabled={!write} className="flex min-w-0 flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="title"
                    label={t("Label")}
                    required
                    maxLength={100}
                    autoFocus={!server}
                    placeholder={t("Helpdesk")}
                    value={form.title}
                    onChange={(title) => set(named ? { title } : { title, name: nameFromTitle(title, 24) })}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="name"
                    label={t("Name for the assistant")}
                    required
                    maxLength={24}
                    pattern="[a-z][a-z0-9_]{0,23}"
                    placeholder="helpdesk"
                    spellCheck={false}
                    autoCapitalize="none"
                    hint={named ? nameRule : sentences(lang, t("Taken from the label until you write one."), nameRule)}
                    onInvalid={(e) => e.currentTarget.setCustomValidity(e.currentTarget.validity.patternMismatch ? nameRule : "")}
                    onInput={(e) => e.currentTarget.setCustomValidity("")}
                    value={form.name}
                    onChange={(name) => {
                      setNamed(name.trim() !== "");
                      set({ name });
                    }}
                    refused={refused}
                  />
                </div>
                <TextField
                  form={FORM}
                  path="url"
                  label={t("Address (URL)")}
                  type="url"
                  required
                  maxLength={2048}
                  spellCheck={false}
                  placeholder="https://mcp.example.org/mcp"
                  value={form.url}
                  onChange={(url) => set({ url })}
                  refused={refused}
                />
                <AreaField
                  form={FORM}
                  path="headers"
                  label={t("Headers (optional)")}
                  rows={3}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder='{ "Authorization": "Bearer …" }'
                  hint={
                    saved?.headersUnreadable
                      ? t("Headers not readable: enter them again.")
                      : saved?.headerNames.length
                        ? `${t("Saved: {0}. Leave empty to keep them.", saved.headerNames.join(", "))} ${t("Stored encrypted and never shown again. Write {} to remove them.")}`
                        : t("Stored encrypted and never shown again, for example a key of the service.")
                  }
                  value={form.headers}
                  onChange={(headers) => {
                    setHeadersWrong(null);
                    set({ headers });
                  }}
                  refused={refused}
                />
                <ToolsOffered form={form} set={set} server={saved} refused={[...refused].find(([p]) => p === "allowedTools" || p.startsWith("allowedTools."))?.[1] ?? null} />
                <FieldSet>
                  <FieldLegend variant="label">{t("Before each call")}</FieldLegend>
                  <div className="flex items-start gap-2">
                    <Checkbox id={`${FORM}-confirm`} className="mt-0.5" checked={form.confirm} onCheckedChange={(v) => set({ confirm: v === true })} aria-describedby={`${FORM}-confirm-hint`} />
                    <div className="flex flex-col gap-1">
                      <Label variant="option" htmlFor={`${FORM}-confirm`}>
                        {t("Ask the visitor before each call")}
                      </Label>
                      <p id={`${FORM}-confirm-hint`} className="text-sm text-muted-foreground">
                        {t("Each tool can then be set apart under Tools, when it is approved: a tool that only reads can run without asking.")}
                      </p>
                    </div>
                  </div>
                  {form.confirm ? null : (
                    <Alert variant="warning">
                      <TriangleAlert />
                      <AlertDescription>{t("No tool of this server will ask the visitor, whatever is set for each tool: also the tools that change data. Keep this only if none of them changes anything.")}</AlertDescription>
                    </Alert>
                  )}
                </FieldSet>
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <Checkbox id={`${FORM}-requireUser`} checked={form.requireUser} onCheckedChange={(v) => set({ requireUser: v === true })} />
                    <Label variant="option" htmlFor={`${FORM}-requireUser`}>
                      {t("Signed-in visitors only")}
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox id={`${FORM}-enabled`} checked={form.enabled} onCheckedChange={(v) => set({ enabled: v === true })} />
                    <Label variant="option" htmlFor={`${FORM}-enabled`}>
                      {t("Server enabled")}
                    </Label>
                  </div>
                </div>
              </fieldset>
            </form>
          </div>
          {failed ? (
            <div ref={failedRef} tabIndex={-1} className="outline-none">
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertDescription>
                  <p>{t("Saved, but connecting failed: {0}", failed.why)}</p>
                  <TechnicalDetails text={failed.raw} />
                </AlertDescription>
              </Alert>
            </div>
          ) : null}
          {reloaded ? (
            <p role="status" className="text-sm">
              {t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}
            </p>
          ) : null}
          {refusal && words ? (
            changedMeanwhile(refusal) ? (
              <div className="flex flex-col items-start gap-2">
                <ErrorNotice error={refusal} />
                <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
                  {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Reload and keep my changes")}
                </Button>
                {reload.isError ? <ErrorNotice error={reload.error} /> : null}
              </div>
            ) : (
              <ErrorNotice error={refusal} labels={labels} />
            )
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {write ? (failed ? t("Close") : t("Cancel")) : t("Close")}
            </Button>
            {write ? (
              <Button type="submit" form="mcp-form" disabled={save.isPending}>
                {save.isPending ? <Spinner aria-hidden="true" /> : null}
                {failed ? t("Save and connect again") : saved ? t("Save") : t("Connect")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** Headers typed that are not a JSON object of texts: shown on the field, nothing is sent. */
class HeadersError extends Error {
  constructor(readonly why: "json" | "object" | "texts") {
    super(why);
  }
}

/** Which of the server's tools are offered to assistants: all of them, or those ticked (and names written). */
function ToolsOffered({ form, set, server, refused }: { form: McpForm; set: (p: Partial<McpForm>) => void; server: McpServer | null; refused: string | null }) {
  const { t } = useI18n();
  const choices = toolChoices(server);
  const id = (v: string) => `${FORM}-tools-${v}`;
  const toggle = (name: string, on: boolean) => set({ chosen: on ? [...form.chosen.filter((n) => n !== name), name] : form.chosen.filter((n) => n !== name) });
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("Tools offered to assistants")}</FieldLegend>
      <RadioGroup name="tools" value={form.tools} onValueChange={(v) => set({ tools: v as McpForm["tools"] })}>
        <div className="flex items-start gap-2">
          <RadioGroupItem id={id("all")} value="all" className="mt-0.5" aria-describedby={`${id("all")}-hint`} />
          <div className="flex flex-col gap-1">
            <Label variant="option" htmlFor={id("all")}>
              {t("Every tool of the server")}
            </Label>
            <p id={`${id("all")}-hint`} className="text-sm text-muted-foreground">
              {t("Each one is used only once a person approves it, also those the server adds later.")}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem id={id("chosen")} value="chosen" className="mt-0.5" />
          <Label variant="option" htmlFor={id("chosen")}>
            {t("Only the tools chosen here")}
          </Label>
        </div>
      </RadioGroup>
      {form.tools === "chosen" ? (
        <div className="flex flex-col gap-3 ps-6">
          {choices.length ? (
            <div className="flex flex-col gap-2" role="group" aria-label={t("Tools offered to assistants")}>
              {choices.map((c) => (
                <div key={c.name} className="flex items-start gap-2">
                  <Checkbox id={id(`one-${c.name}`)} className="mt-0.5" checked={form.chosen.includes(c.name)} onCheckedChange={(v) => toggle(c.name, v === true)} />
                  <Label variant="option" htmlFor={id(`one-${c.name}`)}>
                    <span className="break-all">
                      <code className="font-mono">{c.name}</code>
                      {c.title?.trim() ? <span className="text-muted-foreground"> · {c.title}</span> : null}
                      {c.listed ? null : <span className="text-muted-foreground"> · {t("not listed by the server now")}</span>}
                    </span>
                  </Label>
                </div>
              ))}
            </div>
          ) : (
            <FieldDescription>{t("The server's tools are listed here once it is connected. Until then, write their names.")}</FieldDescription>
          )}
          <TextField
            form={FORM}
            path="allowedTools"
            label={choices.length ? t("Other tool names (optional)") : t("Tool names (optional)")}
            spellCheck={false}
            autoCapitalize="none"
            placeholder="create_ticket, get_ticket"
            hint={t("Comma-separated: tools the server does not list yet.")}
            value={form.other}
            onChange={(other) => set({ other })}
            refused={refused ? new Map([["allowedTools", refused]]) : undefined}
          />
          {!form.chosen.length && !form.other.trim() ? <p className="text-sm text-warning">{t("No tool chosen: assistants use none of this server's tools.")}</p> : null}
        </div>
      ) : null}
    </FieldSet>
  );
}

/**
 * Add an action, change one, or look at one with a role that only reads (views/actions.js actionForm). An edit is
 * sent with the revision it started from: a save someone else's save overtook (409 `changed`) keeps what was typed
 * and offers to reload the action with this person's changes put back on it.
 *
 * Whether the visitor is asked before each call (rule 9) is a choice of two, each saying what it does: a new action
 * asks when its method can change data, and the choice follows the method until the person picks one. Running an
 * action that writes without asking is allowed, and the form says what that means while it is chosen.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Action } from "@m-ai-a/protocol";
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
import { changedMeanwhile, ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { AreaField, fieldId, focusRefused, labelsIn, refusedOf, SelectField, TextField } from "../../shell/formFields";
import { actionBody, actionFormOf, METHODS, newActionForm, readActionJson, withMethod, writes, writesUnasked, type ActionForm, type Method } from "./actionForm";
import { changed, keepMyChanges, nameFromTitle, revisionOf } from "./formState";
import { jsonProblem } from "./jsonWords";

const FORM = "action";

export function ActionDialog({ action, write, onClose, onCloseAutoFocus }: { action: Action | null; write: boolean; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [opened, setOpened] = React.useState<ActionForm>(() => (action ? actionFormOf(action) : newActionForm(t("Order number"))));
  const [form, setForm] = React.useState<ActionForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(action));
  /** The person chose whether the visitor is asked, in this form: the method no longer moves it. */
  const [picked, setPicked] = React.useState(false);
  /** The person wrote a tool name: the label no longer gives it. */
  const [named, setNamed] = React.useState(action !== null);
  /** The method moved the choice just now: said once, where the choice is. */
  const [moved, setMoved] = React.useState<"ask" | "run" | null>(null);
  const [jsonWrong, setJsonWrong] = React.useState<{ field: "parameters" | "headers"; text: string } | null>(null);
  const [reloaded, setReloaded] = React.useState(false);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  const dirty = write && changed(opened, form);
  const guard = useUnsavedGuard(dirty);
  const set = (patch: Partial<ActionForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: async (f: ActionForm) => {
      const read = readActionJson(f);
      if (!read.ok) throw new JsonError(read.field, read.why);
      if (!action) return api<Action>("/v1/admin/actions", { method: "POST", body: actionBody(f, read) });
      return api<Action>(`/v1/admin/actions/${action.id}`, { method: "PATCH", body: actionBody(f, read, revision) });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key("actions") });
      onClose();
    },
    onError: (err) => {
      if (err instanceof JsonError) {
        const label = err.field === "parameters" ? t("Parameters (JSON Schema)") : t("Headers (JSON)");
        setJsonWrong({ field: err.field, text: jsonProblem(t, label, err.why) });
      } else setLabels(labelsIn(content.current));
    },
  });
  const refusal = save.error && !(save.error instanceof JsonError) ? save.error : null;
  const words = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused = React.useMemo(() => {
    const m = new Map(refusedOf(words));
    if (jsonWrong) m.set(jsonWrong.field, jsonWrong.text);
    return m;
  }, [words, jsonWrong]);

  // Once a save ends refused, the first value refused takes the focus and reads its sentence.
  React.useEffect(() => {
    if (jsonWrong) document.getElementById(fieldId(FORM, jsonWrong.field))?.focus();
    else if (refusal) focusRefused(content.current, FORM, refused);
    // Only when a save ends refused, not while the person types.
  }, [refusal, jsonWrong]);

  // Someone else saved this action meanwhile: read it again and put this person's changes back on it.
  const reload = useMutation({
    mutationFn: () => api<Action>(`/v1/admin/actions/${action!.id}`),
    onSuccess: (fresh) => {
      const now = actionFormOf(fresh);
      setForm((mine) => keepMyChanges(opened, mine, now));
      setOpened(now);
      setRevision(revisionOf(fresh));
      setReloaded(true);
      save.reset();
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending || !write) return;
    setJsonWrong(null);
    setReloaded(false);
    save.mutate(form);
  };
  const close = () => guard.leave(onClose);
  const nameRule = t("Letters, digits, _ and -, starting with a letter (up to 64), for example get_order_status.");
  const w = writes(form.method);
  const title = action ? (write ? t("Edit {0}", action.title) : action.title) : t("New action");

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {write ? t("The assistant calls this address with the values it collects in the chat.") : t("Your role can look at actions, not change them.")}
            </DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form id="action-form" onSubmit={submit}>
              <fieldset disabled={!write} className="flex min-w-0 flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="title"
                    label={t("Label")}
                    required
                    maxLength={100}
                    autoFocus={!action}
                    placeholder={t("Checking your order")}
                    hint={t("Visitors see it in the chat while it runs, and when they are asked to allow it.")}
                    value={form.title}
                    onChange={(title) => set(named ? { title } : { title, name: nameFromTitle(title, 64) })}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="name"
                    label={t("Tool name")}
                    required
                    maxLength={64}
                    pattern="[a-zA-Z][a-zA-Z0-9_\-]{0,63}"
                    placeholder="get_order_status"
                    spellCheck={false}
                    autoCapitalize="none"
                    hint={named ? nameRule : `${t("Taken from the label until you write one.")} ${nameRule}`}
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
                <AreaField
                  form={FORM}
                  path="description"
                  label={t("When to use it")}
                  required
                  rows={3}
                  maxLength={2000}
                  dir="auto"
                  placeholder={t("When the model should use it, and what it returns.")}
                  hint={t("The AI model reads this to decide when to call the action: be specific.")}
                  value={form.description}
                  onChange={(description) => set({ description })}
                  refused={refused}
                />
                <div className="grid gap-5 sm:grid-cols-2">
                  <SelectField
                    form={FORM}
                    path="method"
                    label={t("Method")}
                    value={form.method}
                    onChange={(m: Method) => {
                      const next = withMethod(form, m, picked);
                      setMoved(next.confirm === form.confirm ? null : next.confirm ? "ask" : "run");
                      setForm(next);
                    }}
                    options={METHODS.map((m) => [m, m] as const)}
                    hint={t("GET only reads. POST, PUT, PATCH and DELETE can change data.")}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="timeoutMs"
                    label={t("Timeout (seconds)")}
                    type="number"
                    inputMode="decimal"
                    required
                    min={1}
                    max={30}
                    step="any"
                    hint={w ? t("From 1 to 30. A call that gets no answer in time may have changed data all the same: the assistant tells the visitor it is not known, and does not send it again.") : t("From 1 to 30.")}
                    value={form.timeout}
                    onChange={(timeout) => set({ timeout })}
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
                  placeholder="https://api.example.org/orders/{orderId}"
                  hint={t("{name} takes the value of that argument. The other arguments go in the query string (GET, DELETE) or in a JSON body.")}
                  value={form.url}
                  onChange={(url) => set({ url })}
                  refused={refused}
                />
                <AreaField
                  form={FORM}
                  path="parameters"
                  label={t("Parameters (JSON Schema)")}
                  rows={8}
                  spellCheck={false}
                  hint={t("The values the assistant collects before calling: their names, types and what each one is.")}
                  value={form.parameters}
                  onChange={(parameters) => {
                    if (jsonWrong?.field === "parameters") setJsonWrong(null);
                    set({ parameters });
                  }}
                  refused={refused}
                />
                <AreaField
                  form={FORM}
                  path="headers"
                  label={t("Headers (JSON)")}
                  rows={3}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={action?.headerNames.length ? t("Saved: {0}. Leave empty to keep them.", action.headerNames.join(", ")) : '{ "Authorization": "Bearer …" }'}
                  hint={
                    action?.headersUnreadable
                      ? t("Headers not readable: enter them again.")
                      : action?.headerNames.length
                        ? t("Stored encrypted and never shown again. Write {} to remove them.")
                        : t("Stored encrypted and never shown again, for example a key of the service.")
                  }
                  value={form.headers}
                  onChange={(headers) => {
                    if (jsonWrong?.field === "headers") setJsonWrong(null);
                    set({ headers });
                  }}
                  refused={refused}
                />
                <AskFirst
                  form={form}
                  follows={!picked && !action}
                  moved={moved}
                  pick={(confirm) => {
                    setPicked(true);
                    setMoved(null);
                    set({ confirm });
                  }}
                  writesNow={w}
                />
                <div className="flex flex-col gap-3">
                  <div className="flex items-start gap-2">
                    <Checkbox id={`${FORM}-requireUser`} className="mt-0.5" checked={form.requireUser} onCheckedChange={(v) => set({ requireUser: v === true })} aria-describedby={`${FORM}-requireUser-hint`} />
                    <div className="flex flex-col gap-1">
                      <Label variant="option" htmlFor={`${FORM}-requireUser`}>
                        {t("Signed-in visitors only")}
                      </Label>
                      <p id={`${FORM}-requireUser-hint`} className="text-sm text-muted-foreground">
                        {t("Others do not get this action; the service receives who is signed in (GA-User-* headers).")}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox id={`${FORM}-enabled`} checked={form.enabled} onCheckedChange={(v) => set({ enabled: v === true })} />
                    <Label variant="option" htmlFor={`${FORM}-enabled`}>
                      {t("Action enabled")}
                    </Label>
                  </div>
                </div>
              </fieldset>
            </form>
          </div>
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
              {write ? t("Cancel") : t("Close")}
            </Button>
            {write ? (
              <Button type="submit" form="action-form" disabled={save.isPending}>
                {save.isPending ? <Spinner aria-hidden="true" /> : null}
                {action ? t("Save") : t("Create")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** A JSON field that cannot be sent: shown on the field, nothing is sent. */
class JsonError extends Error {
  constructor(
    readonly field: "parameters" | "headers",
    readonly why: "json" | "object" | "texts",
  ) {
    super(why);
  }
}

/**
 * Whether the visitor is asked before each call: two choices, each saying what it does. While the action can change
 * data and runs without asking, a warning says so. `follows`: a new action's choice still follows the method (the hint
 * says so); `moved`: the method just moved it, said once.
 */
function AskFirst({ form, follows, moved, pick, writesNow }: { form: ActionForm; follows: boolean; moved: "ask" | "run" | null; pick: (confirm: boolean) => void; writesNow: boolean }) {
  const { t } = useI18n();
  const id = (v: string) => `${FORM}-confirm-${v}`;
  const movedText = moved === "ask" ? t("Now asks the visitor first: {0} can change data.", form.method) : moved === "run" ? t("Now runs without asking: GET only reads.") : null;
  return (
    <FieldSet>
      <FieldLegend variant="label">{t("Before each call")}</FieldLegend>
      <RadioGroup name="confirm" value={form.confirm ? "ask" : "run"} onValueChange={(v) => pick(v === "ask")}>
        <div className="flex items-start gap-2">
          <RadioGroupItem id={id("ask")} value="ask" className="mt-0.5" aria-describedby={`${id("ask")}-hint`} />
          <div className="flex flex-col gap-1">
            <Label variant="option" htmlFor={id("ask")}>
              {t("Ask the visitor before each call")}
            </Label>
            <p id={`${id("ask")}-hint`} className="text-sm text-muted-foreground">
              {t("The chat shows what is about to be done, and nothing is sent until the visitor allows it. Each OK allows that one call only.")}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem id={id("run")} value="run" className="mt-0.5" aria-describedby={`${id("run")}-hint`} />
          <div className="flex flex-col gap-1">
            <Label variant="option" htmlFor={id("run")}>
              {t("Call without asking")}
            </Label>
            <p id={`${id("run")}-hint`} className="text-sm text-muted-foreground">
              {writesNow ? t("Only for a call that changes nothing, such as a search sent with POST.") : t("For a request that only reads, such as the status of an order.")}
            </p>
          </div>
        </div>
      </RadioGroup>
      {movedText ? <FieldDescription>{movedText}</FieldDescription> : follows ? <FieldDescription>{t("Follows the method until you choose: asks first when the method can change data.")}</FieldDescription> : null}
      {/* Said to screen readers when the method moves the choice (out of the flow: it adds no gap). */}
      <p role="status" className="sr-only">
        {movedText}
      </p>
      {writesUnasked(form) ? (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertDescription>
            {t("This action uses {0}, which can change data, and will run without the visitor's OK. Keep this only if the call changes nothing.", form.method)}
          </AlertDescription>
        </Alert>
      ) : null}
    </FieldSet>
  );
}

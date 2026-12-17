/**
 * Connect a model, or change one (views/models.js modelForm), in four parts a person reads in order: which service,
 * how this server reaches it (with «Test the connection» and its result in words), what it answers for, and where the
 * data goes (worked out from the address while it is typed, or set by hand). The key is never shown again: left
 * empty, the saved one stays. A save someone else's save overtook (409 `changed`) keeps what was typed and offers to
 * read the model again with this person's changes put back on it.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ModelConnection, ModelLocation } from "@m-ai-a/protocol";
import { Alert, AlertDescription } from "@m-ai-a/ui/components/alert";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Input } from "@m-ai-a/ui/components/input";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { Switch } from "@m-ai-a/ui/components/switch";
import { useI18n } from "@m-ai-a/ui/i18n";
import { Info } from "lucide-react";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { fieldId, focusRefused, labelsIn, refusedOf, SelectField, TextField, type Refused } from "../knowledge/fields";
import {
  aliasChoices,
  changed,
  chosenAliases,
  formOf,
  keepMyChanges,
  locationQuery,
  newForm,
  patchBody,
  privateBlocked,
  probeBody,
  revisionOf,
  saveBody,
  withPreset,
  type ConnectionForm,
} from "./connectionForm";
import { aboutBedrock, aliasInfo, aliasName, markingLabel, PRESETS, presetById, presetLabel, regionOption, type PresetId, type TestResult } from "./modelWords";
import { Place } from "./Place";
import { TestOutcome, TestRunning } from "./TestResult";

const FORM = "model";
const MIN_CONTEXT = 1024;
const MAX_CONTEXT = 10_000_000;
const MAX_PRICE = 1_000_000;

export interface Saved {
  connection: ModelConnection;
  /** The region set by hand went back to automatic: the address or the model changed. */
  regionReset: boolean;
}

export function ConnectionDialog({
  connection,
  aliasesInUse,
  markings,
  onClose,
  onSaved,
  onCloseAutoFocus,
}: {
  connection: ModelConnection | null;
  aliasesInUse: readonly string[];
  markings: readonly string[];
  onClose: () => void;
  onSaved: (s: Saved) => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const editing = connection !== null;
  const [opened, setOpened] = React.useState<ConnectionForm>(() => (connection ? formOf(connection) : newForm(t)));
  const [form, setForm] = React.useState<ConnectionForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(connection));
  const [reloaded, setReloaded] = React.useState(false);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [aliasProblem, setAliasProblem] = React.useState<string | null>(null);
  const content = React.useRef<HTMLDivElement>(null);
  const dirty = changed(opened, form);
  const guard = useUnsavedGuard(dirty);
  const preset = presetById(form.preset);
  const claude = preset.provider === "anthropic";
  const set = (patch: Partial<ConnectionForm>) => setForm((f) => ({ ...f, ...patch }));

  // Where a model with these details sends the data, by the server's own rule; the last answer holds meanwhile.
  const [place, setPlace] = React.useState<ModelLocation>(() => ({ location: connection?.location ?? "external", ...(connection?.regionAuto && connection.region ? { region: connection.region } : {}) }));
  const asked = locationQuery(form);
  React.useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api<ModelLocation>(`/v1/admin/model-connections/location?${asked}`)
        .then((next) => live && setPlace(next))
        .catch(() => live && setPlace({ location: "external" }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [asked]);
  const outside = place.location !== "network";
  const blocked = privateBlocked(form, outside);

  // The names a person may pick from: the kind's own, or those the server listed.
  const [listed, setListed] = React.useState<{ at: string; models: string[] } | null>(null);
  const target = JSON.stringify(probeBody(form, connection?.id ?? null));
  // The list does not depend on the model typed (it fills the field when empty).
  const listAt = JSON.stringify(probeBody({ ...form, model: "" }, connection?.id ?? null));
  const suggestions = listed && listed.at === listAt ? listed.models : (preset.models ?? []);
  const bedrock = aboutBedrock(preset, form.baseUrl, form.model);

  // A test or a list is about the details it was asked with: once they change, its result goes.
  const test = useMutation({
    mutationFn: (at: string) => api<TestResult>("/v1/admin/model-connections/test", { method: "POST", body: JSON.parse(at) }),
  });
  const load = useMutation({
    mutationFn: (at: string) => api<{ models: string[] }>("/v1/admin/model-connections/models", { method: "POST", body: JSON.parse(at) }),
    onSuccess: (r, at) => {
      setListed({ at, models: r.models });
      const first = r.models[0];
      if (first) setForm((f) => (f.model.trim() ? f : { ...f, model: first }));
    },
  });
  const tested = test.variables === target;
  const loaded = load.variables === listAt;

  const save = useMutation({
    mutationFn: async (f: ConnectionForm) => {
      if (!connection) return api<ModelConnection>("/v1/admin/model-connections", { method: "POST", body: saveBody(f, outside) });
      return api<ModelConnection>(`/v1/admin/model-connections/${connection.id}`, { method: "PATCH", body: patchBody(f, outside, revision) });
    },
    onSuccess: (saved, f) => {
      const regionReset = connection?.regionAuto === false && (f.region || null) === connection.region && saved.regionAuto === true;
      guard.allowNextMove();
      onSaved({ connection: saved, regionReset });
    },
    onError: () => setLabels(labelsIn(content.current)),
  });
  const refusal = save.error;
  const words = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused: Refused = refusedOf(words);

  // Once the refused values are marked, the first one takes focus and reads its sentence.
  React.useEffect(() => {
    if (refusal) focusRefused(content.current, FORM, refused);
    // Only when a save ends refused, not while the person types.
  }, [refusal]);

  // Someone else saved this model meanwhile: read it again and put this person's changes back on it.
  const reload = useMutation({
    mutationFn: async () => {
      const all = await api<ModelConnection[]>("/v1/admin/model-connections");
      await queryClient.invalidateQueries({ queryKey: key("model-connections") });
      const fresh = all.find((c) => c.id === connection!.id);
      if (!fresh) throw new GoneError();
      return fresh;
    },
    onSuccess: (fresh) => {
      const now = formOf(fresh);
      setForm((mine) => keepMyChanges(opened, mine, now));
      setOpened(now);
      setRevision(revisionOf(fresh));
      setReloaded(true);
      save.reset();
    },
  });

  const check = (id: string) => {
    const el = document.getElementById(fieldId(FORM, id)) as HTMLInputElement | null;
    if (el && !el.checkValidity()) {
      el.reportValidity();
      el.focus();
      return false;
    }
    return true;
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    const { aliases, otherWrong } = chosenAliases(form);
    if (otherWrong) {
      setAliasProblem(t("Lowercase letters, digits, - and _, starting with a letter (up to 32), for example support."));
      document.getElementById(fieldId(FORM, "other-alias"))?.focus();
      return;
    }
    if (!aliases.filter((a) => a !== "private" || !blocked).length) {
      setAliasProblem(t("Choose at least one type for this model."));
      document.getElementById(fieldId(FORM, "aliases-standard"))?.focus();
      return;
    }
    setAliasProblem(null);
    setReloaded(false);
    save.mutate(form);
  };

  const runTest = () => {
    if (!check("baseUrl") || !check("model")) return;
    test.mutate(target);
  };

  const close = () => guard.leave(onClose);
  const choices = aliasChoices(aliasesInUse, connection?.aliases);
  const keyHint = connection?.apiKeyUnreadable ? (
    <span className="text-destructive">{t("Key not readable: enter it again.")}</span>
  ) : connection?.hasApiKey ? (
    t("A key is saved (…{0}). Leave empty to keep it.", connection.apiKeyHint ?? "••••")
  ) : preset.key === "none" ? (
    t("Not needed for this server.")
  ) : preset.key === "required" ? (
    t("Not shown again after saving.")
  ) : (
    t("Only if the server asks for one. Stored encrypted.")
  );
  const urlHint = preset.url
    ? t("AWS Bedrock's address in the AWS Region you call, ending in /anthropic, for example {0}.", preset.url)
    : preset.gateway
      ? t("Leave empty for Anthropic's API. Only for a gateway or proxy in front of it.")
      : t("Where the server answers the OpenAI-style API, usually ending in /v1.");
  const modelHint = preset.url
    ? t("The inference profile id, for example {0}. A profile starting with eu. keeps the data in the EU.", preset.example)
    : t("The model's name on that server, for example {0}.", preset.example);
  const auto = place.region ? t("Automatic: {0}", regionOption(t, place.region)) : t("Automatic");
  const markingIds = [...new Set([...markings, ...(form.outputMarking ? [form.outputMarking] : [])])];

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{connection ? t("Edit {0}", connection.name) : t("Connect a model")}</DialogTitle>
            <DialogDescription>
              {connection ? t("Changes apply to the next answers.") : t("A model your organisation uses with its own key, or a model server it runs itself.")}
            </DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form id="model-form" className="flex flex-col gap-7" onSubmit={submit}>
              <FieldSet className="gap-4">
                <FieldLegend>{t("The service")}</FieldLegend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField<PresetId>
                    form={FORM}
                    path="provider"
                    label={t("Kind of server")}
                    value={form.preset}
                    onChange={(id) => setForm((f) => withPreset(t, f, id))}
                    options={PRESETS.map((p) => [p.id, presetLabel(t, p)] as const)}
                    hint={t(preset.about)}
                    autoFocus={!editing}
                    refused={refused}
                  />
                  <TextField form={FORM} path="name" label={t("Name")} required maxLength={100} autoComplete="off" value={form.name} onChange={(name) => set({ name })} hint={t("How this model is called in the console.")} refused={refused} />
                </div>
              </FieldSet>

              <FieldSet className="gap-4">
                <FieldLegend>{t("How this server reaches it")}</FieldLegend>
                <TextField
                  form={FORM}
                  path="baseUrl"
                  label={preset.gateway ? t("Server address (optional)") : t("Server address (base URL)")}
                  type="url"
                  required={Boolean(preset.url) || !claude}
                  maxLength={2048}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={preset.url ?? (preset.gateway ? "https://api.anthropic.com" : "https://…/v1")}
                  value={form.baseUrl}
                  onChange={(baseUrl) => set({ baseUrl })}
                  hint={urlHint}
                  refused={refused}
                />
                {preset.local ? (
                  <Alert variant="info">
                    <Info />
                    <AlertDescription>
                      {t(
                        "The address must be reachable from the server, not from your browser. If the server runs in Docker, localhost is the container itself: use the host's address or the service name. Addresses on a private network (such as 192.168.… or localhost) work only if whoever manages the server has allowed them.",
                      )}
                    </AlertDescription>
                  </Alert>
                ) : null}
                <TextField
                  form={FORM}
                  path="apiKey"
                  label={t("API key")}
                  type="password"
                  maxLength={4096}
                  // A service's key, never the person's own password: no browser fills or saves it.
                  autoComplete="new-password"
                  spellCheck={false}
                  autoCapitalize="off"
                  data-1p-ignore=""
                  data-lpignore="true"
                  data-bwignore=""
                  data-form-type="other"
                  value={form.apiKey}
                  onChange={(apiKey) => set({ apiKey })}
                  hint={keyHint}
                  refused={refused}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="model"
                    label={t("Model")}
                    required
                    maxLength={200}
                    autoComplete="off"
                    spellCheck={false}
                    list="model-names"
                    value={form.model}
                    onChange={(model) => set({ model })}
                    hint={modelHint}
                    refused={refused}
                  />
                  {claude ? null : (
                    <TextField
                      form={FORM}
                      path="contextTokens"
                      label={t("Context window (tokens)")}
                      type="number"
                      inputMode="numeric"
                      min={MIN_CONTEXT}
                      max={MAX_CONTEXT}
                      step={1}
                      value={form.contextTokens}
                      onChange={(contextTokens) => set({ contextTokens })}
                      hint={t("Only for small local models: long files are cut to fit. Leave empty otherwise (from 1,024 tokens).")}
                      refused={refused}
                    />
                  )}
                </div>
                <datalist id="model-names">
                  {suggestions.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <div className="flex flex-wrap gap-2">
                  {preset.noList ? null : (
                    <Button type="button" variant="outline" disabled={load.isPending} onClick={() => check("baseUrl") && load.mutate(listAt)}>
                      {load.isPending ? <Spinner aria-hidden="true" /> : null}
                      {t("Load the server's models")}
                    </Button>
                  )}
                  <Button type="button" variant="outline" disabled={test.isPending} onClick={runTest}>
                    {test.isPending ? <Spinner aria-hidden="true" /> : null}
                    {t("Test the connection")}
                  </Button>
                </div>
                <div role="status" aria-live="polite" className="empty:hidden">
                  {test.isPending && tested ? (
                    <TestRunning />
                  ) : tested && (test.data || test.error) ? (
                    <TestOutcome result={test.data} error={test.error} bedrock={bedrock} />
                  ) : loaded && load.data ? (
                    <Alert variant={load.data.models.length ? "info" : "default"}>
                      <Info />
                      <AlertDescription>
                        {load.data.models.length
                          ? load.data.models.length === 1
                            ? t("{0} model found: pick it in the Model field.", load.data.models.length)
                            : t("{0} models found: pick one in the Model field.", load.data.models.length)
                          : t("The server lists no models.")}
                      </AlertDescription>
                    </Alert>
                  ) : loaded && load.error ? (
                    <TestOutcome error={load.error} bedrock={bedrock} />
                  ) : null}
                </div>
              </FieldSet>

              <FieldSet className="gap-3">
                <FieldLegend>{t("Answers for these types")}</FieldLegend>
                <FieldDescription>{t("Assistants choose a type of work; the models of that type answer them, in the order below on the page.")}</FieldDescription>
                <div className="grid gap-3 sm:grid-cols-2">
                  {choices.map((a) => {
                    const off = a === "private" && blocked;
                    const id = fieldId(FORM, `aliases-${a}`);
                    const info = aliasInfo(t, a);
                    return (
                      <div key={a} className="flex items-start gap-2.5">
                        <Checkbox
                          id={id}
                          className="mt-0.5 pointer-coarse:size-5"
                          checked={!off && form.aliases.includes(a)}
                          disabled={off}
                          aria-describedby={info ? `${id}-info` : undefined}
                          onCheckedChange={(v) => set({ aliases: v === true ? [...form.aliases, a] : form.aliases.filter((x) => x !== a) })}
                        />
                        <div className="flex flex-col gap-0.5">
                          <Label variant="option" htmlFor={id} className="font-medium">
                            {aliasName(t, a)}
                          </Label>
                          {info ? (
                            <span id={`${id}-info`} className="text-sm text-muted-foreground">
                              {info}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Field className="sm:max-w-sm" data-invalid={aliasProblem ? true : undefined}>
                  <FieldLabel htmlFor={fieldId(FORM, "other-alias")}>{t("Another type")}</FieldLabel>
                  <Input
                    id={fieldId(FORM, "other-alias")}
                    maxLength={32}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="support"
                    value={form.other}
                    aria-describedby={`${fieldId(FORM, "other-alias")}-hint${aliasProblem ? ` ${fieldId(FORM, "other-alias")}-error` : ""}`}
                    aria-invalid={aliasProblem ? true : undefined}
                    onChange={(e) => set({ other: e.target.value })}
                  />
                  <FieldDescription id={`${fieldId(FORM, "other-alias")}-hint`}>
                    {t("For assistants that should use this model only. Lowercase letters, digits, - and _, for example support.")}
                  </FieldDescription>
                </Field>
                {aliasProblem ? (
                  <FieldError id={`${fieldId(FORM, "other-alias")}-error`}>{aliasProblem}</FieldError>
                ) : null}
                {blocked ? <p className="text-sm text-muted-foreground">{t("Private: a service outside your network answers only when it is approved for confidential data (below).")}</p> : null}
                {outside ? (
                  <div className="flex items-start gap-2.5">
                    <Checkbox id={fieldId(FORM, "trustedPrivate")} className="mt-0.5 pointer-coarse:size-5" checked={form.trusted} aria-describedby={`${fieldId(FORM, "trustedPrivate")}-hint`} onCheckedChange={(v) => set({ trusted: v === true })} />
                    <div className="flex flex-col gap-0.5">
                      <Label variant="option" htmlFor={fieldId(FORM, "trustedPrivate")} className="font-medium">
                        {t("Approved for confidential data")}
                      </Label>
                      <span id={`${fieldId(FORM, "trustedPrivate")}-hint`} className="text-sm text-muted-foreground">
                        {t("Only with your data protection officer's approval.")} {t("For services outside your network: it lets this model answer for Private. The change is recorded in the audit log.")}
                      </span>
                    </div>
                  </div>
                ) : null}
              </FieldSet>

              <FieldSet className="gap-3">
                <FieldLegend>{t("Where the data goes")}</FieldLegend>
                <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
                  <span className="text-sm text-muted-foreground">{t("With these details:")}</span>
                  <Place of={{ ...place, trustedPrivate: outside && form.trusted, region: form.region || place.region }} explain />
                </div>
                <SelectField<"" | "eu" | "non_eu" | "unknown">
                  form={FORM}
                  path="region"
                  label={t("Where it processes the data")}
                  className="sm:max-w-sm"
                  value={form.region}
                  onChange={(region) => set({ region })}
                  options={[["", auto], ["eu", regionOption(t, "eu")], ["non_eu", regionOption(t, "non_eu")], ["unknown", regionOption(t, "unknown")]]}
                  hint={t("Automatic: worked out from the model's address. Choose a value only when the provider's contract says otherwise.")}
                  refused={refused}
                />
              </FieldSet>

              <FieldSet className="gap-4">
                <FieldLegend>{t("More details")}</FieldLegend>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="inputPricePerMillion"
                    label={t("Price per million input tokens")}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_PRICE}
                    step="any"
                    value={form.inPrice}
                    onChange={(inPrice) => set({ inPrice })}
                    hint={t("To estimate costs.")}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="outputPricePerMillion"
                    label={t("Price per million output tokens")}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={MAX_PRICE}
                    step="any"
                    value={form.outPrice}
                    onChange={(outPrice) => set({ outPrice })}
                    hint={t("To estimate costs.")}
                    refused={refused}
                  />
                  <SelectField<string>
                    form={FORM}
                    path="outputMarking"
                    label={t("How answers are marked as AI-generated")}
                    value={form.outputMarking}
                    onChange={(outputMarking) => set({ outputMarking })}
                    options={[["", markingLabel(t, null)], ...markingIds.map((id) => [id, markingLabel(t, id)] as const)]}
                    hint={t("As the provider states it. The AI Act asks for a machine-readable mark on generated answers: the readiness check tells you when it is missing.")}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="availableUntil"
                    label={t("Available until (optional)")}
                    type="date"
                    value={form.availableUntil}
                    onChange={(availableUntil) => set({ availableUntil })}
                    hint={t("The last day the model or its key can be used. You are warned before that day.")}
                    refused={refused}
                  />
                </div>
                {claude ? null : (
                  <div className="flex items-start gap-2.5">
                    <Checkbox id={fieldId(FORM, "vision")} className="mt-0.5 pointer-coarse:size-5" checked={form.vision} onCheckedChange={(v) => set({ vision: v === true })} />
                    <Label variant="option" htmlFor={fieldId(FORM, "vision")}>
                      {t("The model can see images (visitors may attach screenshots)")}
                    </Label>
                  </div>
                )}
              </FieldSet>

              <div className="flex items-start gap-3 rounded-lg border bg-card p-3">
                <Switch id={fieldId(FORM, "enabled")} className="mt-0.5" checked={form.enabled} aria-describedby={`${fieldId(FORM, "enabled")}-hint`} onCheckedChange={(enabled) => set({ enabled })} />
                <div className="flex flex-col gap-0.5">
                  <Label variant="option" htmlFor={fieldId(FORM, "enabled")} className="font-medium">
                    {t("Use this model")}
                  </Label>
                  <span id={`${fieldId(FORM, "enabled")}-hint`} className="text-sm text-muted-foreground">
                    {t("When off, the next model in the order answers.")}
                  </span>
                </div>
              </div>
            </form>
          </div>
          {reloaded ? (
            <p role="status" className="text-sm">
              {t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}
            </p>
          ) : null}
          {refusal && words ? (
            changedMeanwhile(refusal) && connection ? (
              <div className="flex flex-col items-start gap-2">
                <ErrorNotice error={refusal} />
                <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
                  {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Reload and keep my changes")}
                </Button>
                {reload.isError ? (
                  reload.error instanceof GoneError ? (
                    <Alert variant="destructive">
                      <AlertDescription>{t("This model was disconnected meanwhile. Close this window to see the list as it is now.")}</AlertDescription>
                    </Alert>
                  ) : (
                    <ErrorNotice error={reload.error} />
                  )
                ) : null}
              </div>
            ) : (
              <ErrorNotice error={refusal} labels={labels} />
            )
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="model-form" disabled={save.isPending}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {connection ? t("Save") : t("Connect")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** The model was disconnected while the form was open. */
class GoneError extends Error {}

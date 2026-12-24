/**
 * Add a source, or change one (views/knowledge.js sourceForm and sourceEdit). C07: the address first, with the name
 * taken from it until the person writes one; who may read it as a choice of everyone, anyone signed in or only these
 * groups; the update interval in words. A save someone else's save overtook (409 `changed`) keeps what was
 * typed and offers to reload the source with this person's changes put back on it.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SOURCE_DESCRIPTION_MAX, SOURCE_MAX_PAGES, type KnowledgeSource } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { FieldLegend, FieldSet } from "@m-ai-a/ui/components/field";
import { Label } from "@m-ai-a/ui/components/label";
import { RadioGroup, RadioGroupItem } from "@m-ai-a/ui/components/radio-group";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { msg, useI18n } from "@m-ai-a/ui/i18n";
import { intoView } from "../../inView";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { LongText } from "../../shell/LongText";
import { useUnsavedGuard } from "../../shell/unsaved";
import { useKnowledgeRights } from "./rights";
import { ANSWERS_FIRST } from "./answers/words";
import { Advanced, FORM_STACK, FormRow, Note } from "../../shell/form";
import { AreaField, fieldId, focusRefused, labelsIn, refusedOf, SelectField, TextField, type Refused } from "../../shell/formFields";
import { ApiAdvanced, ApiSettings, FeedAdvanced, FeedSettings, isBasicPath } from "./SourceSettings";
import {
  changed,
  createBody,
  keepMyChanges,
  newSourceForm,
  parseHeaders,
  patchBody,
  revisionOf,
  sourceFormOf,
  withType,
  type Sizing,
  type SourceForm,
} from "./sourceForm";
import { isFeed, isPushed, nameFromAddress, readsWithHeaders, SOURCE_TYPES, syncChoices, type SourceType } from "./sourceWords";

const FORM = "source";

export function SourceDialog({
  source,
  onClose,
  onCreated,
  onCloseAutoFocus,
}: {
  source: KnowledgeSource | null;
  onClose: () => void;
  onCreated: (s: KnowledgeSource) => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const rights = useKnowledgeRights();
  const editing = source !== null;
  const [opened, setOpened] = React.useState<SourceForm>(() => (source ? sourceFormOf(source) : newSourceForm()));
  const [form, setForm] = React.useState<SourceForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(source));
  /** The person wrote a name: the address no longer gives it. */
  const [named, setNamed] = React.useState(editing);
  const [headersWrong, setHeadersWrong] = React.useState(false);
  const [reloaded, setReloaded] = React.useState(false);
  /** Test pressed with no address (counted): said on the URL field, which then takes the focus. */
  const [noUrl, setNoUrl] = React.useState(0);
  React.useEffect(() => {
    if (noUrl) document.getElementById(fieldId(FORM, "url"))?.focus();
  }, [noUrl]);
  /** The form's own names of its fields, read when a save is refused, for the sentences about them. */
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  /** Pages and sync as typed for a type that is no feed, for when the type goes to a feed and back. */
  const site = React.useRef<Sizing | null>(null);
  const dirty = changed(opened, form);
  const guard = useUnsavedGuard(dirty);
  const type = form.type;
  const pushed = isPushed(type);
  const feed = isFeed(type);
  const api_ = type === "api";
  const set = (patch: Partial<SourceForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: async (f: SourceForm) => {
      const typed = api_ ? f.api.headers : feed ? f.feed.headers : "";
      const headers = parseHeaders(typed);
      if (!headers.ok) throw new HeadersError();
      if (!source) return api<KnowledgeSource>("/v1/admin/sources", { method: "POST", body: createBody(f, headers.value) });
      return api<KnowledgeSource>(`/v1/admin/sources/${source.id}`, { method: "PATCH", body: patchBody(f, headers.value, revision) });
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: key("sources") });
      if (source) onClose();
      else onCreated(saved);
    },
    onError: (err) => {
      if (err instanceof HeadersError) setHeadersWrong(true);
      else setLabels(labelsIn(content.current));
    },
  });
  const refusal = save.error && !(save.error instanceof HeadersError) ? save.error : null;
  const words = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused: Refused = refusedOf(words);
  /** A refused value under «Impostazioni avanzate» opens it, so it can be read and focused. */
  const deep = [...refused.keys()].some((p) => !isBasicPath(p));

  // Once the refused values are marked, the first one takes focus and reads its sentence.
  React.useEffect(() => {
    if (headersWrong) document.getElementById(fieldId(FORM, `${type === "api" ? "config" : "feed"}.headers`))?.focus();
    else if (refusal) focusRefused(content.current, FORM, refused);
    // Only when a save ends refused, not while the person types.
  }, [refusal, headersWrong]);

  // Someone else saved this source meanwhile: read it again and put this person's changes back on it.
  const reload = useMutation({
    mutationFn: () => api<KnowledgeSource>(`/v1/admin/sources/${source!.id}`),
    onSuccess: (fresh) => {
      const now = sourceFormOf(fresh);
      setForm((mine) => keepMyChanges(opened, mine, now));
      setOpened(now);
      setRevision(revisionOf(fresh));
      setReloaded(true);
      save.reset();
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    setHeadersWrong(false);
    setReloaded(false);
    save.mutate(form);
  };

  const close = () => guard.leave(onClose);
  // What the kind chosen is, in one line under it, never with «?»; how its address is read is the address's «?», which
  // every kind with an address has (docs/console-texts.md rules 2 and 3): «?» did not come and go as the kind changed.
  const typeHints: Partial<Record<SourceType, string>> = {
    manual: t("Upload files or push documents through the API after adding the source."),
    answers: t(ANSWERS_FIRST),
    api: t("Each item of a JSON list becomes a document."),
    suggestions: t("Questions offered to visitors, never searched."),
  };
  // One sample for every type, whole with room to spare on a phone with large text (390 px at 125 %, the window the
  // whole screen there): «example.org» is as reserved as «example.com» (RFC 2606) and narrower; a path («/api») did
  // not fit after «e.g.». The type's hint says what the address must answer.
  const urlPlaceholder = "https://example.org";
  const urlHint: Partial<Record<SourceType, [string, string]>> = {
    website: [t("The start page: links are followed on the same site, under its folder."), t("Pages that robots.txt excludes are skipped.")],
    sitemap: [t("A sitemap.xml or llms.txt file."), t("Every page the file lists is read, up to Max pages. A sitemap index is read through the sitemap files it lists.")],
    api: [t("An address that answers a GET request with JSON."), t("Items removed from the API are removed here at the next sync.")],
    suggestions: [
      t("At most the first 100 items of the list are read."),
      `${t("A JSON list, such as a portal's most searched pages. An assistant shows its items under Suggested questions, Also show, while its sources answer them.")} ${t("A feed that fails or returns an empty list keeps its last items for 7 days.")}`,
    ],
  };
  const sync = syncChoices({ t, lang }, form.sync, feed);

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        {/* A long form: the whole screen on a phone, as the verified answer's; one width for every type, so nothing
            jumps when the type changes, wide enough for the API's fields side by side. */}
        <DialogContent size="reader" onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              <LongText>{source ? t("Edit {0}", source.name) : t("Add knowledge")}</LongText>
            </DialogTitle>
            <DialogDescription>{source ? t("Changes apply from the next sync; access applies at once.") : t("A website, a sitemap, an API, files or answers your team writes.")}</DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form id="source-form" className={FORM_STACK} onSubmit={submit}>
              {editing ? null : (
                <SelectField
                  form={FORM}
                  path="type"
                  label={t("Type")}
                  value={type}
                  onChange={(v) => {
                    if (!isFeed(form.type)) site.current = { maxPages: form.maxPages, sync: form.sync };
                    setForm(withType(form, v, site.current));
                  }}
                  options={SOURCE_TYPES.map(([v, l]) => [v, t(l), readsWithHeaders(v) && !rights.editApi] as const)}
                  aria-describedby={rights.editApi ? undefined : "source-api-note"}
                  hint={typeHints[type]}
                  refused={refused}
                />
              )}
              {editing || rights.editApi ? null : (
                <p id="source-api-note" className="text-sm text-muted-foreground">
                  {t(rights.apiReason(msg("API sources and feeds: only Owners and Admins can add, change or test them.")))}
                </p>
              )}
              {pushed ? null : (
                <TextField
                  form={FORM}
                  path="url"
                  label={t("URL")}
                  type="url"
                  required
                  maxLength={2048}
                  placeholder={t("e.g. {0}", urlPlaceholder)}
                  autoFocus={!editing}
                  value={form.url}
                  onChange={(url) => set(named ? { url } : { url, name: nameFromAddress(url) })}
                  hint={urlHint[type]?.[0]}
                  more={urlHint[type]?.[1]}
                  refused={noUrl && !form.url.trim() ? new Map(refused).set("url", t("Write the URL to test.")) : refused}
                />
              )}
              <TextField
                form={FORM}
                path="name"
                label={t("Name")}
                required
                maxLength={200}
                placeholder={t("e.g. {0}", t("Help center"))}
                autoFocus={!editing && pushed}
                value={form.name}
                onChange={(name) => {
                  setNamed(name.trim() !== "");
                  set({ name });
                }}
                hint={!editing && !pushed && !named ? t("Taken from the address until you write one.") : undefined}
                refused={refused}
              />
              {feed ? null : (
                <AreaField
                  form={FORM}
                  path="description"
                  label={t("Description (optional)")}
                  rows={2}
                  maxLength={SOURCE_DESCRIPTION_MAX}
                  dir="auto"
                  placeholder={t("e.g. Offices: opening hours, addresses, phone numbers and e-mail addresses")}
                  value={form.description}
                  onChange={(description) => set({ description })}
                  hint={t("In a few words: it helps search pick the right source.")}
                  refused={refused}
                />
              )}
              {feed ? null : <AccessField form={form} opened={opened} set={set} editing={editing} refused={refused} />}
              {api_ ? (
                <ApiSettings
                  form={FORM}
                  value={form.api}
                  onChange={(a) => set({ api: a })}
                  source={source}
                  currentUrl={form.url}
                  headersWrong={headersWrong}
                  refused={refused}
                  onNoUrl={() => setNoUrl((n) => n + 1)}
                />
              ) : null}
              {feed ? (
                <FeedSettings
                  form={FORM}
                  value={form.feed}
                  onChange={(fd) => set({ feed: fd })}
                  source={source}
                  currentUrl={form.url}
                  headersWrong={headersWrong}
                  refused={refused}
                  onNoUrl={() => setNoUrl((n) => n + 1)}
                />
              ) : null}
              {/* What every crawled source has, then what an API or a feed has, with a good default: the same place
                  for every type. */}
              {pushed ? null : (
                <Advanced refused={deep}>
                  <FormRow whole={sync.map(([, l]) => l)}>
                    <TextField
                      form={FORM}
                      path="maxPages"
                      label={api_ || feed ? t("Max items") : t("Max pages")}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={feed ? 100 : SOURCE_MAX_PAGES}
                      step={1}
                      required
                      value={form.maxPages}
                      onChange={(maxPages) => set({ maxPages })}
                      refused={refused}
                    />
                    <SelectField
                      form={FORM}
                      path="syncIntervalHours"
                      label={t("Keep in sync")}
                      value={form.sync}
                      onChange={(sync) => set({ sync })}
                      options={sync}
                      refused={refused}
                    />
                  </FormRow>
                  {api_ ? <ApiAdvanced form={FORM} value={form.api} onChange={(a) => set({ api: a })} refused={refused} /> : null}
                  {feed ? <FeedAdvanced form={FORM} value={form.feed} onChange={(fd) => set({ feed: fd })} refused={refused} /> : null}
                </Advanced>
              )}
            </form>
          </div>
          {reloaded ? (
            <p role="status" className="text-sm">
              {t("Reloaded as saved by the other person, with your changes kept. Check them, then save.")}
            </p>
          ) : null}
          {refusal && words ? (
            changedMeanwhile(refusal) ? (
              <div ref={intoView} className="flex flex-col items-start gap-2">
                <ErrorNotice error={refusal} />
                <Button type="button" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
                  {reload.isPending ? <Spinner aria-hidden="true" /> : null}
                  {t("Reload and keep my changes")}
                </Button>
                {reload.isError ? (
                  <div ref={intoView}>
                    <ErrorNotice error={reload.error} />
                  </div>
                ) : null}
              </div>
            ) : (
              <div ref={intoView}>
                <ErrorNotice error={refusal} labels={labels} />
              </div>
            )
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              {t("Cancel")}
            </Button>
            <Button type="submit" form="source-form" disabled={save.isPending}>
              {save.isPending ? <Spinner aria-hidden="true" /> : null}
              {source ? t("Save") : t("Add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}

/** Headers typed that are not a JSON object of texts: shown on the field, nothing is sent. */
class HeadersError extends Error {}

/** Who may read a source (C07), in the glossary's words (docs/console-texts.md rule 8), as the classic console says it. */
function AccessField({
  form,
  opened,
  set,
  editing,
  refused,
}: {
  form: SourceForm;
  opened: SourceForm;
  set: (p: Partial<SourceForm>) => void;
  editing: boolean;
  refused: Refused;
}) {
  const { t } = useI18n();
  const error = [...refused].find(([p]) => p === "access" || p.startsWith("access."))?.[1];
  // Changed on a saved source: it applies to its stored documents at once, said where the person decides (rule 6).
  const changing = editing && (form.access !== opened.access || (form.access === "groups" && form.groups !== opened.groups));
  return (
    <FieldSet className={FORM_STACK}>
      <FieldLegend variant="label">{t("Who can read it")}</FieldLegend>
      <RadioGroup value={form.access} onValueChange={(v) => set({ access: v as SourceForm["access"] })} aria-describedby={changing ? "source-access-note" : undefined}>
        {(
          [
            ["public", t("Everyone")],
            ["users", t("Anyone signed in")],
            ["groups", t("Only these groups")],
          ] as const
        ).map(([v, label]) => (
          <div key={v} className="touch-option flex items-center gap-2">
            <RadioGroupItem id={`source-access-${v}`} value={v} />
            <Label variant="option" htmlFor={`source-access-${v}`}>
              {label}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {form.access === "groups" ? (
        <TextField
          form={FORM}
          path="access"
          label={t("Access groups")}
          required
          spellCheck={false}
          placeholder={t("e.g. {0}", "staff, hr")}
          value={form.groups}
          onChange={(groups) => set({ groups })}
          hint={t("Comma-separated.")}
          more={t("People see it when their sign-in lists one of these groups; public and users work here too.")}
          refused={error ? new Map([["access", error]]) : undefined}
        />
      ) : null}
      {changing ? <Note id="source-access-note">{t("Changing who can read it applies to all stored documents immediately.")}</Note> : null}
    </FieldSet>
  );
}

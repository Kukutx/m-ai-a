/**
 * Add a playbook, change one, or look at one with a role that only reads (views/playbooks.js playbookForm). An edit is
 * sent with the revision it started from: a save someone else's save overtook (409 `changed`) keeps what was typed and
 * offers to reload the playbook with this person's changes put back on it. The name the model uses is taken from the
 * title until the person writes one.
 */
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Playbook } from "@m-ai-a/protocol";
import { Button } from "@m-ai-a/ui/components/button";
import { Checkbox } from "@m-ai-a/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@m-ai-a/ui/components/dialog";
import { Label } from "@m-ai-a/ui/components/label";
import { Spinner } from "@m-ai-a/ui/components/spinner";
import { useI18n } from "@m-ai-a/ui/i18n";
import { formats } from "../../format";
import { api } from "../../session/api";
import { useQueryKey } from "../../session/session";
import { changedMeanwhile, ErrorNotice, errorWords } from "../../shell/ErrorNotice";
import { useUnsavedGuard } from "../../shell/unsaved";
import { sentences } from "../../words";
import { changed, keepMyChanges, nameFromTitle, revisionOf } from "../actions/formState";
import { AreaField, focusRefused, labelsIn, refusedOf, TextField } from "../../shell/formFields";
import { newPlaybookForm, playbookBody, playbookFormOf, type PlaybookForm } from "./playbookForm";

const FORM = "playbook";
const STEPS_MAX = 20_000;

export function PlaybookDialog({ playbook, write, onClose, onCloseAutoFocus }: { playbook: Playbook | null; write: boolean; onClose: () => void; onCloseAutoFocus: (e: Event) => void }) {
  const { t, lang } = useI18n();
  const key = useQueryKey();
  const queryClient = useQueryClient();
  const [opened, setOpened] = React.useState<PlaybookForm>(() => (playbook ? playbookFormOf(playbook) : newPlaybookForm()));
  const [form, setForm] = React.useState<PlaybookForm>(opened);
  const [revision, setRevision] = React.useState(() => revisionOf(playbook));
  /** The person wrote a name: the title no longer gives it. */
  const [named, setNamed] = React.useState(playbook !== null);
  const [reloaded, setReloaded] = React.useState(false);
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const content = React.useRef<HTMLDivElement>(null);
  const dirty = write && changed(opened, form);
  const guard = useUnsavedGuard(dirty);
  const set = (patch: Partial<PlaybookForm>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: (f: PlaybookForm) =>
      playbook
        ? api<Playbook>(`/v1/admin/playbooks/${playbook.id}`, { method: "PATCH", body: playbookBody(f, revision) })
        : api<Playbook>("/v1/admin/playbooks", { method: "POST", body: playbookBody(f) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key("playbooks") });
      onClose();
    },
    onError: () => setLabels(labelsIn(content.current)),
  });
  const refusal = save.error;
  const words = refusal ? errorWords({ t, lang }, refusal, labels) : null;
  const refused = React.useMemo(() => refusedOf(words), [words]);
  React.useEffect(() => {
    if (refusal) focusRefused(content.current, FORM, refused);
    // Only when a save ends refused, not while the person types.
  }, [refusal]);

  const reload = useMutation({
    mutationFn: () => api<Playbook>(`/v1/admin/playbooks/${playbook!.id}`),
    onSuccess: (fresh) => {
      const now = playbookFormOf(fresh);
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
    setReloaded(false);
    save.mutate(form);
  };
  const close = () => guard.leave(onClose);
  const nameRule = t("Lower-case letters, digits, _ and -, starting with a letter (2 to 64).");
  const title = playbook ? (write ? t("Edit {0}", playbook.title) : playbook.title) : t("New playbook");
  const num = formats(lang).num;

  return (
    <>
      <Dialog open onOpenChange={(o) => o || close()}>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus} className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {write ? t("The assistant reads the title and when to use it for every request, and the steps only when a request matches.") : t("Your role can look at playbooks, not change them.")}
            </DialogDescription>
          </DialogHeader>
          <div ref={content}>
            <form id="playbook-form" onSubmit={submit}>
              <fieldset disabled={!write} className="flex min-w-0 flex-col gap-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField
                    form={FORM}
                    path="title"
                    label={t("Title")}
                    required
                    maxLength={120}
                    autoFocus={!playbook}
                    placeholder={t("Refunds")}
                    value={form.title}
                    onChange={(title) => set(named ? { title } : { title, name: nameFromTitle(title, 64, 2) })}
                    refused={refused}
                  />
                  <TextField
                    form={FORM}
                    path="name"
                    label={t("Name for the assistant")}
                    required
                    maxLength={64}
                    pattern="[a-z][a-z0-9_\-]{1,63}"
                    placeholder="refund_request"
                    spellCheck={false}
                    autoCapitalize="none"
                    hint={named ? nameRule : sentences(lang, t("Taken from the title until you write one."), nameRule)}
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
                  label={t("When to use")}
                  required
                  rows={2}
                  minLength={10}
                  maxLength={1000}
                  dir="auto"
                  placeholder={t("When a customer asks for their money back for an order.")}
                  hint={t("The assistant decides from this when to use it: be specific.")}
                  value={form.description}
                  onChange={(description) => set({ description })}
                  refused={refused}
                />
                <AreaField
                  form={FORM}
                  path="instructions"
                  label={t("Steps")}
                  required
                  rows={12}
                  maxLength={STEPS_MAX}
                  dir="auto"
                  placeholder={t(
                    "1. Ask for the order number if you don't have it.\n2. Look it up with get_order_status.\n3. If it was delivered more than 30 days ago, explain the policy and offer store credit.\n4. Otherwise, call create_refund and confirm the amount.\n5. If the customer is upset or the amount is over 500 EUR, hand off to a person.",
                  )}
                  hint={sentences(lang, t("Conditions, what to ask, which actions to use, when to hand over to a person."), t("{0} of {1} characters.", num(form.instructions.length), num(STEPS_MAX)))}
                  value={form.instructions}
                  onChange={(instructions) => set({ instructions })}
                  refused={refused}
                />
                <div className="flex items-center gap-2">
                  <Checkbox id={`${FORM}-enabled`} checked={form.enabled} onCheckedChange={(v) => set({ enabled: v === true })} />
                  <Label variant="option" htmlFor={`${FORM}-enabled`}>
                    {t("Playbook enabled")}
                  </Label>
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
              <Button type="submit" form="playbook-form" disabled={save.isPending}>
                {save.isPending ? <Spinner aria-hidden="true" /> : null}
                {playbook ? t("Save") : t("Create")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.prompt}
    </>
  );
}
